// 자체 서명 — 외부 서명 서비스 없이 우리가 직접 연결 정보를 만든다.
//
// 커넥터(tiktok-live-connector)에는 `signedWebSocketProvider` 라는 공식 확장점이 있다.
// 이걸 넘기면 커넥터가 외부 서명 경로를 **아예 안 탄다**
// (client.js:196 에서 확인). 서명 서버를 흉내 낼 필요가 없다.
//
// 서명 알고리즘(X-Bogus)은 리버스하지 않는다 — TikTok 이 자주 바꿔서 따라가면 진다.
// 대신 **TikTok 에게 서명을 시킨다**: 히든 창으로 라이브 페이지를 띄우면 TikTok 자체 JS 가
// webcast/im/fetch 를 서명해서 보낸다. 우리는 그 요청을 CDP 로 잡아 파라미터만 가져온다.
// 응답 본문은 필요 없다 — 서명된 파라미터로 WebSocket 을 열면 서버가 첫 커서를 내려 준다.
//
// 로그인 세션이 필요하다. 로그아웃 상태에서는 라이브 중인 방도 offline 셸로 내려와
// 서명 자체가 만들어지지 않는다(실측). 앱이 이미 쓰는 로그인 파티션을 재사용한다.
//
// Puppeteer 는 안 쓴다. tikke 는 Electron 이라 Chromium 이 앱 안에 있다 —
// 사용자 PC 에 Chrome 이 없어도 동작한다(경쟁사는 Chrome 설치를 요구한다).
import { BrowserWindow, session } from "electron";

