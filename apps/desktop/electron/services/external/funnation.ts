// 펀네이션(funnation.co.kr) 후원 어댑터(K 2026-11-09 — 인방모 엑셀 스튜디오 비교 "펀네이션 미지원").
//
// 펀네이션 OBS 오버레이(`https://widget.funnation.co.kr/<위젯코드>/broadcast?sub=donation-alert`)는
// Socket.IO 4 로 `ws.funnation.co.kr` 에 위젯 코드만 들고 붙는다(토큰 없음). 우리도 같은 소켓에 직접 붙는다.
// 투네이션처럼 숨은 창을 띄우지 않는 이유 — 펀네이션 서버는 같은 주소로 열린 창 중 하나만 "소리 담당" 으로
// 정하고, 알림 큐가 모든 알림 창의 완료 신호(alert_done)를 기다린다. 숨은 창이 그 자리를 차지하면 OBS 쪽 소리가
// 사라지거나 다음 알림이 밀린다. 그래서 알림 큐에 끼지 않는 sub(subtitle)로 붙고, alert_done 은 보내지 않는다.
//
// 근거: widget.funnation.co.kr/js/config.js·socket.js·unified-alert-widget.js(2026-11-09 공개 JS).
// ⚠ 실제 위젯 코드로 후원이 들어오는 것은 아직 실측 전이다 — 첫 방송 전에 테스트 후원(펀네이션 대시보드 「테스트 전송」은
//   test_donation 이라 집계하지 않는다)과 소액 실후원으로 확인할 것(checklist-funnation.md).
import WebSocket from "ws";
import { LiveSource } from "./live-source";
import { fail } from "./connect-fail";
import type { ExtEvent as YukkeEvent } from "./types";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const WS_BASE = "wss://ws.funnation.co.kr/socket.io/";
/** 알림 큐에 끼지 않는 위젯 종류 — 후원 자막. 원본 donation 이벤트는 같은 방 전체로 온다. */
const SUB = "subtitle";

/** 펀네이션 원본 후원 한 건(공개 위젯 JS 의 normalizeAlertData 가 읽는 필드). */
export interface FunnationDonation {
  donationId?: unknown; alertKey?: unknown;
  donorName?: unknown; senderName?: unknown; nickname?: unknown;
  donorId?: unknown; userId?: unknown;
  amount?: unknown; message?: unknown;
  isAnonymous?: unknown; isReplay?: unknown;
  /** FUNNATION | TOONATION | BANK_TRANSFER | MANUAL */
  donationSource?: unknown;
  donationType?: unknown;
}

/**
 * 오버레이 주소·위젯 코드 → 위젯 코드. 못 알아보면 "".
 * `https://widget.funnation.co.kr/AB12cd/broadcast?sub=donation-alert` → `AB12cd`, `?code=AB12cd` 도 받는다.
 */
export function funnationCode(input: string): string {
  const s = String(input ?? "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) {
    let u: URL;
    try { u = new URL(s); } catch { return ""; }
    if (!/(^|\.)funnation\.co\.kr$/i.test(u.hostname)) return "";
    const q = u.searchParams.get("code");
    const code = q || u.pathname.split("/").filter(Boolean)[0] || "";
    return /^[A-Za-z0-9_-]{4,64}$/.test(code) ? code : "";
  }
  return /^[A-Za-z0-9_-]{4,64}$/.test(s) ? s : "";
}

/**
 * 펀네이션 후원 한 건 → YukkeEvent. 후원이 아니면 null.
 * - 펀네이션으로 들어온 후원만 받는다(donationSource=FUNNATION). 펀네이션은 투네이션·계좌 후원도 모아 보여 주는데,
 *   유케는 그것들을 직접 받으므로 여기서 또 받으면 두 번 센다. 출처 표시가 없는 예전 서버 후원은 받는다.
 * - 재송출(isReplay)·0원·벌금(음수)은 후원이 아니다.
 */
