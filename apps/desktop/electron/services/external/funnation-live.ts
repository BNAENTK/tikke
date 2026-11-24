// 펀네이션 라이브(funnation.co.kr 방송국) 채팅 어댑터(K 2026-11-25 "펀네이션도 라이브 방송을 한다 — 유튜브처럼 핸들로").
//
// 펀네이션 방송국 주소는 `https://www.funnation.co.kr/store/<핸들>/live/…` 다. 핸들만 알면 로그인 없이 붙는다.
//  1) `GET /api/stores/<핸들>/live/status` → 방송국 주인 id(userId)·방송 중 여부·방송국 이름
//  2) `wss://chat.funnation.co.kr/live?creatorId=<userId>` — 열리면 `{t:"auth",d:{viewerId}}` 한 줄(토큰 없이 = 구경꾼)
//  3) 프레임은 `{t:이벤트, d:내용}` 또는 그 배열. 글자 프레임이거나, 큰 것(지난 채팅)은 deflate-raw 로 눌린 바이너리.
//
// 결제 연결(services/funnation.ts — 위젯 코드)과는 **다른 소켓**이다. 그쪽은 후원 알림 위젯 방, 이쪽은 방송 채팅 방.
// 그래서 연결 칸도 따로 둔다(main 의 sources 열쇠 `funlive`). 이벤트의 source 는 둘 다 "funnation" — 같은 플랫폼이다.
//
// 근거: www.funnation.co.kr 공개 JS(LiveChatSocket, 2026-11-25) + 방송 중인 방에 구경꾼으로 붙어 본 실측
// (chat-history·chat-message·viewer-count 수신 확인). 후원(donation) 이벤트 실물은 아직 못 봤다 — 필드는 공개 JS 기준.
import WebSocket from "ws";
import { inflateRawSync } from "zlib";
import { randomUUID } from "crypto";
import { LiveSource } from "./live-source";
import { fail } from "./connect-fail";
import { nodeFetch } from "./node-fetch";
import { funnationToEvent, type FunnationDonation } from "./funnation";
import type { ExtEvent as YukkeEvent } from "./types";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const SITE = "https://www.funnation.co.kr";
const CHAT = "wss://chat.funnation.co.kr";
/** 서버가 "다시 붙지 마라" 로 닫는 코드(공개 JS 의 terminal close codes). */
const TERMINAL_CLOSE = new Set([4001, 4003, 4004]);
/** 다시 붙어도 소용없는 채팅 오류(강퇴·성인 인증·비밀방). */
const TERMINAL_ERROR = new Set(["KICKED", "AGE_RESTRICTED", "SECRET_LOCKED"]);

/**
 * 핸들·방송국 주소 → 핸들. 못 알아보면 "".
 * `ymss` · `@ymss` · `https://www.funnation.co.kr/store/ymss/live/broadcast` · `funnation.co.kr/store/ymss`
 */
export function funnationHandle(input: string): string {
  let s = String(input ?? "").trim();
  if (!s) return "";
  if (/^(https?:\/\/)?([a-z0-9-]+\.)?funnation\.co\.kr\//i.test(s)) {
    let u: URL;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return ""; }
    const parts = u.pathname.split("/").filter(Boolean);
    const i = parts.indexOf("store");
    s = i >= 0 ? parts[i + 1] ?? "" : "";
    try { s = decodeURIComponent(s); } catch { /* 그대로 */ }
  }
  s = s.replace(/^@/, "");
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(s) ? s : "";
}

/** 펀네이션 채팅 한 줄(공개 JS 가 읽는 필드). */
export interface FunnationChat {
  id?: unknown; userId?: unknown; username?: unknown; message?: unknown; timestamp?: unknown;
  /** "bot" 이면 펀네이션봇("…님 10,000원 후원 감사합니다!") */
  role?: unknown;
  /** 시스템 줄(입장 안내 등) */
  system?: unknown; kind?: unknown;
  /** 운영자가 가린 채팅 */
  blinded?: unknown;
}

/**
 * 채팅 한 줄 → YukkeEvent. 사람이 친 채팅이 아니면 null.
 * 펀네이션봇·시스템 줄·가려진 채팅·빈 채팅은 버린다 — 봇의 "후원 감사합니다" 가 채팅으로 흘러 TTS 가 읽으면 안 된다.
 */