/** 히든 창과 WS 헤더가 같은 UA 를 써야 한다. 다르면 TikTok 이 다른 클라이언트로 본다. */
export const SIGN_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** dom-ready 상한. 라이브 페이지는 loadURL 이 끝나지 않으므로 완료를 기다리면 안 된다. */
const LOAD_TIMEOUT_MS = 25_000;
/** 숨은 창이 멈춰도 main에서 대기를 끝내고, 완료된 타이머는 해제한다. */
async function withDeadline<T>(pending: Promise<T>, ms: number, stage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${stage} 시간 초과`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
/** 놀고 있는 히든 창을 닫는 시간. */
const IDLE_CLOSE_MS = 5 * 60_000;

/** 서명이 실려 오는 파라미터. 하나라도 있어야 서명된 요청이다. */
const SIGN_PARAMS = ["X-Bogus", "X-Gnarly", "msToken", "_signature"];

/** 커넥터가 provider 에 넘겨주는 값. */
export interface SignedWsParams {
  roomId?: string;
  uniqueId?: string;
  sessionId?: string;
  ttTargetIdc?: string;
  useMobile?: boolean;
}

/** 커넥터가 기대하는 반환 형태(ProtoMessageFetchResult 호환). */
export interface SignedWsResult {
  messages: unknown[];
  cursor: string;
  fetchInterval: string;
  now: string;
  internalExt: string;
  fetchType: number;
  wsParams: Record<string, string>;
  heartBeatDuration: string;
  needsAck: boolean;
  wsUrl: string;
  isFirst: boolean;
  historyCommentCursor: string;
  historyNoMore: boolean;
}

/**
 * 서명 창이 쓰는 세션.
 *
 * 로그아웃 세션으로는 라이브를 볼 수 없다 — 라이브 중인 방인데도 offline 셸이 내려오고,
 * 그래서 페이지가 im/fetch 를 아예 안 보내고 room/enter 는 403 이 된다(실측).
 * 앱이 이미 쓰는 로그인 파티션을 그대로 재사용한다(리그·랭킹 기능이 쓰는 그 세션).
 */
const SIGN_PARTITION = "persist:tiktok-auth";

/**
 * 로그인이 없을 때 쓰는 빈 세션.
 *
 * 예전엔 "로그아웃이면 offline 셸이 와서 서명이 안 만들어진다"고 보고 자체 서명을 아예 껐다.
 * 2026-10-08 재실측: 로그인 없는 창에서도 서명 SDK 와 방 번호는 정상으로 올라오고, 우리가 쏜
 * im/fetch 에 서명이 붙는다. 다만 커넥터 쿠키만으로 WebSocket 을 열면 계정에 따라 WS200 이
 * 나고, **이 창의 쿠키(ttwid·msToken 등)를 커넥터에 넘기면** 두 계정 모두 채팅이 들어왔다
 * (경쟁사도 같은 방식). 그래서 로그인 없는 사용자도 외부 서명 서비스(분당 쿼터) 없이 붙는다.
 * 로그인 세션과 섞이지 않게 파티션을 따로 쓴다.
 */
const ANON_PARTITION = "persist:tiktok-sign-anon";

const WS_BASE = "wss://webcast-ws.tiktok.com/webcast/im/ws_proxy/ws_reuse_supplement/";

class SignProvider {
  private win: BrowserWindow | null = null;
  private ready: Promise<void> | null = null;
  private roomUser = "";
  /** 히든 창에 **실제로 떠 있는** 계정. roomUser(요청된 계정)와 다르면 창을 새로 띄운다. */
  private loadedUser = "";
  /** 히든 창이 쓰는 세션. 로그인 여부가 바뀌면 창을 새로 띄운다. */
  private loadedPartition = "";
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  /** 우리가 쏜 im/fetch 를 CDP 로 골라내는 마커. */
  private marker: string | null = null;
  /** 마커가 붙은 요청이 실제로 나갈 때의 URL(서명 포함). */
  private markerHit: string | null = null;

  // ── 히든 창 ────────────────────────────────────────────────────────────

  private closeWindow(): void {
    if (this.win && !this.win.isDestroyed()) {
      try { this.win.webContents.debugger.detach(); } catch { /* 이미 떨어짐 */ }
      this.win.destroy();
    }
    this.win = null;
    this.ready = null;
    this.loadedUser = "";
    this.marker = null;
    this.markerHit = null;
  }

  private touchIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      console.log("[sign] 유휴 — 히든 창 정리");
      this.closeWindow();
    }, IDLE_CLOSE_MS);
  }

  /** 이 창인지. 앱 이벤트 브로드캐스트에서 빼기 위해 쓴다(외부 페이지다). */
  isSignWindow(w: BrowserWindow): boolean {
    return this.win !== null && !this.win.isDestroyed() && this.win === w;
  }

  /** 앱 종료 시 호출. 안 닫으면 프로세스가 남는다. */
  stop(): void {
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    this.closeWindow();
  }

  private async ensureWindow(username: string): Promise<BrowserWindow> {
    const user = username.replace(/^@/, "").trim().toLowerCase();
    // 다른 방이면 페이지를 바꿔야 한다. 비교 대상은 **실제로 떠 있는 계정**이다 —
    // roomUser 는 setRoom() 이 연결 직전에 미리 바꿔 놓아서, 그걸 기준으로 삼으면
    // 이전 방송 페이지를 그대로 재사용해 엉뚱한 방의 서명을 만든다(실측).
    if (user && user !== this.loadedUser) { this.closeWindow(); }
    // 로그인했다가 로그아웃했거나 그 반대면 세션이 달라야 한다 — 창을 새로 띄운다
    const partition = (await this.hasLoginSession()) ? SIGN_PARTITION : ANON_PARTITION;
    if (this.win && this.loadedPartition && partition !== this.loadedPartition) { this.closeWindow(); }
    if (user) this.roomUser = user;
    if (this.win && !this.win.isDestroyed() && this.ready) {
      await this.ready;
      return this.win;
    }

    this.closeWindow();
    this.roomUser = user || this.roomUser;

    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 720,
      webPreferences: {
        partition,
        backgroundThrottling: false,   // 숨은 창은 타이머가 죽어 서명이 멈춘다
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    this.win = win;
    this.loadedPartition = partition;
    console.log(`[sign] 창 생성됨(${partition === ANON_PARTITION ? "로그인 없음" : "로그인"}) — 디버거 부착`);

    // 라이브 페이지라 방송 소리가 그대로 난다. 창은 안 보이는데 소리만 들려
    // 원인을 못 찾는다 — 서명에 소리·영상은 필요 없다.
    win.webContents.setAudioMuted(true);

    // 디버거는 **로드 전에** 붙인다. 우리가 쏜 im/fetch 가 실제로 나갈 때의 URL —
    // SDK 가 서명을 붙인 최종 형태 — 을 잡아야 WebSocket 파라미터를 물려줄 수 있다.
    this.markerHit = null;
    let netReady: Promise<unknown> = Promise.resolve();
    try {
      win.webContents.debugger.attach("1.3");
      // Network.enable 을 기다리지 않고 로드하면, 페이지가 초반에 **딱 한 번** 보내는
      // im/fetch 를 놓친다. 캡처가 켜진 뒤에 로드해야 한다.
      netReady = win.webContents.debugger.sendCommand("Network.enable");
      win.webContents.debugger.on("message", (_e, method, params) => {
        if (method !== "Network.requestWillBeSent") return;
        const url = (params as { request?: { url?: string } }).request?.url ?? "";
        if (!url.includes("/webcast/im/fetch")) return;
        if (url.includes("/history")) return;
        if (!this.marker || !url.includes(`${this.marker}=1`)) return;
        if (!SIGN_PARAMS.some((p) => url.includes(`${p}=`))) return;
        this.markerHit = url;
      });
    } catch (err) {
      console.warn("[sign] 디버거 부착 실패:", String(err).slice(0, 100));
    }

    this.ready = (async () => {
      win.webContents.on("dom-ready", () => {
        win.webContents.setAudioMuted(true);
        void win.webContents.executeJavaScript(`
          Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
          if (!window.chrome) window.chrome = { runtime: {} };
          // 숨긴 창은 document.hidden 이 true 라 TikTok 이 라이브 연결을 미룬다 —
          // 그러면 서명된 im/fetch 가 아예 안 나간다. 보이는 것처럼 속인다.
          try {
            Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
            Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
            Object.defineProperty(document, 'webkitHidden', { get: () => false, configurable: true });
            window.addEventListener('visibilitychange', (e) => e.stopImmediatePropagation(), true);
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new Event('focus'));
          } catch (e) {}
          // 영상은 멈춘다 — 음소거만으로는 디코딩 부하가 계속 든다.
          try {
            const stop = () => document.querySelectorAll('video,audio').forEach((m) => {
              try { m.muted = true; m.pause(); } catch (e) {}
            });
            stop(); setInterval(stop, 2000);
          } catch (e) {}
        `).catch(() => { /* 페이지가 막으면 넘어간다 */ });
      });

      // 캡처가 켜진 뒤에 로드한다. 다만 Network.enable 응답이 안 오는 경우가 있어
      // 무한정 기다리면 연결이 통째로 멈춘다 — 짧게 끊고 진행한다.
      await Promise.race([
        netReady,
        new Promise((r) => setTimeout(r, 3000)),
      ]).catch(() => { /* 실패해도 로드는 진행 */ });
      console.log("[sign] 캡처 준비 완료");

      const target = `https://www.tiktok.com/@${this.roomUser}/live`;
      this.loadedUser = this.roomUser;
      console.log(`[sign] 히든 창 로드: @${this.roomUser}`);

      // 라이브 페이지는 소켓·영상이 계속 붙어 loadURL 이 끝나지 않는다.
      const domReady = new Promise<void>((res) => win.webContents.once("dom-ready", () => res()));
      void win.loadURL(target, { userAgent: SIGN_USER_AGENT })
        .catch(() => { /* 실패는 아래 타임아웃이 잡는다 */ });
      await Promise.race([
        domReady,
        new Promise((_r, rej) => setTimeout(() => rej(new Error("페이지 로드 시간 초과")), LOAD_TIMEOUT_MS)),
      ]);
    })();

    await this.ready;
    return win;
  }

  /**
   * 페이지 안에서 im/fetch 를 **서명 없이** 쏜다.
   *
   * TikTok 라이브 페이지의 window.fetch 는 webmssdk 가 감싸 두어, 요청이 나가는 순간
   * X-Bogus·X-Gnarly·X-Dynosaur·msToken 이 자동으로 붙는다(실측: 무서명 URL → 200).
   * 반대로 우리가 X-Bogus 를 미리 붙여 보내면 SDK 재서명과 어긋나 403 이 된다 —
   * 서명은 건드리지 않고 SDK 에 맡긴다.
   *
   * 실제로 나간 URL(서명 포함)은 CDP 로 잡는다. 마커 파라미터로 우리 요청만 골라낸다.
   * 응답도 페이지 안에서 받는다 — Node 에서 같은 URL 을 다시 쏘면 세션·TLS 지문이 달라 403.
   */
  private async fetchIm(win: BrowserWindow, roomId: string): Promise<string> {
    const marker = `tk${Date.now().toString(36)}`;
    const params = new URLSearchParams({
      aid: "1988",
      app_language: "en",
      app_name: "tiktok_web",
      browser_language: "en",
      browser_name: "Mozilla",
      browser_online: "true",
      browser_platform: "Win32",
      browser_version: SIGN_USER_AGENT,
      client_enter: "1",
      cookie_enabled: "true",
      cursor: "",
      device_platform: "web",
      did_rule: "3",
      fetch_rule: "1",
      history_comment_count: "6",
      identity: "audience",
      internal_ext: "",
      last_rtt: "0",
      live_id: "12",
      resp_content_type: "protobuf",
      room_id: roomId,
      screen_height: "1080",
      screen_width: "1920",
      sup_ws_ds_opt: "1",
      tz_name: "Asia/Seoul",
      version_code: "270000",
      webcast_language: "en",
      ws_direct: "1",
      [marker]: "1",
    });
    const target = `https://webcast.tiktok.com/webcast/im/fetch/?${params.toString()}`;

    this.marker = marker;
    this.markerHit = null;
    try {
      // 응답은 볼 필요가 없다. 목적은 **서명이 붙은 채로 나가는 요청** 하나를 만드는 것.
      // (브라우저 안에서 이 요청은 403 이 뜬다 — 그래도 서명 캡처에는 지장이 없다.)
      //
      // 단, 서명 SDK 가 fetch 를 감싸기 전에 쏘면 무서명 요청이 나가 캡처에서 걸러진다.
      // dom-ready 직후엔 아직 안 올라와 있다 — SDK 가 붙을 때까지 기다린다.
      const fired = await withDeadline(win.webContents.executeJavaScript(`(async () => {
        for (let i = 0; i < 60; i++) {
          if (window.byted_acrawler && typeof window.byted_acrawler.frontierSign === 'function') break;
          await new Promise(function (r) { setTimeout(r, 250); });
        }
        if (!window.byted_acrawler) return 'ERR:서명 SDK 가 올라오지 않았습니다';
        // 필요한 것은 요청 URL뿐이다. 응답을 기다리면 캡처 후에도 연결이 멈춘다.
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          void fetch(${JSON.stringify(target)}, { credentials: 'include', signal: controller.signal })
            .catch(() => {}).finally(() => clearTimeout(timer));
        } catch (e) { clearTimeout(timer); }
        return 'ok';
      })()`), 20_000, "서명 요청") as string;
      if (fired !== "ok") throw new Error(String(fired).replace(/^ERR:/, ""));

      // 요청 발송 직후에는 CDP 메시지가 아직 도착하지 않을 수 있다.
      for (let i = 0; i < 20 && !this.markerHit; i++) await new Promise((r) => setTimeout(r, 100));
      const hit = this.markerHit;
      if (!hit) throw new Error("서명된 요청을 잡지 못했습니다");
      console.log("[sign] 서명된 im/fetch 캡처");

      const signed = new URL(hit);
      signed.searchParams.delete(marker);
      const signedUrl = signed.toString();

      return signedUrl;
    } finally {
      this.marker = null;
    }
  }



  /**
   * 커넥터의 signedWebSocketProvider. 초기 커서·wsUrl·wsParams 를 만들어 준다.
   * 이 함수가 있으면 커넥터는 외부 서명 서비스를 부르지 않는다.
   */
  /**
   * 연결할 계정을 미리 알려 준다.
   * 커넥터는 `connectWithUniqueId` 일 때만 uniqueId 를 넘겨서, 기본 경로에서는
   * provider 가 계정을 모른다 — 그래서 tiklive 가 연결 직전에 넣어 준다.
   */
  /**
   * 서명 창이 쓸 로그인 세션이 있는지. 없으면 로그인 없는 세션(ANON_PARTITION)으로 서명한다.
   */
  async hasLoginSession(): Promise<boolean> {
    try {
      const rows = await session.fromPartition(SIGN_PARTITION).cookies.get({ domain: ".tiktok.com", name: "sessionid" });
      return Boolean(String(rows?.[0]?.value ?? "").trim());
    } catch {
      return false;
    }
  }

  /**
   * 로그인 없이 서명했을 때 커넥터에 넘길 쿠키(`이름=값`).
   * 서명 창과 같은 쿠키로 WebSocket 을 열어야 계정에 상관없이 붙는다(ANON_PARTITION 주석 참고).
   * 로그인 세션으로 서명했으면 빈 배열 — 기존 로그인 경로의 동작은 바꾸지 않는다.
   */
  async connectorCookies(): Promise<string[]> {
    if (this.loadedPartition !== ANON_PARTITION) return [];
    try {
      const rows = await session.fromPartition(ANON_PARTITION).cookies.get({ url: "https://www.tiktok.com" });
      return rows.filter((c) => c.name && c.value).map((c) => `${c.name}=${c.value}`);
    } catch {
      return [];
    }
  }

  setRoom(username: string): void {
    const clean = username.replace(/^@/, "").trim().toLowerCase();
    if (clean) this.roomUser = clean;
  }

  /**
   * 방 번호를 라이브 페이지 HTML 에서 직접 뽑는다.
   *
   * 커넥터의 `fetchRoomId()` 는 외부 서명 서비스를 거친다 — 그걸 쓰면 provider 까지
   * 가지도 못하고 앞단에서 막힌다. `connect(roomId)` 로 번호를 넘기면 그 호출이 사라진다.
   */
  async resolveRoomId(username: string): Promise<string> {
    const user = username.replace(/^@/, "").trim().toLowerCase();

    // 라이브 페이지 HTML 에는 방송이 켜져 있으면 roomId 가 들어 있다. 로그인 없이도 이 값은 온다.
    try {
      const res = await fetch(`https://www.tiktok.com/@${user}/live`, {
        signal: AbortSignal.timeout(10_000),
        headers: {
          "User-Agent": SIGN_USER_AGENT,
          "Accept": "text/html,application/xhtml+xml",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
      if (res.ok) {
        const html = await res.text();
        const m = html.match(/"roomId"\s*:\s*"(\d{10,})"/) ?? html.match(/room_id["'=:\s]+(\d{10,})/);
        if (m?.[1]) {
          console.log(`[sign] 방 번호 ${m[1]} (HTML)`);
          return m[1];
        }
      }
    } catch { /* 아래 창 폴백 */ }

    // HTML 로 못 뽑았을 때만 창에서 본다. 창은 서명에 어차피 필요하므로 추가 비용이 적다.
    const win = await this.ensureWindow(user);
    this.touchIdle();
    const pick = `(function () {
      // 방 번호는 SIGI_STATE 에 있다. HTML 은 SSR 초기값이라 roomId 가 빈 문자열로 남는다(실측).
      // 경로도 liveRoom 이 아니라 user 아래다 — 바뀔 수 있어 못 찾으면 얕게 훑는다.
      try {
        var u = window.SIGI_STATE && window.SIGI_STATE.LiveRoom
          && window.SIGI_STATE.LiveRoom.liveRoomUserInfo;
        var r = u && ((u.user && u.user.roomId) || (u.liveRoom && u.liveRoom.roomId));
        if (r && String(r).length > 9) return String(r);
      } catch (e) { /* 상태가 아직 없음 */ }
      try {
        var found = "";
        (function walk(o, d) {
          if (found || d > 6 || !o || typeof o !== "object") return;
          for (var k in o) {
            try {
              var v = o[k];
              if ((k === "roomId" || k === "room_id") && v && String(v).length > 9) { found = String(v); return; }
              if (v && typeof v === "object") walk(v, d + 1);
            } catch (e) { /* 접근 불가 필드 */ }
          }
        })(window.SIGI_STATE, 0);
        if (found) return found;
      } catch (e) { /* 훑기 실패 */ }
      return "";
    })()`;
    // 창 안의 라이브 상태(SIGI_STATE)는 40초가 넘게 걸리기도 한다(실측) — 그만큼 기다리면
    // 연결이 늦어지니 20초만 보고 기존 경로로 넘긴다. 폴백은 정상 동작을 확인했다.
    const t0 = Date.now();
    for (let i = 0; i < 40 && Date.now() - t0 < 20_000; i++) {
      if (win.isDestroyed()) break;
      try {
        const r = await withDeadline(win.webContents.executeJavaScript(pick), 2_000, "방 번호 조회") as string;
        if (r) {
          console.log(`[sign] 방 번호 ${r} (창, ${Math.round((Date.now() - t0) / 1000)}초)`);
          return r;
        }
      } catch { /* 로딩 중 컨텍스트 교체 — 다음 시도 */ }
      await new Promise((res) => setTimeout(res, 500));
    }
    console.warn(`[sign] 방 번호를 못 뽑았습니다 (${Math.round((Date.now() - t0) / 1000)}초) — 기존 경로로 넘어갑니다`);
    // 창을 닫는다. 남겨 두면 깨진 페이지(로드 실패·차단)를 같은 계정에 계속 재사용해서
    // 유휴 정리(5분)까지 매번 실패한다(시뮬레이션 S5b).
    this.closeWindow();
    // "방송 중이 아닙니다"라고 쓰면 tiklive 가 꺼진 방송으로 오인해 기존 경로 대체를 건너뛴다
    throw new Error("서명 창에서 방 번호를 찾지 못했습니다");
  }

  provider = async (params: SignedWsParams): Promise<SignedWsResult> => {
    console.log("[sign] provider 진입", JSON.stringify(params));
    const user = params.uniqueId ?? this.roomUser;
    if (!user) throw new Error("연결할 계정을 알 수 없습니다");

    console.log(`[sign] 히든 창 준비 시작 @${user}`);
    const win = await this.ensureWindow(user);
    console.log("[sign] 히든 창 준비 끝 — 서명 대기");
    this.touchIdle();

    const roomId = params.roomId ?? "";
    if (!roomId) throw new Error("방 번호가 없습니다");

    // 페이지가 스스로 im/fetch 를 보내는 타이밍을 기다리지 않는다 — 우리가 직접 쏘고,
    // TikTok SDK 가 감싼 fetch 가 서명을 붙이게 둔다.
    let signedUrl: string;
    try {
      signedUrl = await this.fetchIm(win, roomId);
    } catch (err) {
      // 실패한 창은 버린다 — 같은 창으로 다시 시도하면 같은 이유로 또 실패한다
      this.closeWindow();
      throw err;
    }

    // 커서는 0 으로 시작한다. 초기 응답(im/fetch)은 브라우저 밖에서는 403 이고 안에서도
    // cross-origin 이라 못 읽지만, 서명된 파라미터로 WebSocket 을 열면 서버가 첫 커서를
    // 직접 내려 준다(실측: 채팅·선물·좋아요 모두 정상 수신).
    const cursor = "0";
    const wsUrl = WS_BASE;

    const now = Date.now();

    // wsParams — 서명된 요청의 파라미터를 그대로 물려준다.
    const wsParams: Record<string, string> = {};
    new URL(signedUrl).searchParams.forEach((v, k) => { wsParams[k] = v; });
    wsParams.room_id = roomId;
    wsParams.cursor = cursor;
    wsParams.compress = "gzip";
    wsParams.update_version_code = "2.0.0";
    wsParams.heartbeat_duration = wsParams.heartbeat_duration || "10000";

    console.log(`[sign] 연결 정보 준비 완료 room=${roomId}`);

    return {
      messages: [],
      cursor,
      fetchInterval: "0",
      now: String(now),
      internalExt: `fetch_time:${now}|start_time:0|ack_ids:,,|flag:0|seq:1|next_cursor:${cursor}|wss_info:0-${now}-0-0`,
      fetchType: 0,
      wsParams,
      heartBeatDuration: wsParams.heartbeat_duration,
      needsAck: false,
      wsUrl,
      isFirst: true,
      historyCommentCursor: "",
      historyNoMore: true,
    };
  };
}

export const signProvider = new SignProvider();
