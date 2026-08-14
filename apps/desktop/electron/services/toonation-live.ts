// 투네이션 후원 어댑터 — 알림창을 히든 창으로 띄우고 오간 WS 프레임을 가로챈다.
//
// 왜 이 방식인가: 알림창 URL(toon.at/widget/alertbox/<키>)에 **위젯 키가 들어 있다.**
// 그 페이지를 그대로 띄우면 페이지가 알아서 인증하고 wss://ws.toon.at 에 붙는다.
// 우리는 오간 프레임만 보면 된다 — 로그인·서명을 뚫을 필요가 없다.
//
// ⚠ 메시지 스키마는 아직 실물로 확인하지 못했다(위젯 키가 있어야 후원 프레임을 본다).
//    그래서 필드를 자리로 찍지 않고 **모양으로** 고른다. 원문을 남기는 스위치도 뒀다.
import { randomUUID } from "crypto";
import { BrowserWindow } from "electron";
import type { TikkeEvent } from "@tikke/shared";

export type ToonationSink = (event: TikkeEvent) => void;
export type ToonationRawSink = (raw: string) => void;

/** 표시 문자열에서 숫자만 뽑는다. `parseInt("5,000")` 은 5 가 된다 — 콤마를 먼저 지운다. */
export function parseAmount(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? Math.floor(v) : 0;
  if (typeof v !== "string") return 0;
  const digits = v.replace(/[,\s]/g, "").match(/-?\d+/);
  return digits ? Math.floor(Number(digits[0])) : 0;
}

/** 중첩 객체에서 키 이름으로 값을 찾는다. 스키마가 확정 안 돼 자리 대신 이름으로 고른다. */
function pick(obj: unknown, names: string[], depth = 0): unknown {
  if (depth > 4 || obj === null || typeof obj !== "object") return undefined;
  const rec = obj as Record<string, unknown>;
  for (const n of names) {
    const hit = Object.keys(rec).find((k) => k.toLowerCase() === n);
    if (hit !== undefined && rec[hit] !== null && rec[hit] !== "") return rec[hit];
  }
  for (const v of Object.values(rec)) {
    const deeper = pick(v, names, depth + 1);
    if (deeper !== undefined) return deeper;
  }
  return undefined;
}

/**
 * 투네이션 프레임 하나 → TikkeEvent(gift). 후원이 아니면 null.
 *
 * 이름으로 고르기 때문에 투네이션이 자리를 바꿔도 안 깨진다.
 * 금액을 못 찾으면 **버린다** — 틀린 금액으로 게이지를 올리는 것보다 낫다.
 */
export function toonationToEvent(raw: string): TikkeEvent | null {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return null; }
  if (data === null || typeof data !== "object") return null;

  const amount = parseAmount(pick(data, ["amount", "price", "pay_amount", "payamount", "donation_amount"]));
  if (amount <= 0) return null;

  const nickname = String(pick(data, ["name", "nickname", "sender", "username", "from"]) ?? "").trim() || "익명";
  const message = String(pick(data, ["message", "comment", "text", "content"]) ?? "").trim();
  // 시그니처는 별도 이벤트인지 후원의 옵션인지 아직 확정 못 했다 — 둘 다 잡히게 본다.
  const sigVal = pick(data, ["signature", "signature_name", "sig", "voice", "tts_voice"]);
  const isSignature = sigVal !== undefined && sigVal !== false && String(sigVal).trim() !== "";
  const signature = isSignature ? String(sigVal).trim() : "";

  return {
    id: randomUUID(),
    type: "gift",
    timestamp: Date.now(),
    user: { userId: `toonation:${nickname}`, uniqueId: nickname, nickname, profilePictureUrl: undefined },
    giftName: isSignature ? "투네이션 시그니처" : "투네이션 후원",
    diamondCount: amount,          // 원 단위 그대로. 포인트 환산은 points-service 가 한다
    repeatCount: 1, isStreakEnd: true,
    message,
    ytAmountRaw: `${amount.toLocaleString()}원`,
    ytPlatform: "toonation",
    raw: { platform: "toonation", isSignature, signature },
  } as unknown as TikkeEvent;
}