export function funnationChatToEvent(c: FunnationChat | null | undefined, now = Date.now()): YukkeEvent | null {
  if (!c || typeof c !== "object") return null;
  if (c.system === true || c.role === "bot" || c.userId === "system" || c.blinded === true) return null;
  const message = typeof c.message === "string" ? c.message.trim().slice(0, 500) : "";
  if (!message) return null;
  const nickname = (typeof c.username === "string" ? c.username.trim() : "").slice(0, 40) || "시청자";
  const uid = typeof c.userId === "string" || typeof c.userId === "number" ? String(c.userId) : "";
  const id = typeof c.id === "string" || typeof c.id === "number" ? `funlive:${c.id}` : `funlive:${now}:${nickname}:${message.slice(0, 20)}`;
  const ts = Number(c.timestamp);
  return {
    id,
    source: "funnation",
    timestamp: Number.isFinite(ts) && ts > 0 ? ts : now,
    // 결제 연결과 같은 접두(fn:) — 같은 사람이 채팅하고 후원하면 한 사람으로 묶인다(플레이어 자동 인식).
    user: { id: uid ? `fn:${uid}` : `fn:${nickname}`, nickname },
    type: "chat",
    message,
  } as YukkeEvent;
}

/** 소켓 프레임 하나 → 이벤트들. 글자면 그대로, 바이너리면 deflate-raw 를 푼다. 못 읽으면 빈 배열. */
export function funnationLiveFrame(raw: unknown, isBinary: boolean): Array<{ t: string; d?: unknown }> {
  let text: string;
  try {
    const buf = Buffer.isBuffer(raw) ? raw : Array.isArray(raw) ? Buffer.concat(raw as Buffer[]) : raw instanceof ArrayBuffer ? Buffer.from(raw) : null;
    if (isBinary) { if (!buf) return []; text = inflateRawSync(buf).toString("utf8"); }
    else text = buf ? buf.toString("utf8") : String(raw ?? "");
  } catch { return []; }
  let j: unknown;
  try { j = JSON.parse(text); } catch { return []; }
  return (Array.isArray(j) ? j : [j]).filter((e): e is { t: string; d?: unknown } => !!e && typeof e === "object" && typeof (e as { t?: unknown }).t === "string");
}

interface LiveStatus { ok: true; userId: string; isLive: boolean; name: string; ageRestricted: boolean; secret: boolean }

class FunnationLiveService extends LiveSource {
  private ws: WebSocket | null = null;
  private retry: NodeJS.Timeout | null = null;
  private closing = false;
  private gen = 0;
  private guard: { touch(): void; stop(): void } | null = null;
  private creatorId = "";
  /** 구경꾼 id — 사이트는 브라우저에 저장해 두고 계속 쓴다. 앱이 떠 있는 동안 같은 값(시청자수에 한 명으로 잡히게). */
  private viewerId = randomUUID();
  private seen: string[] = [];
  /** 결제 연결(위젯)이 붙어 있으면 후원은 그쪽이 받는다 — main 이 넣어 준다. 없으면 여기서 받는다. */
  private donationsElsewhere: () => boolean = () => false;
  setDonationsElsewhere(fn: () => boolean): void { this.donationsElsewhere = fn; }
  /** 방송 방은 5초마다 시청자수를 보낸다. 60초 무소식이면 죽은 소켓이다. */
  static SILENT_MS = 60_000;
  private stopGuard(): void { this.guard?.stop(); this.guard = null; }

  private async lookup(handle: string): Promise<LiveStatus | "notfound" | "error"> {
    try {
      const r = await nodeFetch(`${SITE}/api/stores/${encodeURIComponent(handle)}/live/status`, { headers: { "User-Agent": UA, Accept: "application/json" } });
      if (r.status === 404) return "notfound";
      const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
      if (!j || j.success !== true || typeof j.userId !== "string" || !j.userId) return r.ok ? "notfound" : "error";
      return { ok: true, userId: j.userId, isLive: j.isLive === true, name: String(j.storeDisplayName ?? "").trim(), ageRestricted: j.ageRestricted === true, secret: j.secret === true };
    } catch { return "error"; }
  }

