// 투네이션 후원 어댑터 — 알림창을 숨은 창으로 띄우고 오간 WS 프레임을 가로챈다.
//
// (tikke 이식) 유케 services/toonation.ts 에서 후원 받기만 옮겼다. 칭호 그림·VIP 효과·그림 서버 확인·
// 알림창 디자인 떠오기는 유케 오버레이 전용이라 뺐다.
//
// 알림창 URL(toon.at/widget/alertbox/<키>)에 위젯 키가 들어 있다. 그 페이지를 그대로
// 띄우면 페이지가 알아서 인증하고 wss://ws.toon.at 에 붙는다. 우리는 오간 프레임만
// 보면 되므로 로그인·서명을 뚫을 필요가 없다.
//
// 실물 프레임(2026-08-17 확인):
//   {"test":1,"code":101,"content":{"message":"…","amount":1000,"name":"KKWA",
//    "tts_locale":"junwoo","level":1,…}}
// 필드는 자리가 아니라 **이름으로** 고른다 — 투네이션이 구조를 바꿔도 안 깨진다.
import { randomUUID } from "crypto";
import { BrowserWindow } from "electron";
import { LiveSource } from "./live-source";
import { fail } from "./connect-fail";
import type { ExtEvent } from "./types";
import { parseAmount } from "./types";

/**
 * 이름 탐색이 들어가면 안 되는 상자들.
 *
 * 안에 `name`·`message` 가 들어 있어 후원자 닉네임·후원 메시지 자리로 새어든다.
 * - 칭호 상자(`*title_info`): 칭호 이름이 닉네임이 된다
 * - 시그니처 상자(`signature`): 익명 후원(`name` 빈 값)의 닉네임이 시그니처 이름이 되고,
 *   메시지가 알림 템플릿 문구가 됐다(유케 실측)
 */
const GRADE_BOXES = new Set(["extra_title_info", "title_info", "signature"]);

/**
 * 중첩 객체에서 키 이름으로 값을 찾는다.
 *
 * **원시값만 받는다** — 객체를 집으면 String() 이 "[object Object]" 가 된다.
 */
function pick(obj: unknown, names: string[], depth = 0): unknown {
  if (depth > 4 || obj === null || typeof obj !== "object") return undefined;
  const rec = obj as Record<string, unknown>;
  const usable = (v: unknown): boolean =>
    v !== null && v !== undefined && v !== "" && typeof v !== "object";
  for (const n of names) {
    const hit = Object.keys(rec).find((k) => k.toLowerCase() === n);
    if (hit !== undefined && usable(rec[hit])) return rec[hit];
  }
  for (const [k, v] of Object.entries(rec)) {
    if (GRADE_BOXES.has(k.toLowerCase())) continue;
    const deeper = pick(v, names, depth + 1);
    if (deeper !== undefined) return deeper;
  }
  return undefined;
}

/** 투네이션 칭호("블루 다이아", "노블레스" 등). 알림창 JS 가 보는 경로 그대로 읽는다. 없으면 "". */
function titleName(data: unknown): string {
  const rec = (data ?? {}) as Record<string, unknown>;
  const content = (rec.content ?? {}) as Record<string, unknown>;
  const boxes = [rec.extra_title_info, content.extra_title_info, rec.title_info, content.title_info];
  for (const box of boxes) {
    if (box === null || typeof box !== "object") continue;
    const n = (box as Record<string, unknown>).name;
    if (typeof n === "string" && n.trim()) return n.trim();
  }
  return "";
}

/**
 * 투네이션 프레임 하나 → ExtEvent. 후원이 아니면 null.
 *
 * 금액을 못 찾으면 **버린다** — 틀린 금액으로 집계를 올리는 것보다 낫다.
 * `test` 필드는 보지 않는다 — 진짜 후원도 test:1 을 달고 온다(유케 실물 신고 2026-09-16).
 */
export function toonationToEvent(raw: string): ExtEvent | null {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return null; }
  if (data === null || typeof data !== "object") return null;

  const amount = parseAmount(pick(data, ["amount", "price", "pay_amount", "payamount", "donation_amount"]));
  if (amount <= 0) return null;

  const nickname = String(pick(data, ["name", "nickname", "sender", "username", "from"]) ?? "").trim() || "익명";
  const message = String(pick(data, ["message", "comment", "text", "content"]) ?? "").trim();
  const grade = titleName(data);

  return {
    id: randomUUID(),
    source: "toonation",
    timestamp: Date.now(),
    type: "donation",
    user: { id: `toonation:${nickname}`, nickname, gradeText: grade ? grade.slice(0, 12) : undefined },
    amount,
    unit: "krw",
    raw: `${amount.toLocaleString()}원`,
    kind: "투네이션",
    message: message || undefined,
  };
}