export function funnationToEvent(d: FunnationDonation | null | undefined, now = Date.now()): YukkeEvent | null {
  if (!d || typeof d !== "object") return null;
  if (d.isReplay === true) return null;
  const src = typeof d.donationSource === "string" ? d.donationSource.toUpperCase() : "";
  if (src && src !== "FUNNATION") return null;
  const amount = Math.floor(Number(d.amount));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const anon = d.isAnonymous === true;
  const name = anon ? "익명" : String(d.donorName ?? d.senderName ?? d.nickname ?? "").trim().slice(0, 40) || "익명";
  const idRaw = d.donationId ?? d.alertKey;
  const id = typeof idRaw === "string" || typeof idRaw === "number" ? `funnation:${idRaw}` : `funnation:${now}:${name}:${amount}`;
  const who = d.donorId ?? d.userId;
  const message = typeof d.message === "string" && d.message.trim() ? d.message.slice(0, 300) : undefined;
  return {
    id,
    source: "funnation",
    timestamp: now,
    user: { id: !anon && (typeof who === "string" || typeof who === "number") ? `fn:${who}` : `fn:${name}`, nickname: name },
    type: "donation",
    amount, unit: "krw",                 // 펀네이션은 원화
    raw: `${amount.toLocaleString()}원`,
    kind: "펀네이션",
    message,
  } as YukkeEvent;
}

/**
 * Socket.IO 텍스트 프레임 한 장 → 후원 원본들. `42["donation",{…}]`, `42["widget-event",{"type":"donation","data":{…}}]`.
 * 테스트 후원(test_donation)·알림 큐 신호(overlay_alert)는 안 받는다 — overlay_alert 에는 테스트 표시가 없어 가를 수 없다.
 */
export function funnationFrame(frame: string): FunnationDonation[] {
  if (!frame.startsWith("42")) return [];
  let arr: unknown;
  try { arr = JSON.parse(frame.slice(2)); } catch { return []; }
  if (!Array.isArray(arr) || typeof arr[0] !== "string") return [];
  const [name, body] = arr as [string, unknown];
  if (name === "donation" && body && typeof body === "object") return [body as FunnationDonation];
  if (name === "widget-event" && body && typeof body === "object") {
    const w = body as { type?: unknown; data?: unknown };
    if (w.type === "donation" && w.data && typeof w.data === "object") return [w.data as FunnationDonation];
  }
  return [];
}

class FunnationService extends LiveSource {
  private ws: WebSocket | null = null;
  private retry: NodeJS.Timeout | null = null;
  private closing = false;
  private gen = 0;
  private guard: { touch(): void; stop(): void } | null = null;
  /** 같은 후원이 donation·widget-event 로 두 번 올 수 있다 — 최근 id 로 거른다. */
  private seen: string[] = [];
  /** 서버 핑이 25초마다 온다. 70초 무소식이면 죽은 소켓이다. */
  static SILENT_MS = 70_000;
  private stopGuard(): void { this.guard?.stop(); this.guard = null; }

  async connect(input: string): Promise<void> {
    await this.disconnect();
    this.closing = false;
    this.gen++;
    const code = funnationCode(input);
    if (!code) {
      // 입력 원문은 싣지 않는다 — 위젯 코드는 남의 후원 알림을 열 수 있는 키라 화면 오류 문구로 새면 안 된다(Codex 리뷰).
      const why = fail("FN-100", "펀네이션 › 방송 › 오버레이 주소(OBS 오버레이 URL)를 통째로 붙여넣으세요.", ["형식: https://widget.funnation.co.kr/<위젯코드>/broadcast…"]);
      this.setStatus("error", why);
      throw new Error(why);
    }
    this.connectedId = code;
    this.connectedName = `펀네이션 위젯 ${code.slice(0, 4)}…`;
    this.setStatus("connecting");
    const r = await this.open();
    if (r !== true) {
      const why = fail("FN-410", r === "invalid" ? "펀네이션이 이 위젯 코드를 모릅니다. 오버레이 주소를 다시 복사하세요." : "펀네이션 서버에 붙지 못했습니다.", [`코드 ${code.slice(0, 4)}…`]);
      this.setStatus("error", why);
      if (r === "invalid") { this.closing = true; this.connectedId = null; }
      throw new Error(why);
    }
  }

