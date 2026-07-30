// 미니게임 룸 대전 Durable Object — 방코드 하나당 인스턴스 하나.
// 참가자는 같은 시드로 만든 각자의 보드를 플레이하고 점수만 경쟁한다.
// 보드와 이동 검증을 서버가 들고 있는 이유: 클라이언트가 점수만 올려 보내면 조작이 자명하다.
//
// 규칙은 packages/shared를 상대 경로로 직접 가져온다. 빌드 산출물(dist)을 거치지 않으므로
// 배포 전에 shared를 따로 빌드할 필요가 없고, 앱과 서버가 같은 소스를 쓰는 것이 보장된다.
import {
  createAppleBoard, createTilesBoard, applyAppleMove, applyTilesMove,
  remainingTiles, appleHasMove, TILES_FULL,
  type MiniBoard, type MiniGameKind,
} from "../../../../packages/shared/src/minigame";

interface Player {
  id: string;
  name: string;
  score: number;
  board: MiniBoard | null;
  finishedAt: number | null; // 보드를 다 비운 시각 (동점 시 먼저 끝낸 쪽이 위)
}

interface Attachment { playerId: string }

const MAX_PLAYERS = 8;
const MIN_DURATION = 60;
const MAX_DURATION = 900;

export class GameRoom implements DurableObject {
  private state: DurableObjectState;
  private kind: MiniGameKind = "apple";
  private seed = 0;
  private status: "lobby" | "playing" | "ended" = "lobby";
  private hostId: string | null = null;
  private durationSec = 120;
  private endsAt = 0;
  private players = new Map<string, Player>();

  constructor(state: DurableObjectState) {
    this.state = state;
    void this.state.blockConcurrencyWhile(async () => {
      const s = await this.state.storage.get<Record<string, unknown>>("room");
      if (s) {
        this.kind = (s.kind as MiniGameKind) ?? "apple";
        this.seed = (s.seed as number) ?? 0;
        this.status = (s.status as "lobby" | "playing" | "ended") ?? "lobby";
        this.hostId = (s.hostId as string) ?? null;
        this.durationSec = (s.durationSec as number) ?? 120;
        this.endsAt = (s.endsAt as number) ?? 0;
        const list = (s.players as Player[]) ?? [];
        for (const p of list) this.players.set(p.id, p);
      }
    });
  }