  async connect(input: string): Promise<void> {
    await this.disconnect();
    this.closing = false;
    this.gen++;
    const handle = funnationHandle(input);
    if (!handle) {
      const why = fail("FL-100", "펀네이션 방송국 핸들을 적으세요(예: ymss). 방송국 주소(funnation.co.kr/store/핸들)를 붙여 넣어도 됩니다.", [`입력 "${String(input).slice(0, 80)}"`]);
      this.setStatus("error", why);
      throw new Error(why);
    }
    this.setStatus("connecting");
    // 조회를 기다리는 사이 끊기·다른 핸들로 다시 연결이 올 수 있다(Codex 리뷰) — 이 시도의 세대를 잡아 두고 기다린 뒤마다 본다.
    // 안 보면 끊은 뒤에 늦게 끝난 조회가 소켓을 열어 "끊었는데 채팅이 들어오는" 상태가 된다.
    const gen = this.gen;
    const st = await this.lookup(handle);
    if (gen !== this.gen || this.closing) return;
    if (st === "notfound" || st === "error") {
      const why = st === "notfound"
        ? fail("FL-404", `펀네이션에 "${handle}" 방송국이 없습니다. 핸들을 다시 확인하세요.`, [`핸들 ${handle}`])
        : fail("FL-410", "펀네이션 서버에 붙지 못했습니다. 잠시 뒤 다시 연결하세요.", [`핸들 ${handle}`]);
      this.setStatus("error", why);
      throw new Error(why);
    }
    this.connectedId = handle;
    this.connectedName = st.name || handle;
    this.creatorId = st.userId;
    // 방송 전이어도 채팅방은 열려 있다 — 붙어서 기다린다(유튜브와 달리 방송을 켠 뒤 다시 누를 필요가 없다).
    this.log(st.isLive ? `펀네이션 "${this.connectedName}" 방송에 붙습니다.` : `펀네이션 "${this.connectedName}" — 아직 방송 전입니다. 채팅방에 붙어 기다립니다.`);
    if (st.ageRestricted || st.secret) this.log("이 방송은 성인 인증·비밀방 설정이 걸려 있어 채팅이 안 올 수 있습니다(로그인 없이 구경꾼으로 붙습니다).");
    const ok = await this.open();
    if (gen !== this.gen || this.closing) return;
    if (!ok) {
      const why = fail("FL-410", "펀네이션 채팅 서버에 붙지 못했습니다. 자동으로 다시 시도합니다.", [`핸들 ${handle}`]);
      // 재시도는 open() 이 이미 걸어 뒀다 — 상태만 알린다.
      this.setStatus("connecting", why);
    }
  }