  /** 붙어서 방에 들어가면 true. 위젯 코드가 틀리면 "invalid", 통신 실패면 false(재시도 예약). */
  private open(): Promise<true | false | "invalid"> {
    const code = this.connectedId;
    if (!code) return Promise.resolve(false);
    const gen = this.gen;
    if (this.ws) { try { this.ws.close(); } catch { /* 이미 닫힘 */ } this.ws = null; }
    const q = new URLSearchParams({ EIO: "4", transport: "websocket", widgetCode: code, widgetType: "broadcast", sub: SUB });
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${WS_BASE}?${q}`, { headers: { Origin: "https://widget.funnation.co.kr", "User-Agent": UA } });
    } catch { this.scheduleRetry(); return Promise.resolve(false); }
    this.ws = ws;
    this.stopGuard();
    const guard = this.silenceGuard(FunnationService.SILENT_MS, (quiet) => {
      if (this.ws !== ws || gen !== this.gen || this.closing) return;
      this.log(`펀네이션 연결이 ${Math.round(quiet / 1000)}초 동안 조용해서(소리 없이 끊김) 다시 붙습니다.`);
      this.ws = null;
      try { ws.terminate(); } catch { /* 이미 닫힘 */ }
      this.setStatus("connecting");
      void this.open();
    });
    this.guard = guard;

    return new Promise((resolve) => {
      let settled = false;
      const done = (v: true | false | "invalid"): void => { if (!settled) { settled = true; resolve(v); } };
      // 방에 들어간 뒤 2초 안에 "Invalid widget code" 가 안 오면 붙은 것으로 본다.
      let joinTimer: NodeJS.Timeout | null = null;
      ws.on("message", (raw) => {
        if (gen !== this.gen) { try { ws.close(); } catch { /* 이미 닫힘 */ } return; }
        guard.touch();
        const m = String(raw);
        if (m.startsWith("0")) { try { ws.send("40"); } catch { /* 곧 재연결 */ } return; }           // 엔진 핸드셰이크 → 네임스페이스 접속
        if (m === "2") { try { ws.send("3"); } catch { /* 곧 재연결 */ } return; }                    // 핑 → 퐁
        if (m.startsWith("40")) {
          try { ws.send("42" + JSON.stringify(["join-room", { widgetCode: code, widgetType: "broadcast", sub: SUB }])); } catch { /* 곧 재연결 */ }
          joinTimer = setTimeout(() => {
            if (this.ws !== ws) return;
            this.setStatus("connected");
            this.log("펀네이션 위젯 방에 들어갔습니다.");
            done(true);
          }, 2000);
          return;
        }
        if (m.startsWith('42["error"')) {
          if (/Invalid widget code/i.test(m)) {
            if (joinTimer) clearTimeout(joinTimer);
            this.log("펀네이션: 위젯 코드가 틀립니다(Invalid widget code).");
            this.closing = true;
            try { ws.close(); } catch { /* 이미 닫힘 */ }
            done("invalid");
          }
          return;
        }
        for (const d of funnationFrame(m)) {
          let e: YukkeEvent | null = null;
          try { e = funnationToEvent(d); } catch (err) { console.warn("[funnation] 한 건을 못 읽어 건너뜀:", String(err).slice(0, 120)); }
          if (!e || this.seen.includes(e.id)) continue;
          this.seen.push(e.id);
          if (this.seen.length > 300) this.seen.splice(0, this.seen.length - 300);
          this.emit(e);
        }
      });
      ws.on("close", () => {
        guard.stop();
        if (joinTimer) clearTimeout(joinTimer);
        done(false);
        if (this.ws !== ws) return;
        this.ws = null;
        if (!this.closing) { this.setStatus("connecting"); this.scheduleRetry(); }
      });
      ws.on("error", (err) => {
        console.warn("[funnation] 오류:", String(err).slice(0, 120));
        try { ws.close(); } catch { /* 이미 닫힘 */ }
      });
    });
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
    if (this.status !== "idle") this.setStatus("disconnected");
  }
}

export const funnationService = new FunnationService();
