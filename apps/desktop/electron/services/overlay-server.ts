import { createServer, type IncomingMessage, type ServerResponse } from "http";
import { readFileSync, existsSync } from "fs";
import { join, extname } from "path";
import { networkInterfaces } from "os";
import { app } from "electron";
import { WebSocketServer, type WebSocket } from "ws";
import type { TikkeEvent } from "@tikke/shared";

function getLocalIP(): string {
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of (nets[name] ?? [])) {
      if (net.family === "IPv4" && !net.internal) {
        return net.address;
      }
    }
  }
  return "127.0.0.1";
}

export type OverlayMessageType =
  | "chat" | "gift" | "like" | "follow" | "member"
  | "share" | "subscribe" | "streamEnd"
  | "marquee" | "video" | "image" | "fireworks" | "clear"
  | "translation" | "menu_board_sync" | "timer_sync"
  | "slotmachine";

export interface OverlayMessage {
  type: OverlayMessageType;
  payload?: unknown;
  text?: string;
  url?: string;
  intensity?: number;
  durationMs?: number;
  prizes?: string[];
  slotItems?: Array<{ label: string; icon?: string; weight?: number; message?: string }>;
  spinDurationMs?: number;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "application/javascript",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".webp": "image/webp",
};

const LIVE_EVENTS = new Set([
  "chat", "gift", "like", "follow", "member",
  "share", "subscribe", "roomUser", "streamEnd",
]);

// Map TikkeEvent type to OverlayMessageType
const EVENT_TO_OVERLAY: Record<string, OverlayMessageType> = {
  chat: "chat",
  gift: "gift",
  like: "like",
  follow: "follow",
  member: "member",
  share: "share",
  subscribe: "subscribe",
  streamEnd: "streamEnd",
};

class OverlayServer {
  private httpServer: ReturnType<typeof createServer> | null = null;
  private wss: WebSocketServer | null = null;
  private clients = new Set<WebSocket>();
  private httpPort = 18181;
  private wsPort = 18182;
  private overlaysDir = "";
  private overlaysFallbackDir = "";
  private connectHandlers: ((sendFn: (msg: OverlayMessage) => void) => void)[] = [];
  private messageHandlers: ((msg: unknown, sender: WebSocket) => void)[] = [];
  private overlayConnectHandlers: ((overlayId: string, connected: boolean) => void)[] = [];
  private namedClients = new Map<WebSocket, string>(); // ws → overlayId

  onOverlayClientChange(handler: (overlayId: string, connected: boolean) => void): void {
    this.overlayConnectHandlers.push(handler);
  }

  private resolveOverlaysDir(): string {
    if (app.isPackaged) {
      return join(process.resourcesPath, "overlays");
    }
    // dev: worker/public/overlay를 primary로 사용 — 단일 소스
    return join(app.getAppPath(), "..", "worker", "public", "overlay");
  }

  private resolveOverlaysFallbackDir(): string {
    if (app.isPackaged) return "";
    return join(app.getAppPath(), "public", "overlays");
  }

  start(httpPort: number, wsPort: number): void {
    if (this.httpServer) return;
    this.httpPort = httpPort;
    this.wsPort = wsPort;
    this.overlaysDir = this.resolveOverlaysDir();
    this.overlaysFallbackDir = this.resolveOverlaysFallbackDir();

    this.startHttp();
    this.startWS();
    console.log(`[overlay] HTTP → http://localhost:${httpPort}/overlay`);
    console.log(`[overlay] WS   → ws://localhost:${wsPort}`);
  }

  private startHttp(): void {
    this.httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? "/", `http://localhost:${this.httpPort}`);
      const path = url.pathname.replace(/^\/overlay\/?/, "") || "index";

      let filePath: string;
      if (path === "index" || path === "") {
        filePath = join(this.overlaysDir, "index.html");
      } else if (/\.[a-z0-9]+$/i.test(path)) {
        // 확장자 있는 정적 파일 (이미지, JS, CSS 등)
        const safePath = path.replace(/\.\./g, "").replace(/[^a-zA-Z0-9_\-./]/g, "");
        filePath = join(this.overlaysDir, safePath);
      } else {
        const name = path.replace(/[^a-zA-Z0-9_-]/g, "");
        filePath = join(this.overlaysDir, `${name}.html`);
      }

      if (!existsSync(filePath)) {
        // dev fallback: desktop/public/overlays에서 재시도
        if (this.overlaysFallbackDir) {
          const rel = filePath.slice(this.overlaysDir.length);
          const fb  = join(this.overlaysFallbackDir, rel);
          if (existsSync(fb)) {
            filePath = fb;
          } else {
            res.writeHead(404, { "Content-Type": "text/plain" });
            res.end("Overlay not found");
            return;
          }
        } else {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("Overlay not found");
          return;
        }
      }