// 페이지가 받는 WebSocket 프레임을 가로챈다(CDP 감청이 안 붙을 때의 예비 길).
// 프로토타입의 addEventListener 와 onmessage 접근자를 함께 가로챈다 — 어느 경로로 만들어도 메시지는 이 둘 중 하나를 지난다.
const TAP = `(function(){
  if (window.__tikkeTap) return "already";
  window.__tikkeTap = true;
  var P = WebSocket.prototype;

  function report(data){
    try { console.info("__TIKKE_TOON__" + (typeof data === "string" ? data : "")); } catch (x) {}
  }

  var origAdd = P.addEventListener;
  P.addEventListener = function(type, fn, opts){
    if (type === "message") {
      var wrapped = function(e){ report(e && e.data); return fn && fn.apply(this, arguments); };
      return origAdd.call(this, type, wrapped, opts);
    }
    return origAdd.apply(this, arguments);
  };

  var desc = Object.getOwnPropertyDescriptor(P, "onmessage");
  if (desc && desc.set) {
    Object.defineProperty(P, "onmessage", {
      configurable: true,
      enumerable: desc.enumerable,
      get: desc.get,
      set: function(fn){
        var wrapped = function(e){ report(e && e.data); return fn && fn.apply(this, arguments); };
        return desc.set.call(this, wrapped);
      },
    });
  }
  return "ok";
})()`;
const TAP_PREFIX = "__TIKKE_TOON__";

/** 이만큼 프레임(핑 포함)이 없으면 알림창을 새로 연다. 살아 있는 소켓은 12초마다 핑 응답 프레임이 온다. */
const TOON_IDLE_REOPEN_MS = 3 * 60_000;

/** 알림창 URL 인지 본다. 아무 주소나 띄우면 안 된다. */
export function isAlertBoxUrl(u: string): boolean {
  return /^https:\/\/(www\.)?toon\.at\/widget\/alertbox\/[A-Za-z0-9_-]+/.test(u.trim());
}

class ToonationService extends LiveSource {
  private win: BrowserWindow | null = null;
  private retry: NodeJS.Timeout | null = null;
  private closing = false;
  private gen = 0;
  /** CDP 감청이 붙었으면 그쪽만 쓴다 — 둘 다 살아 있으면 같은 후원이 두 번 기록된다(유케 실측). */
  private cdpTap = false;
  /** 마지막으로 프레임(핑 포함)을 받은 시각 — 오래 조용하면 창을 새로 연다. */
  private lastFrameAt = 0;
  private idleTimer: NodeJS.Timeout | null = null;

  /** 리모컨 스위치 변경 프레임(code 211 = 후원 알림, 206 = 일시정지)을 기록한다 — 꺼진 채로 조용해지는 원인을 남긴다. */
  private noteRemoteSwitch(raw: string): void {
    if (!raw.includes('"code":2')) return;
    let d: { code?: number; value?: number } | null = null;
    try { d = JSON.parse(raw); } catch { return; }
    if (d?.code === 211) this.log(d.value === 0 ? "투네이션 리모컨에서 '후원 알림'을 껐습니다 — 새 후원이 안 옵니다." : "투네이션 리모컨에서 '후원 알림'을 켰습니다.");
    else if (d?.code === 206) this.log(d.value === 1 ? "투네이션 리모컨에서 알림을 일시정지했습니다." : "투네이션 리모컨 일시정지가 풀렸습니다.");
  }

  async connect(url: string): Promise<void> {
    const u = url.trim();
    if (!isAlertBoxUrl(u)) {
      // 입력 원문은 싣지 않는다 — 알림창 키는 남의 후원 알림을 열 수 있는 값이고, http:// 나 ?v=1 처럼
      // 모양이 조금만 달라도 뒷부분 가리기가 빗나가 키가 그대로 보였다(Codex 리뷰).
      const why = fail("TN-100", "투네이션 알림창 주소를 넣으세요 (toon.at/widget/alertbox/…).", ["형식: https://toon.at/widget/alertbox/<키>"]);
      this.setStatus("error", why);
      throw new Error(why);
    }
    await this.disconnect();
    this.closing = false;
    this.gen++;
    this.cdpTap = false;
    this.connectedId = u;
    this.connectedName = "투네이션 알림창";
    this.setStatus("connecting");
    this.open();
    this.setStatus("connected");
  }

