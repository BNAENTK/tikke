import { createServer, type IncomingMessage, type ServerResponse } from "http";
import { readFileSync, existsSync, statSync, createReadStream } from "fs";
import { join, extname } from "path";
import { networkInterfaces } from "os";
import { app } from "electron";
import { WebSocketServer, type WebSocket } from "ws";
import type { TikkeEvent } from "@tikke/shared";
import { checkDeckToken, getDeckCatalog, runDeckAction } from "./deck";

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
  | "translation" | "menu_board_sync" | "menu_board_grayscale" | "timer_sync"
  | "interaction_carousel_sync"
  | "slotmachine" | "coinjar_neon_color"
  | "point-gauge" | "point-gauge-config"
  | "top-donor-a" | "top-donor-b" | "top-donor-c" | "top-donor-d" | "top-donor-e" | "top-donor-f" | "top-donor-g"
  | "top-donor-h" | "top-donor-i" | "top-donor-j"
  | "top-gift"
  | "red-carpet"
  | "memory-echo"
  | "live-pet"
  | "goal_set" | "goal_add" | "goal_reset"
  | "roulette" | "roulette-circular" | "roulette-config" | "roulette-circular-config"
  | "fan-config" | "card-config" | "plaque-config" | "bar-config"
  | "anchor-badge-config"
  | "fan_levelup" | "sub_levelup"
  | "emoji_rain" | "welcome" | "welcome_config" | "overlay-config" | "tornado"
  | "semantle"
  | "fruit_box" | "choseong_quiz" | "draw_quiz" | "draw_quiz_canvas"
  | "minigame_versus"
  | "giphy-show" | "giphy-clear"
  | "song-request" | "song-request-control"
  | "led-board-config" | "led-board-clear"
  | "ending-credits" | "ending-credits-config" | "ending-credits-stop"
  | "bingo-config" | "bingo-reset" | "bingo-pick"
  | "score-config" | "score-set" | "score-timer" | "score-reset"
  | "avatar-config" | "avatar-clear" | "avatar-game"
  | "unified-chat-config" | "unified-chat-clear"
  | "reload";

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
  grayscale?: boolean;
  color?: string;
  action?: "update" | "settings" | "reset";
  data?: unknown;
  value?: number;
  gif?: { url: string; video?: boolean; sticker?: boolean };
  slot?: number;
  // overlay-config 공용 설정 push — target = 오버레이 id, config = 바뀐 설정값
  target?: string;
  config?: Record<string, unknown>;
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
  private connectHandlers: ((sendFn: (msg: OverlayMessage) => void) => void)[] = [];
  private messageHandlers: ((msg: unknown, sender: WebSocket) => void)[] = [];
  private overlayConnectHandlers: ((overlayId: string, connected: boolean) => void)[] = [];
  private namedClients = new Map<WebSocket, string>(); // ws → overlayId
  private controlHandlers = new Map<string, () => void>();
  private depositHandler: ((amount: number, sender: string, source: string) => void) | null = null;
  private depositToken = "";
  /** 신청곡 재생 상태 콜백 — main/index.ts 가 song-request 로 연결한다 */
  private songReport: ((kind: "playing" | "ended" | "blocked" | "paused", videoId?: string) => void) | null = null;

  onOverlayClientChange(handler: (overlayId: string, connected: boolean) => void): void {
    this.overlayConnectHandlers.push(handler);
  }

  private resolveOverlaysDir(): string {
    if (app.isPackaged) {
      // asar 안에서 읽는다 — extraResources로 두면 설치 폴더에 평문 HTML이 그대로 노출된다
      // (도용 방지 목적. Electron이 fs를 패치하므로 asar 내부도 readFileSync로 읽힌다)
      const inAsar = join(app.getAppPath(), "public", "overlays");
      if (existsSync(inAsar)) return inAsar;
      // 구버전 배치(extraResources) 폴백 — 빌드 설정이 어긋나도 오버레이가 죽지 않게
      return join(process.resourcesPath, "overlays");
    }
    return join(app.getAppPath(), "public", "overlays");
  }

  start(httpPort: number, wsPort: number): void {
    if (this.httpServer) return;
    this.httpPort = httpPort;
    this.wsPort = wsPort;
    this.overlaysDir = this.resolveOverlaysDir();

    this.startHttp();
    this.startWS();
    console.log(`[overlay] HTTP → http://localhost:${httpPort}/overlay`);
    console.log(`[overlay] WS   → ws://localhost:${wsPort}`);
  }

  // 사용자 업로드 영상(선물 영상 규칙) 서빙 — mp4/webm, 시킹용 Range 지원
  private serveMedia(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    const file = pathname.replace(/^\/media\/gift-videos\//, "");
    if (!/^[a-zA-Z0-9_-]+\.(mp4|webm)$/i.test(file)) {
      res.writeHead(404); res.end("not found"); return;
    }
    const filePath = join(app.getPath("userData"), "gift-videos", file);
    // try/catch — 삭제 직후 요청(existsSync↔statSync 사이 TOCTOU) 등에서 예외로 main 죽지 않게
    try {
      const size = statSync(filePath).size;
      const mime = file.toLowerCase().endsWith(".mp4") ? "video/mp4" : "video/webm";
      const range = req.headers.range;
      let stream;
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        const start = m && m[1] ? parseInt(m[1]) : 0;
        const end = m && m[2] ? Math.min(parseInt(m[2]), size - 1) : size - 1;
        if (start >= size || start > end) { res.writeHead(416, { "Content-Range": `bytes */${size}` }); res.end(); return; }
        res.writeHead(206, {
          "Content-Type": mime, "Content-Length": end - start + 1,
          "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes",
          "Access-Control-Allow-Origin": "*",
        });
        stream = createReadStream(filePath, { start, end });
      } else {
        res.writeHead(200, { "Content-Type": mime, "Content-Length": size, "Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*" });
        stream = createReadStream(filePath);
      }
      stream.on("error", () => { try { res.destroy(); } catch { /* already closed */ } });
      stream.pipe(res);
    } catch {
      res.writeHead(404); res.end("not found");
    }
  }

  /**
   * 번역 창(외부 Chrome)이 앱에 동작을 요청하는 통로.
   * 그 창은 Electron이 아니라 IPC가 없고, https 페이지지만 localhost는 브라우저가
   * 신뢰 출처로 취급해 혼합 콘텐츠 차단에 걸리지 않는다.
   */
  /**
   * 폰에서 보낸 계좌 입금 알림을 받는다.
   * 은행 알림 원문은 넘기지 않는다 — 잔액·거래처가 같이 오는 민감정보다.
   */
  onDeposit(handler: (amount: number, sender: string, source: string) => void): void {
    this.depositHandler = handler;
  }

  onSongReport(handler: (kind: "playing" | "ended" | "blocked" | "paused", videoId?: string) => void): void {
    this.songReport = handler;
  }

  onControl(action: string, handler: () => void): void {
    this.controlHandlers.set(action, handler);
  }

  /**
   * 스트림덱/매크로용 액션 통로.
   * `/control/`과 달리 토큰을 요구한다 — HTTP 서버가 0.0.0.0 이라 포트에 닿는 쪽이면
   * 누구나 부를 수 있고, 브라우저의 `<img src>` 한 줄로도 GET이 나가기 때문.
   */
  private serveDeck(res: ServerResponse, url: URL): void {
    const head = {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    };
    const reply = (code: number, body: unknown): void => {
      res.writeHead(code, head);
      res.end(JSON.stringify(body));
    };

    if (!checkDeckToken(url.searchParams.get("k"))) {
      reply(403, { ok: false, error: "bad token" });
      return;
    }
    if (url.pathname === "/deck/actions") {
      reply(200, { ok: true, actions: getDeckCatalog() });
      return;
    }
    const id = url.pathname.slice("/deck/run/".length);
    const r = runDeckAction(id);
    if (r === "ok") reply(200, { ok: true, id });
    else if (r === "unknown") reply(404, { ok: false, error: "unknown action" });
    else reply(503, { ok: false, error: "app window not ready" }); // 트레이로 닫혀 있음
  }

  setDepositToken(token: string): void { this.depositToken = String(token ?? ""); }

  /**
   * `POST /ingest/deposit` — 폰(MacroDroid/Tasker)이 은행 알림을 보고 부른다.
   * body: { token, amount, sender? }  amount 는 "5,000원" 같은 표시 문자열도 받는다.
   */
  private handleDeposit(req: IncomingMessage, res: ServerResponse): void {
    const head = {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    };
    const reply = (code: number, body: unknown): void => { res.writeHead(code, head); res.end(JSON.stringify(body)); };
    if (req.method === "OPTIONS") { res.writeHead(204, { ...head, "Access-Control-Allow-Headers": "Content-Type" }); res.end(); return; }
    if (req.method !== "POST") { reply(405, { ok: false, error: "POST only" }); return; }
    // 토큰을 안 정했으면 받지 않는다. 같은 와이파이의 아무나 게이지를 올릴 수 있다.
    if (!this.depositToken) { reply(403, { ok: false, error: "not configured" }); return; }

    let body = "";
    let tooBig = false;
    req.on("data", (chunk) => {
      body += String(chunk);
      // 알림 한 건은 몇백 바이트다. 그 이상은 받을 이유가 없다.
      if (body.length > 4096 && !tooBig) { tooBig = true; reply(413, { ok: false, error: "too large" }); req.destroy(); }
    });
    req.on("error", () => { /* 끊긴 요청 — 응답할 곳이 없다 */ });
    req.on("end", () => {
      if (tooBig) return;
      let data: { token?: unknown; amount?: unknown; sender?: unknown; source?: unknown };
      try { data = JSON.parse(body) as typeof data; } catch { reply(400, { ok: false, error: "bad json" }); return; }
      if (String(data.token ?? "") !== this.depositToken) { reply(403, { ok: false, error: "bad token" }); return; }

      // "5,000원" 같은 표시 문자열이 온다. parseInt 는 콤마에서 끊긴다.
      // 은행인지 페이팔인지. 소스마다 환산 비율이 달라서 구분이 필요하다.
      const source = String(data.source ?? "deposit").toLowerCase() === "paypal" ? "paypal" : "deposit";

      // "5,000원" 같은 표시 문자열이 온다. parseInt 는 콤마에서 끊긴다.
      // 페이팔은 "$12.50" 처럼 소수가 붙어 소수점까지 살린다(달러 단위로 환산하므로).
      const raw = typeof data.amount === "number" ? String(data.amount) : String(data.amount ?? "");
      const cleaned = raw.replace(/[,\s]/g, "");
      const m = source === "paypal" ? /\d+(?:\.\d+)?/.exec(cleaned) : /\d+/.exec(cleaned);
      const parsed = m ? Number(m[0]) : 0;
      const amount = source === "paypal" ? parsed : Math.floor(parsed);
      if (!Number.isFinite(amount) || amount <= 0) { reply(400, { ok: false, error: "bad amount" }); return; }

      const sender = String(data.sender ?? "").slice(0, 20).trim() || (source === "paypal" ? "페이팔" : "입금");
      // 원문은 여기서 끝. 로그에도 남기지 않는다.
      reply(200, { ok: true, amount, source });
      try { this.depositHandler?.(amount, sender, source); } catch { /* 핸들러 실패가 서버를 죽이지 않게 */ }
    });
  }

  private startHttp(): void {
    this.httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? "/", `http://localhost:${this.httpPort}`);
      if (url.pathname.startsWith("/media/gift-videos/")) { this.serveMedia(req, res, url.pathname); return; }
      // 신청곡 오버레이가 재생 상태를 되돌리는 통로. 그 페이지는 유튜브 iframe 을 쓰느라
      // 우리 WS 로 되보낼 수단이 없어 짧은 GET 으로 알린다. 값은 세 가지뿐이라 토큰을 안 건다.
      if (url.pathname.startsWith("/song/report/")) {
        const kind = url.pathname.slice("/song/report/".length);
        res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
        res.end("{}");
        if (kind === "playing" || kind === "ended" || kind === "blocked" || kind === "paused") {
          const vid = url.searchParams.get("v") ?? undefined;
          setTimeout(() => { try { this.songReport?.(kind, vid); } catch { /* 핸들러 실패가 서버를 죽이지 않게 */ } }, 0);
        }
        return;
      }
      if (url.pathname === "/deck/actions" || url.pathname.startsWith("/deck/run/")) {
        this.serveDeck(res, url);
        return;
      }
      if (url.pathname === "/ingest/deposit") { this.handleDeposit(req, res); return; }
      if (url.pathname.startsWith("/control/")) {
        const action = url.pathname.replace("/control/", "").replace(/[^a-z-]/g, "");
        const handler = this.controlHandlers.get(action);
        res.writeHead(handler ? 200 : 404, {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify({ ok: !!handler }));
        // 응답을 먼저 보낸다 — 핸들러가 이 창을 닫는 경우 응답이 유실되지 않게
        if (handler) setTimeout(() => { try { handler(); } catch { /* 핸들러 실패가 서버를 죽이지 않게 */ } }, 50);
        return;
      }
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
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Overlay not found");
        return;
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
      // 바인드 실패(포트 점유 등)에도 httpServer가 남아 있으면 getStatus가 "실행 중"으로
      // 보고해 사용자가 오버레이가 안 뜨는 원인을 상태창에서 알 수 없다.
      if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
        this.httpServer = null;
      }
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