      const ext = extname(filePath);
      const mime = MIME[ext] ?? "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": mime,
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        "Pragma": "no-cache",
        "Expires": "0",
      });
      res.end(readFileSync(filePath));
    });

    this.httpServer.listen(this.httpPort, "0.0.0.0", () => {
      // listening
    });

    this.httpServer.on("error", (err) => {
      console.error("[overlay] HTTP server error:", err);
    });
  }

  private startWS(): void {
    this.wss = new WebSocketServer({ port: this.wsPort, host: "0.0.0.0" });

    this.wss.on("connection", (ws: WebSocket) => {
      this.clients.add(ws);
      console.log(`[overlay] WS client connected (${this.clients.size} total)`);

      // Notify handlers so they can push initial state to this client
      const sendToClient = (msg: OverlayMessage): void => {
        try {
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
        } catch {}
      };
      for (const handler of this.connectHandlers) {
        try { handler(sendToClient); } catch {}
      }

      ws.on("message", (data: Buffer) => {
        try {
          const msg = JSON.parse(data.toString()) as { type?: string; overlay?: string; original?: string; translations?: unknown };
          if (msg.type === "overlay_hello" && msg.overlay) {
            this.namedClients.set(ws, msg.overlay);
            for (const h of this.overlayConnectHandlers) try { h(msg.overlay, true); } catch {}
          }
          for (const handler of this.messageHandlers) {
            try { handler(msg, ws); } catch {}
          }
        } catch {}
      });

      ws.on("close", () => {
        const overlayId = this.namedClients.get(ws);
        if (overlayId) {
          this.namedClients.delete(ws);
          for (const h of this.overlayConnectHandlers) try { h(overlayId, false); } catch {}
        }
        this.clients.delete(ws);
      });

      ws.on("error", (err) => {
        console.error("[overlay] WS client error:", err);
        const overlayId = this.namedClients.get(ws);
        if (overlayId) {
          this.namedClients.delete(ws);
          for (const h of this.overlayConnectHandlers) try { h(overlayId, false); } catch {}
        }
        this.clients.delete(ws);
      });
    });

    this.wss.on("error", (err) => {
      console.error("[overlay] WS server error:", err);
    });
  }

  onClientConnect(handler: (sendFn: (msg: OverlayMessage) => void) => void): void {
    this.connectHandlers.push(handler);
  }

  onClientMessage(handler: (msg: unknown, sender: WebSocket) => void): void {
    this.messageHandlers.push(handler);
  }

  broadcastExcept(exclude: WebSocket, msg: OverlayMessage): void {
    if (this.clients.size === 0) return;
    const json = JSON.stringify(msg);
    for (const client of this.clients) {
      if (client === exclude) continue;
      try {
        if (client.readyState === client.OPEN) client.send(json);
      } catch {}
    }
  }

  broadcast(msg: OverlayMessage): void {
    if (this.clients.size === 0) return;
    const json = JSON.stringify(msg);
    for (const client of this.clients) {
      try {
        if (client.readyState === client.OPEN) {
          client.send(json);
        }
      } catch (err) {
        console.error("[overlay] broadcast error:", err);
      }
    }
  }

  handleEvent(event: TikkeEvent): void {
    const overlayType = EVENT_TO_OVERLAY[event.type];
    if (!overlayType || !LIVE_EVENTS.has(event.type)) return;
    this.broadcast({ type: overlayType, payload: event });
  }

  stop(): void {
    for (const client of this.clients) {
      try { client.close(); } catch {}
    }
    this.clients.clear();
    this.wss?.close();
    this.wss = null;
    this.httpServer?.close();
    this.httpServer = null;
  }

  getStatus(): { running: boolean; httpPort: number; wsPort: number; clientCount: number } {
    return {
      running: this.httpServer !== null,
      httpPort: this.httpPort,
      wsPort: this.wsPort,
      clientCount: this.clients.size,
    };
  }

  getUrls(): Record<string, string> {
    const ip   = getLocalIP();
    const base = `http://${ip}:${this.httpPort}/overlay`;
    // translation uses localhost — Chrome blocks mic on non-localhost HTTP origins
    const localBase = `http://localhost:${this.httpPort}/overlay`;
    return {
      chat:                `${base}/chat`,
      gift:                `${base}/gift`,
      marquee:             `${base}/marquee`,
      video:               `${base}/video`,
      fireworks:           `${base}/fireworks`,
      translation:         `${localBase}/translation`,
      "translation-display": `${localBase}/translation?stt=false`,
      "menu-board":        `${base}/menu-board`,
      "timer":             `${base}/timer`,
    };
  }

  getLocalIP(): string {
    return getLocalIP();
  }
}

export const overlayServer = new OverlayServer();
