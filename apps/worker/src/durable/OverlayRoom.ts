export class OverlayRoom implements DurableObject {
  private config: Record<string, unknown> = {};
  private createdBy: string | null = null;
  private state: DurableObjectState;

  // 마지막 sync 상태 — 새 연결자에게 재전송
  private lastSyncStates: Record<string, unknown> = {};

  constructor(state: DurableObjectState) {
    this.state = state;
    void this.state.blockConcurrencyWhile(async () => {
      this.config = (await this.state.storage.get<Record<string, unknown>>("config")) ?? {};
      this.createdBy = (await this.state.storage.get<string>("createdBy")) ?? null;
      this.lastSyncStates = (await this.state.storage.get<Record<string, unknown>>("lastSyncStates")) ?? {};
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // WebSocket upgrade — 새 연결자에게 마지막 sync 상태 재전송
    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.state.acceptWebSocket(server);

      // 저장된 sync 상태 재전송 (menu_board_sync, timer_sync 등)
      const syncEvents = Object.values(this.lastSyncStates);
      if (syncEvents.length > 0) {
        try {
          server.send(JSON.stringify({ type: "events", events: syncEvents }));
        } catch {}
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/init" && request.method === "POST") {
      const body = await request.json<{ userId: string; config: Record<string, unknown> }>();
      this.createdBy = body.userId;
      this.config = body.config ?? {};
      await this.state.storage.put("config", this.config);
      await this.state.storage.put("createdBy", this.createdBy);
      return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
    }

    if (url.pathname === "/info") {
      return new Response(JSON.stringify({
        clientCount: this.state.getWebSockets().length,
        createdBy: this.createdBy,
        config: this.config,
      }), { headers: { "Content-Type": "application/json" } });
    }

    if (url.pathname === "/broadcast" && request.method === "POST") {
      const { events } = await request.json<{ events: unknown[] }>();

      // sync 타입 이벤트는 마지막 상태 저장 (새 연결자 재전송용)
      // top-donor-*: update 액션만 저장 (reset은 저장 안 함 — 새 연결자에게 빈 상태 강요 방지)
      const SYNC_TYPES = new Set(["menu_board_sync", "timer_sync", "translation_config"]);
      const TOP_DONOR_TYPES = new Set([
        "top-donor-a","top-donor-b","top-donor-c","top-donor-d","top-donor-e",
        "top-donor-f","top-donor-g","top-donor-h","top-donor-i","top-donor-j","top-gift",
      ]);
      let stateChanged = false;
      for (const ev of events) {
        const e = ev as { type?: string; action?: string };
        if (e.type && SYNC_TYPES.has(e.type)) {
          this.lastSyncStates[e.type] = ev;
          stateChanged = true;
        } else if (e.type && TOP_DONOR_TYPES.has(e.type)) {
          if (e.action === "update") {
            // 최신 top-donor update 저장 — key = type (e.g. "top-donor-i")
            this.lastSyncStates[e.type] = ev;
            stateChanged = true;
          } else if (e.action === "reset" && this.lastSyncStates[e.type] !== undefined) {
            // reset 시 저장된 상태 삭제
            delete this.lastSyncStates[e.type];
            stateChanged = true;
          }
        }
      }
      if (stateChanged) {
        void this.state.storage.put("lastSyncStates", this.lastSyncStates);
      }

      this.broadcast(JSON.stringify({ type: "events", events }));
      return new Response(JSON.stringify({ sent: this.state.getWebSockets().length }), { headers: { "Content-Type": "application/json" } });
    }

    return new Response("Not Found", { status: 404 });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message === "string") {
      if (message === "ping") { try { ws.send("pong"); } catch {} return; }
      try {
        const parsed = JSON.parse(message) as { type?: string };
        const allowed = new Set([
          "chat", "gift", "like", "follow", "member", "share", "subscribe",
          "marquee", "fireworks", "clear", "video", "image",
          // 번역 자막: STT 결과 + 설정
          "translation", "translation_config", "translation_result",
          "translation_stop", "translation_start",
          // 메뉴판, 타이머
          "menu_board_sync", "timer_sync",
          // TOP GIFT
          "top-gift",
        ]);
        if (parsed.type && allowed.has(parsed.type)) {
          this.broadcastExcept(ws, message);
        }
      } catch {}
    }
  }

  webSocketClose(): void {}
  webSocketError(): void {}

  private broadcast(msg: string): void {
    for (const ws of this.state.getWebSockets()) {
      try { ws.send(msg); } catch {}
    }
  }

  private broadcastExcept(sender: WebSocket, msg: string): void {
    for (const ws of this.state.getWebSockets()) {
      if (ws !== sender) {
        try { ws.send(msg); } catch {}
      }
    }
  }
}