  private open(): void {
    if (!this.connectedId || this.closing) return;
    // 재시도로 다시 열 때 앞 창을 먼저 닫는다 — 세대를 올려 앞 창의 closed 가 또 재시도를 예약하지 못하게 한다.
    this.gen++;
    const gen = this.gen;
    this.destroyWindow();

    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        partition: "persist:toonation-alertbox",   // 다른 기능의 쿠키와 안 섞는다
        backgroundThrottling: false,               // 숨은 창이라 스로틀되면 후원을 놓친다
      },
    });
    // 알림창은 toon.at 만. 새 창 금지, 다른 도메인 이동 금지.
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    const guard = (e: { preventDefault(): void }, u: string): void => {
      try { if (!/(^|\.)toon\.at$/.test(new URL(u).hostname)) e.preventDefault(); } catch { e.preventDefault(); }
    };
    win.webContents.on("will-navigate", guard);
    win.webContents.on("will-redirect", guard);
    // 숨은 알림창의 소리(투네이션 기본 효과음·TTS)가 스피커로 새지 않게 음소거. 위젯의 알림 차례는 그대로 흐른다.
    win.webContents.setAudioMuted(true);
    this.win = win;

    // 소켓 끊김 뒤 20초 재개방 예약. 프레임이 오면 취소한다.
    let reopenTimer: NodeJS.Timeout | null = null;
    const frameAlive = (): void => {
      this.lastFrameAt = Date.now();
      if (reopenTimer) { clearTimeout(reopenTimer); reopenTimer = null; }
      if (gen === this.gen && !this.closing && this.status === "connecting") this.setStatus("connected");
    };
    // 알림창은 우리가 손대기 전에 소켓을 만든다 — 프로토콜 레벨(CDP)에서 프레임을 직접 읽는다.
    try {
      win.webContents.debugger.attach("1.3");
      void win.webContents.debugger.sendCommand("Network.enable")
        .then(() => { if (gen === this.gen) this.cdpTap = true; })
        .catch(() => { if (gen === this.gen) this.cdpTap = false; });
      let sockets = 0, frames = 0;
      win.webContents.debugger.on("message", (_e, method, params) => {
        if (gen !== this.gen) return;
        if (method === "Network.webSocketCreated") {
          sockets++;
          this.log(`알림창 소켓 연결(${sockets}번째).`);
          return;
        }
        if (method === "Network.webSocketClosed") {
          this.log("알림창 소켓 끊김 — 20초 안에 다시 안 붙으면 창을 새로 엽니다.");
          if (reopenTimer) clearTimeout(reopenTimer);
          reopenTimer = setTimeout(() => {
            reopenTimer = null;
            if (gen !== this.gen || this.closing) return;
            this.log("알림창을 새로 엽니다.");
            this.open();
          }, 20000);
          return;
        }
        if (method !== "Network.webSocketFrameReceived") return;
        const raw = (params as { response?: { payloadData?: string } })?.response?.payloadData;
        if (!raw) return;
        frameAlive();
        if (++frames === 1) this.log("첫 프레임을 받았습니다.");
        this.noteRemoteSwitch(raw);
        const ev = toonationToEvent(raw);
        if (ev) this.emit(ev);
      });
    } catch { /* 디버거를 못 붙이면 아래 페이지 훅(TAP)으로 받는다 */ }

    // 감싸기는 페이지 스크립트보다 먼저 들어가야 한다.
    win.webContents.on("did-start-loading", () => {
      void win.webContents.executeJavaScript(TAP).catch(() => { /* 문서가 아직 없으면 다음 훅에서 */ });
    });
    win.webContents.on("dom-ready", () => {
      void win.webContents.executeJavaScript(TAP).catch(() => { /* 이미 걸려 있으면 그만 */ });
    });
    win.webContents.on("did-finish-load", () => {
      // 리모컨 "후원 알림" 스위치가 꺼져 있으면 위젯이 새 후원을 건너뛴다 — 원인을 기록해 둔다.
      void win.webContents.executeJavaScript("(function(){var p=window.payload;var r=p&&p.remoteConf;return r?{donation:r.donation,alert_pause:r.alert_pause,disabled_donation:r.disabled_donation}:null})()")
        .then((r: { donation?: number; alert_pause?: number; disabled_donation?: number } | null) => {
          if (gen !== this.gen || !r) return;
          if (r.donation === 0) this.log("투네이션 리모컨의 '후원 알림'이 꺼져 있습니다 — 켜기 전에는 새 후원이 안 옵니다.");
          if (r.alert_pause === 1) this.log("투네이션 리모컨에서 알림이 일시정지 상태입니다.");
          if (r.disabled_donation === 1) this.log("투네이션에서 후원 받기가 꺼져 있습니다.");
        })
        .catch(() => { /* 페이지 구조가 바뀌면 그냥 넘어간다 */ });
      void win.webContents.executeJavaScript(TAP).catch(() => { /* 그만 */ });
    });

    // Electron 버전에 따라 인자 모양이 다르다((e, level, message, …) 또는 (e, details)). 둘 다 받는다.
    win.webContents.on("console-message", (...args: unknown[]) => {
      if (gen !== this.gen) return;
      const a1 = args[1];
      const message = typeof a1 === "string"
        ? a1
        : String((args[2] as string | undefined) ?? (a1 as { message?: string } | undefined)?.message ?? "");
      if (!message.startsWith(TAP_PREFIX)) return;
      frameAlive();
      // CDP 감청이 붙어 있으면 같은 프레임을 이미 받았다.
      if (this.cdpTap) return;
      const raw = message.slice(TAP_PREFIX.length);
      if (!raw) return;
      const e = toonationToEvent(raw);
      if (e) this.emit(e);
    });

    try {
      win.webContents.debugger.on("detach", (_e, reason) => {
        if (gen !== this.gen) return;
        this.cdpTap = false;
        this.log(`감청이 떨어졌습니다(${String(reason).slice(0, 60)}) — 페이지 훅으로 전환.`);
      });
    } catch { /* 디버거 없음 */ }
    win.webContents.on("did-fail-load", (_e, code, desc, _url, isMainFrame) => {
      if (gen !== this.gen || code === -3 || isMainFrame === false) return;
      this.log(`알림창 로드 실패(${code} ${String(desc).slice(0, 60)}) — 잠시 뒤 다시 엽니다.`);
      this.scheduleRetry(gen);
    });
    win.webContents.on("render-process-gone", () => this.scheduleRetry(gen));
    win.on("closed", () => {
      if (this.win === win) this.win = null;
      if (!this.closing) this.scheduleRetry(gen);
    });

    // 오래 조용하면 창을 새로 연다 — 소켓 끊김·감청 분리 없이도 죽는 경우를 위한 마지막 그물.
    if (this.idleTimer) clearInterval(this.idleTimer);
    this.lastFrameAt = Date.now();
    this.idleTimer = setInterval(() => {
      if (gen !== this.gen || this.closing || !this.lastFrameAt) return;
      const quiet = Date.now() - this.lastFrameAt;
      if (quiet < TOON_IDLE_REOPEN_MS) return;
      this.log(`${Math.round(quiet / 60000)}분 동안 프레임이 없어 알림창을 새로 엽니다.`);
      this.open();
    }, 60_000);
    this.idleTimer.unref?.();

    void win.loadURL(this.connectedId).catch(() => this.scheduleRetry(gen));
  }

  /** 숨은 창을 확실히 정리한다. 디버거를 떼지 않으면 창이 죽어도 핸들이 남는다. */
  private destroyWindow(): void {
    const win = this.win;
    this.win = null;
    if (!win || win.isDestroyed()) return;
    try { win.webContents.debugger.detach(); } catch { /* 안 붙어 있으면 그만 */ }
    try { win.destroy(); } catch { /* 이미 정리됨 */ }
  }

  private scheduleRetry(gen: number): void {
    if (this.retry || this.closing || gen !== this.gen) return;
    this.setStatus("connecting");
    this.retry = setTimeout(() => {
      this.retry = null;
      if (gen === this.gen && !this.closing) this.open();
    }, 15000);
  }

  /** 숨은 알림창인지 — 앱 이벤트를 보낼 창 목록에서 뺄 때 쓴다. */
  isOwnWindow(w: BrowserWindow): boolean {
    return this.win === w;
  }

  async disconnect(): Promise<void> {
    this.closing = true;
    this.gen++;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    if (this.idleTimer) { clearInterval(this.idleTimer); this.idleTimer = null; }
    this.destroyWindow();
    this.connectedId = null;
    this.connectedName = null;
    if (this.status !== "idle") this.setStatus("disconnected");
  }
}

export const toonationService = new ToonationService();
