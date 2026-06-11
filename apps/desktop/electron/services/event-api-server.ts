// 틱피니티 호환 Event API — ws://localhost:21213/ 으로 라이브 이벤트를 {event, data} JSON으로 브로드캐스트.
// 틱피니티 Event API(dapi)와 동일 포트/포맷이라 틱피니티용 외부 도구(게임 연동, 커스텀 위젯)가 그대로 동작.
import { WebSocketServer, type WebSocket } from "ws";

class EventApiServer {
  private wss: WebSocketServer | null = null;
  private clients = new Set<WebSocket>();
  private port = 21213;

  start(port = 21213): void {
    if (this.wss) return;
    this.port = port;
    try {
      this.wss = new WebSocketServer({ port, host: "0.0.0.0" });
    } catch (err) {
      console.warn("[event-api] start failed:", err);
      this.wss = null;
      return;
    }

    this.wss.on("connection", (ws: WebSocket) => {
      this.clients.add(ws);
      console.log(`[event-api] client connected (${this.clients.size} total)`);
      ws.on("close", () => this.clients.delete(ws));
      ws.on("error", () => this.clients.delete(ws));
    });

    // 포트 사용 중(예: 실제 틱피니티 데스크탑 실행 중)이면 조용히 비활성화
    this.wss.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        console.warn(`[event-api] port ${this.port} in use (틱피니티 실행 중?) — Event API 비활성`);
      } else {
        console.error("[event-api] server error:", err);
      }
      this.wss = null;
    });

    console.log(`[event-api] WS → ws://localhost:${port}/ (틱피니티 호환)`);
  }

  // 틱톡 라이브 이벤트 원본(data = tiktok-live-connector 페이로드) 브로드캐스트
  broadcast(event: string, data: unknown): void {
    if (this.clients.size === 0) return;
    let json: string;
    try { json = JSON.stringify({ event, data }); } catch { return; }
    for (const client of this.clients) {
      try {
        if (client.readyState === client.OPEN) client.send(json);
      } catch {}
    }
  }

  stop(): void {
    for (const client of this.clients) {
      try { client.close(); } catch {}
    }
    this.clients.clear();
    this.wss?.close();
    this.wss = null;
  }

  getStatus(): { running: boolean; port: number; clientCount: number } {
    return { running: this.wss !== null, port: this.port, clientCount: this.clients.size };
  }
}

export const eventApiServer = new EventApiServer();
