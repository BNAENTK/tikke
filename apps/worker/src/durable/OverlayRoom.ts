export class OverlayRoom implements DurableObject {
  private config: Record<string, unknown> = {};
  private createdBy: string | null = null;
  private state: DurableObjectState;

  // 마지막 sync 상태 — 새 연결자에게 재전송
  private lastSyncStates: Record<string, unknown> = {};
  // top-donor/top-gift 재전송 TTL용 타임스탬프 (세션 간 오염 방지)
  private lastSyncTimestamps: Record<string, number> = {};

  constructor(state: DurableObjectState) {
    this.state = state;
    void this.state.blockConcurrencyWhile(async () => {
      this.config = (await this.state.storage.get<Record<string, unknown>>("config")) ?? {};
      this.createdBy = (await this.state.storage.get<string>("createdBy")) ?? null;
      this.lastSyncStates = (await this.state.storage.get<Record<string, unknown>>("lastSyncStates")) ?? {};
      this.lastSyncTimestamps = (await this.state.storage.get<Record<string, number>>("lastSyncTimestamps")) ?? {};
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // WebSocket upgrade — 새 연결자에게 마지막 sync 상태 재전송
    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.state.acceptWebSocket(server);

      // 저장된 sync 상태 재전송
      // SYNC_ALWAYS: UI 설정값 (menu_board_sync, timer_sync 등) — TTL 없이 항상 재전송
      // TOP_DONOR 계열: 12시간 TTL — 이전 세션 데이터가 다음 라이브에 나타나는 오염 방지
      const SYNC_ALWAYS = new Set(["menu_board_sync", "timer_sync", "interaction_carousel_sync", "translation_config", "roulette-config", "roulette-circular-config", "fan-config", "anchor-badge-config", "welcome_config", "song-request", "point-gauge", "point-gauge-config"]);
      const TTL_MS = 12 * 60 * 60 * 1000;
      const now = Date.now();
      const syncEvents: unknown[] = [];
      for (const [type, ev] of Object.entries(this.lastSyncStates)) {
        // 레벨업 상패 슬롯 설정(card-config-N/plaque-config-N)은 UI 설정값 — TTL 없이 항상 재전송
        if (SYNC_ALWAYS.has(type) || /^(card|plaque|bar)-config-.+$/.test(type) || type.startsWith("overlay-config-")
            || type.endsWith(":settings")) {
          syncEvents.push(ev);
        } else {
          const ts = this.lastSyncTimestamps[type];
          if (ts && now - ts < TTL_MS) syncEvents.push(ev);
          // ts 없음(구형 데이터) 또는 만료 → 재전송 안 함
        }
      }
      if (syncEvents.length > 0) {
        try { server.send(JSON.stringify({ type: "events", events: syncEvents })); } catch {}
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
      const SYNC_TYPES = new Set(["menu_board_sync", "timer_sync", "interaction_carousel_sync", "translation_config", "roulette-config", "roulette-circular-config", "fan-config", "anchor-badge-config", "welcome_config", "song-request", "led-board-config", "ending-credits-config", "bingo-config", "score-config", "avatar-config", "unified-chat-config", "point-gauge", "point-gauge-config"]);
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
        } else if (e.type === "overlay-config") {
          // 오버레이별 UI 설정 — target별로 따로 저장해 서로 덮어쓰지 않게
          const t = (ev as { target?: string }).target;
          if (t) { this.lastSyncStates[`overlay-config-${t}`] = ev; stateChanged = true; }
        } else if (e.type === "giphy-show") {
          // 슬롯별 고정 GIF — TTL 버킷에 저장(다음 라이브 오염 방지)
          const slotKey = `giphy-show-${(ev as { slot?: number }).slot ?? 1}`;
          this.lastSyncStates[slotKey] = ev;
          this.lastSyncTimestamps[slotKey] = Date.now();
          stateChanged = true;
        } else if (e.type === "giphy-clear") {
          const slotKey = `giphy-show-${(ev as { slot?: number }).slot ?? 1}`;
          if (this.lastSyncStates[slotKey] !== undefined) {
            delete this.lastSyncStates[slotKey];
            delete this.lastSyncTimestamps[slotKey];
            stateChanged = true;
          }
        } else if (e.type === "card-config" || e.type === "plaque-config" || e.type === "bar-config") {
          // 레벨업 상패/표시: 인스턴스별 설정 저장 (상패 하나당 개별 URL, 동적 추가). nickname 비면 삭제.
          const instKey = `${e.type}-${(ev as { inst?: string }).inst ?? 1}`;
          if (String((ev as { nickname?: string }).nickname ?? "").trim()) this.lastSyncStates[instKey] = ev;
          else delete this.lastSyncStates[instKey];
          stateChanged = true;
        } else if (e.type === "fruit_box" || e.type === "choseong_quiz" || e.type === "minigame_versus") {
          // 초성퀴즈 전체 상태 스냅샷 — 재연결한 오버레이가 현재 라운드 즉시 복원 (TTL 버킷, 다음 라이브 오염 방지)
          this.lastSyncStates[e.type] = ev;
          this.lastSyncTimestamps[e.type] = Date.now();
          stateChanged = true;
        } else if (e.type && TOP_DONOR_TYPES.has(e.type)) {
          if (e.action === "settings") {
            // 최고후원자 스타일 설정 — 저장 안 하면 새로 접속한 오버레이가 기본 모양으로 남는다.
            // 앱의 재전송(onClientConnect)은 로컬 서버 전용이라 클라우드 오버레이는 여기서만 복원된다.
            this.lastSyncStates[`${e.type}:settings`] = ev;
            stateChanged = true;
          } else if (e.action === "update") {
            // 최신 top-donor update 저장 — key = type (e.g. "top-donor-i")
            this.lastSyncStates[e.type] = ev;
            this.lastSyncTimestamps[e.type] = Date.now(); // TTL 갱신
            stateChanged = true;
          } else if (e.action === "reset" && this.lastSyncStates[e.type] !== undefined) {
            // reset 시 저장된 상태 삭제
            delete this.lastSyncStates[e.type];
            delete this.lastSyncTimestamps[e.type];
            stateChanged = true;
          }
        }
      }
      if (stateChanged) {
        void this.state.storage.put("lastSyncStates", this.lastSyncStates);
        void this.state.storage.put("lastSyncTimestamps", this.lastSyncTimestamps);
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
          // 번역 자막: STT 결과 + 설정 + 실시간 중간 결과
          "translation", "translation_config", "translation_result",
          "translation_stop", "translation_start", "translation_interim",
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