// 페이지가 만드는 WebSocket 을 감싸 받은 프레임을 전부 넘긴다.
// 페이지 코드를 안 건드리고 전송 계층만 들여다보는 방식이라 UI 가 바뀌어도 안 깨진다.
const TAP = `(function(){
  if (window.__tikkeTap) return "already";
  window.__tikkeTap = true;
  var W = window.WebSocket;
  window.WebSocket = function(u, p){
    var ws = p === undefined ? new W(u) : new W(u, p);
    ws.addEventListener("message", function(e){
      try { console.info("__TIKKE_TOON__" + (typeof e.data === "string" ? e.data : "")); } catch (x) {}
    });
    return ws;
  };
  window.WebSocket.prototype = W.prototype;
  window.WebSocket.CONNECTING = 0; window.WebSocket.OPEN = 1;
  window.WebSocket.CLOSING = 2;    window.WebSocket.CLOSED = 3;
  return "ok";
})()`;

class ToonationLiveService {
  private win: BrowserWindow | null = null;
  private url: string | null = null;
  private sinks = new Set<ToonationSink>();
  private rawSinks = new Set<ToonationRawSink>();
  private retry: NodeJS.Timeout | null = null;
  private closing = false;
  private gen = 0;

  onEvent(h: ToonationSink): () => void { this.sinks.add(h); return () => this.sinks.delete(h); }
  /** 원문 프레임 구독 — 스키마 확정용. 화면의 "원문 보기" 가 쓴다. */
  onRaw(h: ToonationRawSink): () => void { this.rawSinks.add(h); return () => this.rawSinks.delete(h); }
  getUrl(): string | null { return this.url; }
  isConnected(): boolean { return !!this.win && !this.win.isDestroyed(); }
  private emit(e: TikkeEvent): void { for (const h of this.sinks) { try { h(e); } catch { /* 구독자 예외는 삼킨다 */ } } }

  /** 알림창 URL 인지 본다. 아무 주소나 띄우면 안 된다. */
  static isAlertBoxUrl(u: string): boolean {
    return /^https:\/\/(www\.)?toon\.at\/widget\/alertbox\/[A-Za-z0-9_-]+/.test(u.trim());
  }

  connect(url: string): boolean {
    const u = url.trim();
    if (!ToonationLiveService.isAlertBoxUrl(u)) return false;
    this.disconnect();
    this.closing = false;
    this.gen++;
    this.url = u;
    this.open();
    return true;
  }

  private open(): void {
    if (!this.url || this.closing) return;
    const gen = this.gen;

    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        // 알림창마다 세션을 나눠 다른 기능의 쿠키와 안 섞이게 한다.
        partition: "persist:toonation-alertbox",
        backgroundThrottling: false,   // 숨은 창이라 스로틀되면 후원을 놓친다
      },
    });
    this.win = win;

    // 감싸기는 페이지 스크립트보다 **먼저** 들어가야 한다.
    // dom-ready 에 넣으면 이미 만들어진 소켓을 놓친다.
    win.webContents.on("did-start-loading", () => {
      void win.webContents.executeJavaScript(TAP).catch(() => { /* 아직 문서가 없으면 다음 훅에서 */ });
    });
    win.webContents.on("did-finish-load", () => {
      void win.webContents.executeJavaScript(TAP).catch(() => { /* 이미 걸려 있으면 그만 */ });
    });

    win.webContents.on("console-message", (_e, _level, message) => {
      if (gen !== this.gen) return;
      if (!message.startsWith("__TIKKE_TOON__")) return;
      const raw = message.slice("__TIKKE_TOON__".length);
      if (!raw) return;
      for (const h of this.rawSinks) { try { h(raw); } catch { /* 구독자 예외는 삼킨다 */ } }
      const e = toonationToEvent(raw);
      if (e) this.emit(e);
    });

    win.webContents.on("render-process-gone", () => { this.scheduleRetry(gen); });
    win.on("closed", () => {
      if (this.win === win) this.win = null;
      if (!this.closing) this.scheduleRetry(gen);
    });

    void win.loadURL(this.url).catch(() => this.scheduleRetry(gen));
  }

  private scheduleRetry(gen: number): void {
    if (this.retry || this.closing || gen !== this.gen) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      if (gen === this.gen && !this.closing) this.open();
    }, 15000);
  }

  disconnect(): void {
    this.closing = true;
    this.gen++;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    const win = this.win;
    this.win = null;
    if (win && !win.isDestroyed()) { try { win.destroy(); } catch { /* 이미 닫힘 */ } }
    this.url = null;
  }
}

export const toonationLiveService = new ToonationLiveService();
export const isAlertBoxUrl = ToonationLiveService.isAlertBoxUrl;