  private persist(): void {
    // DO는 응답 전 쓰기 완료를 output gate가 보장하므로 fire-and-forget이 안전하다.
    void this.state.storage.put("room", {
      kind: this.kind, seed: this.seed, status: this.status, hostId: this.hostId,
      durationSec: this.durationSec, endsAt: this.endsAt,
      players: [...this.players.values()],
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.headers.get("Upgrade") === "websocket") {
      const playerId = url.searchParams.get("playerId") || "";
      const name = (url.searchParams.get("name") || "게스트").slice(0, 20);
      if (!playerId) return new Response("playerId required", { status: 400 });
      if (!this.players.has(playerId) && this.players.size >= MAX_PLAYERS) {
        return new Response("room full", { status: 409 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.state.acceptWebSocket(server);
      server.serializeAttachment({ playerId } satisfies Attachment);

      let p = this.players.get(playerId);
      if (!p) {
        p = { id: playerId, name, score: 0, board: null, finishedAt: null };
        this.players.set(playerId, p);
      } else {
        p.name = name; // 재접속 시 이름 갱신
      }
      if (!this.hostId) this.hostId = playerId;

      // 진행 중에 들어오면 즉시 보드를 받아 바로 참여한다 (지각 참가 허용)
      if (this.status === "playing" && !p.board) p.board = this.makeBoard();
      this.persist();

      try {
        server.send(JSON.stringify({ t: "state", ...this.publicState() }));
        if (p.board) server.send(JSON.stringify({ t: "board", cells: p.board.cells, rows: p.board.rows, cols: p.board.cols }));
      } catch {}
      this.broadcastState();
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/create" && request.method === "POST") {
      const body = await request.json<{ kind?: string; hostId?: string; durationSec?: number }>();
      // 이미 진행 중인 방을 새 create가 덮어쓰지 못하게 한다 (방코드 충돌 시 참가자 보호)
      if (this.status === "playing") {
        return json({ ok: false, error: "in_progress" }, 409);
      }
      this.kind = body.kind === "tiles" ? "tiles" : "apple";
      this.hostId = body.hostId ?? null;
      this.durationSec = clamp(body.durationSec ?? 120, MIN_DURATION, MAX_DURATION);
      this.status = "lobby";
      this.seed = 0;
      this.endsAt = 0;
      this.players.clear();
      this.persist();
      return json({ ok: true, kind: this.kind, durationSec: this.durationSec });
    }

    if (url.pathname === "/info") {
      return json({ exists: this.seed !== 0 || this.players.size > 0 || this.status !== "lobby", ...this.publicState() });
    }

    return new Response("Not Found", { status: 404 });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== "string") return;
    const att = ws.deserializeAttachment() as Attachment | null;
    const p = att && this.players.get(att.playerId);
    if (!p) return;
    let msg: { t?: string; r?: number; c?: number; r2?: number; c2?: number };
    try { msg = JSON.parse(message) as typeof msg; } catch { return; }

    if (msg.t === "ping") { try { ws.send(JSON.stringify({ t: "pong" })); } catch {} return; }

    if (msg.t === "start") {
      if (p.id !== this.hostId || this.status === "playing") return;
      this.startGame();
      return;
    }

    if (msg.t === "move") {
      if (this.status !== "playing" || !p.board) return;
      if (Date.now() >= this.endsAt) { this.endGame(); return; }
      const res = this.kind === "apple"
        ? applyAppleMove(p.board, num(msg.r), num(msg.c), num(msg.r2), num(msg.c2))
        : applyTilesMove(p.board, num(msg.r), num(msg.c));
      if (res.ok) {
        p.score += res.gained;
        if (remainingTiles(p.board) === 0 || (this.kind === "apple" && !appleHasMove(p.board))) {
          p.finishedAt = Date.now();
        }
        this.persist();
      }
      try { ws.send(JSON.stringify({ t: "moved", ok: res.ok, reason: res.reason, removed: res.removed, score: p.score })); } catch {}
      if (res.ok) this.broadcastScores();
      // 전원이 더 둘 수 없으면 시간이 남아도 끝낸다
      if (p.finishedAt && [...this.players.values()].every((q) => q.finishedAt !== null)) this.endGame();
    }
  }

  webSocketClose(): void { this.broadcastState(); }
  webSocketError(): void {}

  async alarm(): Promise<void> {
    if (this.status === "playing" && Date.now() >= this.endsAt) this.endGame();
  }

  // ── 내부 ──────────────────────────────────────────────────────────────────

  private makeBoard(): MiniBoard {
    return this.kind === "apple" ? createAppleBoard(this.seed) : createTilesBoard(this.seed, TILES_FULL);
  }

  private startGame(): void {
    // 시드는 방장이 시작을 누르는 순간 정한다 — 참가자 전원이 같은 보드를 받는 근거
    this.seed = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
    this.status = "playing";
    this.endsAt = Date.now() + this.durationSec * 1000;
    for (const p of this.players.values()) {
      p.score = 0; p.finishedAt = null; p.board = this.makeBoard();
    }
    this.persist();
    void this.state.storage.setAlarm(this.endsAt + 500);
    for (const ws of this.state.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      const p = att && this.players.get(att.playerId);
      if (!p || !p.board) continue;
      try {
        ws.send(JSON.stringify({ t: "state", ...this.publicState() }));
        ws.send(JSON.stringify({ t: "board", cells: p.board.cells, rows: p.board.rows, cols: p.board.cols }));
      } catch {}
    }
  }

  private endGame(): void {
    if (this.status !== "playing") return;
    this.status = "ended";
    this.persist();
    this.broadcast({ t: "ended", ranking: this.ranking() });
  }

  /**
   * 남은 칸을 1비트씩 담아 base64로 만든다. 리더보드가 상대 보드를 미니어처로 그리는 데 쓴다.
   * 셀 값을 그대로 보내면 170~600칸 × 인원만큼 매 이동마다 오간다 — 비트마스크면 22~75바이트다.
   */
  private maskOf(b: MiniBoard | null): string {
    if (!b) return "";
    const bytes = new Uint8Array(Math.ceil(b.cells.length / 8));
    for (let i = 0; i < b.cells.length; i++) if (b.cells[i] > 0) bytes[i >> 3] |= 1 << (i & 7);
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  private ranking(): Array<{ id: string; name: string; score: number; mask: string }> {
    return [...this.players.values()]
      .sort((a, b) => b.score - a.score || (a.finishedAt ?? Infinity) - (b.finishedAt ?? Infinity))
      .map((p) => ({ id: p.id, name: p.name, score: p.score, mask: this.maskOf(p.board) }));
  }

  private publicState() {
    const geo = this.kind === "apple"
      ? { rows: 10, cols: 17 }
      : { rows: TILES_FULL.rows, cols: TILES_FULL.cols };
    return {
      kind: this.kind,
      status: this.status,
      hostId: this.hostId,
      durationSec: this.durationSec,
      endsAt: this.endsAt,
      serverNow: Date.now(), // 클라이언트 시계가 틀려도 남은 시간을 맞게 그리도록
      ...geo,
      total: this.kind === "apple" ? 170 : TILES_FULL.tiles,
      players: this.ranking(),
    };
  }

  private broadcastState(): void { this.broadcast({ t: "state", ...this.publicState() }); }
  private broadcastScores(): void { this.broadcast({ t: "scores", players: this.ranking() }); }

  private broadcast(obj: unknown): void {
    const s = JSON.stringify(obj);
    for (const ws of this.state.getWebSockets()) { try { ws.send(s); } catch {} }
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.floor(Number(v) || 0)));
}
function num(v: unknown): number {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? n : -1;
}