  /** 붙으면 true. 실패면 false(재시도 예약). */
  private open(): Promise<boolean> {
    const creatorId = this.creatorId;
    if (!creatorId || this.closing) return Promise.resolve(false);
    const gen = this.gen;
    if (this.ws) { try { this.ws.close(); } catch { /* 이미 닫힘 */ } this.ws = null; }
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${CHAT}/live?creatorId=${encodeURIComponent(creatorId)}`, { headers: { Origin: SITE, "User-Agent": UA } });
    } catch { this.scheduleRetry(); return Promise.resolve(false); }
    this.ws = ws;
    this.stopGuard();
    const guard = this.silenceGuard(FunnationLiveService.SILENT_MS, (quiet) => {
      if (this.ws !== ws || gen !== this.gen || this.closing) return;
      this.log(`펀네이션 채팅 연결이 ${Math.round(quiet / 1000)}초 동안 조용해서(소리 없이 끊김) 다시 붙습니다.`);
      this.ws = null;
      try { ws.terminate(); } catch { /* 이미 닫힘 */ }
      this.setStatus("connecting");
      void this.open();
    });
    this.guard = guard;

    return new Promise((resolve) => {
      let settled = false;
      const done = (v: boolean): void => { if (!settled) { settled = true; resolve(v); } };
      const openTimer = setTimeout(() => { if (!settled) { try { ws.terminate(); } catch { /* 이미 닫힘 */ } } }, 20_000);
      ws.on("open", () => {
        if (gen !== this.gen || this.closing || this.ws !== ws) { try { ws.close(); } catch { /* 이미 닫힘 */ } return; }
        clearTimeout(openTimer);
        try { ws.send(JSON.stringify({ t: "auth", d: { viewerId: this.viewerId } })); } catch { /* 곧 재연결 */ }
        guard.touch();
        this.setStatus("connected");
        this.log("펀네이션 채팅방에 들어갔습니다.");
        done(true);
      });
      ws.on("message", (raw, isBinary) => {
        if (gen !== this.gen || this.closing || this.ws !== ws) { try { ws.close(); } catch { /* 이미 닫힘 */ } return; }
        guard.touch();
        for (const ev of funnationLiveFrame(raw, isBinary)) {
          try { this.handle(ev, ws); } catch (err) { console.warn("[funnation-live] 한 건을 못 읽어 건너뜀:", String(err).slice(0, 120)); }
        }
      });
      ws.on("close", (code) => {
        clearTimeout(openTimer);
        guard.stop();
        done(false);
        if (this.ws !== ws) return;
        this.ws = null;
        if (this.closing) return;
        if (TERMINAL_CLOSE.has(code)) {
          const why = fail("FL-403", "펀네이션이 이 채팅방 접속을 닫았습니다. 다시 연결하려면 카드를 누르세요.", [`닫힘 코드 ${code}`]);
          this.closing = true;
          this.setStatus("error", why);
          return;
        }
        this.setStatus("connecting");
        this.scheduleRetry();
      });
      ws.on("error", (err) => {
        console.warn("[funnation-live] 오류:", String(err).slice(0, 120));
        try { ws.close(); } catch { /* 이미 닫힘 */ }
      });
    });
  }

  private once(id: string): boolean {
    if (this.seen.includes(id)) return false;
    this.seen.push(id);
    if (this.seen.length > 400) this.seen.splice(0, this.seen.length - 400);
    return true;
  }

  private handle(ev: { t: string; d?: unknown }, ws: WebSocket): void {
    const d = ev.d as Record<string, unknown> | undefined;
    switch (ev.t) {
      case "chat-message": {
        const e = funnationChatToEvent(d as FunnationChat);
        if (e && this.once(e.id)) this.emit(e);
        return;
      }
      case "donation": {
        // 결제 연결이 붙어 있으면 그쪽이 받는다(같은 후원이 두 소켓으로 온다). id 를 같은 모양으로 만들어 장부도 한 번 더 거른다.
        if (this.donationsElsewhere() || !d) return;
        const e = funnationToEvent({ ...(d as FunnationDonation), donationId: d.donationId ?? d.id });
        if (e && this.once(e.id)) this.emit(e);
        return;
      }
      case "viewer-count": {
        const n = Number(d?.count);
        if (Number.isFinite(n) && n >= 0) this.emitViewers(Math.floor(n));
        return;
      }
      case "server-draining": {
        // 서버 점검·교체 — 알려 준 시간 뒤에 새로 붙는다(끊길 때까지 기다리면 그 사이 채팅이 빈다).
        const ms = Math.max(0, Math.min(60_000, Number(d?.retryAfterMs) || 0));
        const gen = this.gen;
        setTimeout(() => { if (gen === this.gen && this.ws === ws && !this.closing) { this.ws = null; try { ws.close(); } catch { /* 이미 닫힘 */ } void this.open(); } }, ms + 500).unref?.();
        return;
      }
      case "chat-error": {
        const code = typeof d?.code === "string" ? d.code : "";
        if (!TERMINAL_ERROR.has(code)) return;
        const why = fail("FL-403", code === "AGE_RESTRICTED" ? "성인 인증이 필요한 방송이라 채팅을 읽을 수 없습니다." : code === "SECRET_LOCKED" ? "비밀방이라 채팅을 읽을 수 없습니다." : "이 채팅방에서 내보내졌습니다.", [`코드 ${code}`]);
        this.closing = true;
        this.setStatus("error", why);
        try { ws.close(); } catch { /* 이미 닫힘 */ }
        return;
      }
      // chat-history(들어오기 전 채팅)·youtube-chat(유튜브 동시송출 채팅 — 유튜브 연결이 따로 받는다)·그 밖의 방 상태는 안 쓴다.
      default: return;
    }
  }

  private scheduleRetry(): void {
    if (this.retry || this.closing) return;
    const gen = this.gen;
    this.retry = setTimeout(() => { this.retry = null; if (gen === this.gen) void this.open(); }, 5000);
  }

  async disconnect(): Promise<void> {
    this.closing = true;
    this.gen++;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    this.stopGuard();
    if (this.ws) { try { this.ws.close(); } catch { /* 이미 닫힘 */ } this.ws = null; }
    this.connectedId = null;
    this.connectedName = null;
    this.creatorId = "";
    if (this.status !== "idle") this.setStatus("disconnected");
  }
}

export const funnationLiveService = new FunnationLiveService();
