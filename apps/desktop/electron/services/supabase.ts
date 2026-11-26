import { createClient, SupabaseClient, Session, User } from "@supabase/supabase-js";
import { createServer } from "http";
import { execFile } from "child_process";
import type { BrowserWindow as BrowserWindowT } from "electron";

/**
 * 포트를 LISTEN 중인 프로그램 이름(Windows 전용). 사용자 PC 에서 EADDRINUSE 가 나면 우리는 볼 수 없어
 * 오류 문구에 범인 이름을 실어 보낸다. 못 찾으면 null — 진단용이라 실패해도 로그인 흐름엔 영향 없음.
 */
function findPortHolder(port: number): Promise<string | null> {
  if (process.platform !== "win32") return Promise.resolve(null);
  const run = (cmd: string, args: string[]): Promise<string> => new Promise((res) => {
    execFile(cmd, args, { windowsHide: true, timeout: 3000 }, (_e, out) => res(String(out ?? "")));
  });
  return (async () => {
    const net = await run("netstat", ["-ano", "-p", "TCP"]);
    const line = net.split(/\r?\n/).find((l) => l.includes(`:${port} `) && /LISTENING/i.test(l));
    const pid = line?.trim().split(/\s+/).pop();
    if (!pid || !/^\d+$/.test(pid) || pid === "0") return null;
    if (pid === String(process.pid)) return "Tikke(이전 로그인 창)";
    const task = await run("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]);
    const name = task.match(/^"([^"]+)"/m)?.[1];
    return name ? `${name} (PID ${pid})` : `PID ${pid}`;
  })().catch(() => null);
}

const supabaseUrl = process.env.VITE_SUPABASE_URL ?? "";
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY ?? "";

export function isSupabaseConfigured(): boolean {
  return Boolean(supabaseUrl && supabaseAnonKey);
}

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (!client) {
    if (!isSupabaseConfigured()) {
      throw new Error("Supabase 환경변수가 설정되지 않았습니다. .env 파일을 확인하세요.");
    }
    client = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        flowType: "pkce",
        autoRefreshToken: true,
        persistSession: false, // session-store.ts에서 수동 관리
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}

// TOKEN_REFRESHED 이벤트 시 새 토큰을 자동 저장 — 순환 임포트 방지를 위해 콜백 방식
export function setupSessionPersistence(
  onRefresh: (session: Session) => void,
  onSignOut: () => void,
): void {
  if (!isSupabaseConfigured()) return;
  getSupabaseClient().auth.onAuthStateChange((event, session) => {
    if (event === "TOKEN_REFRESHED" && session) onRefresh(session);
    if (event === "SIGNED_OUT") onSignOut();
  });
}

const CALLBACK_PORT = 18186; // 18183은 Tikketone TTS 브릿지 서버 포트로 사용 중
export const LOCAL_CALLBACK_URL = `http://localhost:${CALLBACK_PORT}/auth/callback`;

const SUCCESS_HTML = `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <title>Tikke 로그인 완료</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      background: #050508; color: #f0f0f5;
      font-family: -apple-system, sans-serif;
      display: flex; align-items: center; justify-content: center;
      height: 100vh; flex-direction: column; gap: 16px;
      text-align: center;
    }
    .icon { font-size: 48px; }
    h1 { font-size: 22px; font-weight: 700; color: #00F2EA; }
    p  { font-size: 14px; color: #6b7280; }
  </style>
</head>
<body>
  <div class="icon">✓</div>
  <h1>Tikke에 로그인되었습니다</h1>
  <p>이 창을 닫아도 됩니다.</p>
  <script>setTimeout(() => window.close(), 1500);</script>
</body>
</html>`;

const ERROR_HTML = (msg: string) => `<!DOCTYPE html>
<html lang="ko">
<head><meta charset="UTF-8"><title>Tikke 로그인 오류</title>
<style>body{background:#050508;color:#f0f0f5;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;flex-direction:column;gap:12px}</style>
</head>
<body>
  <h1 style="color:#FF0050">로그인 오류</h1>
  <p style="color:#6b7280">${msg}</p>
  <p style="color:#6b7280">이 창을 닫고 앱에서 다시 시도하세요.</p>
</body></html>`;

// 지금 열려 있는 콜백 서버를 내리는 함수. 새 로그인 시도는 이걸 먼저 불러 앞 시도를 정리한다.
let cancelPendingCallback: (() => Promise<void>) | null = null;

/**
 * 일회용 로컬 서버를 띄워 OAuth 콜백의 code 를 받는다. 받으면 곧바로 닫는다.
 * cancel 은 팝업을 X 로 닫았을 때 호출부가 부른다 — 안 닫으면 5분 타이머까지 포트를 쥐고 있어
 * 바로 다시 로그인하면 EADDRINUSE("콜백 서버 시작 실패")가 난다(2026-11-27 실제 신고, 유케는 먼저 고침).
 */
function waitForCallbackCode(): { promise: Promise<string>; cancel: () => Promise<void> } {
  let cancel: () => Promise<void> = async () => {};
  const promise = new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      try {
        const url = new URL(req.url ?? "/", `http://localhost:${CALLBACK_PORT}`);
        const code = url.searchParams.get("code");
        const error = url.searchParams.get("error");
        const errorDesc = url.searchParams.get("error_description");

        // 콜백 경로가 아닌 요청(favicon, 다른 사이트가 이 주소를 두드리는 것)은 무시하고 계속 기다린다.
        if (url.pathname !== "/auth/callback") { res.writeHead(404); res.end("no"); return; }

        if (error) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(ERROR_HTML(errorDesc ?? error));
          server.close();
          reject(new Error(errorDesc ?? error));
          return;
        }

        if (!code) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(ERROR_HTML("인증 코드를 받지 못했습니다."));
          server.close();
          reject(new Error("인증 코드 없음"));
          return;
        }

        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(SUCCESS_HTML);
        server.close();
        resolve(code);
      } catch (err) {
        res.writeHead(500);
        res.end("Internal error");
        server.close();
        reject(err);
      }
    });

    server.listen(CALLBACK_PORT, "127.0.0.1", () => {
      console.log(`[auth] Callback server listening on port ${CALLBACK_PORT}`);
    });

    server.on("error", (err) => {
      clearTimeout(timer);
      if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") {
        reject(new Error(`콜백 서버 시작 실패: ${err.message}`));
        return;
      }
      void findPortHolder(CALLBACK_PORT).then((who) => {
        reject(new Error(`로그인 포트(${CALLBACK_PORT})를 ${who ? `「${who}」가` : "다른 프로그램이"} 쓰고 있습니다. 그 프로그램을 끄거나 Tikke 를 다시 켠 뒤 시도하세요.`));
      });
    });
    server.on("close", () => clearTimeout(timer));

    // 5분 타임아웃
    const timer = setTimeout(() => {
      server.close();
      reject(new Error("로그인 시간이 초과됐습니다. (5분)"));
    }, 5 * 60 * 1000);
    cancel = () => new Promise<void>((done) => {
      reject(new Error("로그인이 취소됐습니다."));
      if (!server.listening) { done(); return; }
      server.close(() => done());
    });
  });
  return { promise, cancel };
}

const escHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const BROWSER_FALLBACK_HTML = (why: string): string => `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><title>Google 로그인</title></head>
<body style="font-family:sans-serif;background:#0a0a0f;color:#e5e7eb;padding:36px 28px;line-height:1.6">
  <h2 style="color:#00F2EA;margin:0 0 14px">브라우저에서 로그인하세요</h2>
  <p>이 창에서 로그인 화면을 불러오지 못해, <b>기본 브라우저(크롬·엣지 등)</b>에 Google 로그인 화면을 열었습니다.</p>
  <p>브라우저에서 로그인을 마치면 Tikke 가 <b>자동으로</b> 로그인됩니다.</p>
  <p style="color:#9ca3af;font-size:13px">브라우저 창이 안 보이면 작업 표시줄을 확인하세요.<br>이 창을 닫으면 로그인이 취소됩니다.</p>
  <p style="color:#6b7280;font-size:12px;margin-top:28px">사유: ${escHtml(why)}</p>
</body></html>`;

/**
 * 로그인 팝업이 흰 화면으로 멈추는 경우를 잡아 기본 브라우저로 넘긴다(2026-11-27 사용자 신고).
 * Electron 창은 로드에 실패해도 오류 화면 없이 **흰색만** 보여 준다 — 회사·PC방 방화벽, 백신의
 * 웹 보호, 프록시, 인증서 문제 등 원인은 사용자 PC 마다 다르고 우리는 볼 수 없다.
 * 콜백은 localhost 서버로 받으니 외부 브라우저에서 로그인해도 같은 흐름으로 끝난다.
 * 흰 창을 닫고 다시 누르는 것이 앞의 EADDRINUSE 신고로 이어졌다.
 */
function watchPopupForBlank(popup: BrowserWindowT, authUrl: string): void {
  let moved = false;
  let stall: ReturnType<typeof setTimeout> | undefined;
  const isOwnPage = (u: string): boolean =>
    u.startsWith("data:") || u.startsWith(`http://localhost:${CALLBACK_PORT}`) || u.startsWith(`http://127.0.0.1:${CALLBACK_PORT}`);
  const toBrowser = (why: string): void => {
    if (moved || popup.isDestroyed()) return;
    moved = true;
    clearTimeout(stall);
    console.warn(`[auth] 로그인 창 대신 기본 브라우저로 진행: ${why}`);
    void import("electron").then(({ shell }) => shell.openExternal(authUrl)).catch(() => {});
    popup.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(BROWSER_FALLBACK_HTML(why))).catch(() => {});
  };
  const wc = popup.webContents;
  // ① 아예 못 불러옴(접속 차단·DNS·인증서). -3 은 리다이렉트 중 취소라 정상.
  wc.on("did-fail-load", (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || isOwnPage(url)) return;
    toBrowser(`${desc} (${code})`);
  });
  // ② 끝없이 로딩만 함
  stall = setTimeout(() => toBrowser("응답 없음(20초)"), 20_000);
  // ③ 로드는 끝났는데 아무것도 안 그려짐(보안 프로그램이 스크립트를 막는 등)
  wc.on("did-finish-load", () => {
    clearTimeout(stall);
    const url = wc.getURL();
    if (moved || isOwnPage(url)) return;
    setTimeout(() => {
      if (moved || popup.isDestroyed() || wc.getURL() !== url) return;
      wc.executeJavaScript("((document.body && document.body.innerText) || '').trim().length")
        .then((n: unknown) => { if (!n) toBrowser("빈 페이지"); })
        .catch(() => {});
    }, 4000);
  });
  popup.on("closed", () => clearTimeout(stall));
}

export async function signInWithGoogle(): Promise<Session> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: LOCAL_CALLBACK_URL,
      skipBrowserRedirect: true,
      // prompt 가 없으면 구글이 기존 세션으로 조용히 로그인해 버려서, 로그아웃 후
      // 다른 계정으로 바꾸려 해도 원래 계정으로 되돌아간다. 항상 계정 선택을 띄운다.
      queryParams: { prompt: "select_account" },
    },
  });
  if (error) throw error;
  if (!data.url) throw new Error("OAuth URL을 받지 못했습니다.");

  // 앱 내 팝업 창으로 OAuth 진행
  const { BrowserWindow } = await import("electron");
  // 전용 파티션 — 기본 세션을 쓰면 구글 쿠키가 앱에 남아 계정 전환이 막힌다.
  // 로그인 창을 띄울 때마다 이 파티션을 비워 항상 계정 선택부터 시작하게 한다.
  const { session: electronSession } = await import("electron");
  const authPartition = "persist:google-auth";
  try {
    await electronSession.fromPartition(authPartition).clearStorageData({ storages: ["cookies"] });
  } catch { /* 비우지 못해도 prompt=select_account 로 계정 선택은 뜬다 */ }

  const popup = new BrowserWindow({
    width: 480,
    height: 640,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: "Google 로그인",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      partition: authPartition,
    },
  });

  popup.setMenuBarVisibility(false);
  watchPopupForBlank(popup, data.url);
  popup.loadURL(data.url).catch(() => { /* 실패는 did-fail-load 에서 처리 */ });

  // 앞 로그인 시도(로그인 버튼 두 번 누름 등)가 아직 포트를 쥐고 있으면 먼저 내린다.
  // 포트가 실제로 풀릴 때까지 기다린 뒤 새 서버를 연다(닫자마자 listen 하면 또 EADDRINUSE).
  if (cancelPendingCallback) await cancelPendingCallback();
  const callback = waitForCallbackCode();
  cancelPendingCallback = callback.cancel;
  // X 로 닫으면 서버도 같이 내린다. 성공·실패 뒤의 popup.close() 도 여기로 오지만 그땐 이미 닫힌 서버라 무해하다.
  popup.on("closed", () => { void callback.cancel(); });
  const code = await callback.promise.finally(() => {
    if (cancelPendingCallback === callback.cancel) cancelPendingCallback = null;
    if (!popup.isDestroyed()) popup.close();
  });

  const { data: sessionData, error: sessionError } = await supabase.auth.exchangeCodeForSession(code);
  if (sessionError) throw sessionError;
  if (!sessionData.session) throw new Error("세션을 받지 못했습니다.");
  return sessionData.session;
}

export async function exchangeCodeForSession(url: string): Promise<Session> {
  const supabase = getSupabaseClient();
  const parsed = new URL(url);

  // PKCE flow: code in query param
  const code = parsed.searchParams.get("code");
  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) throw error;
    if (!data.session) throw new Error("세션을 받지 못했습니다.");
    return data.session;
  }

  // implicit flow fallback: tokens in fragment
  const fragment = new URLSearchParams(parsed.hash.slice(1));
  const accessToken = fragment.get("access_token");
  const refreshToken = fragment.get("refresh_token");
  if (accessToken && refreshToken) {
    const { data, error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    if (error) throw error;
    if (!data.session) throw new Error("세션을 받지 못했습니다.");
    return data.session;
  }

  throw new Error("콜백 URL에서 인증 정보를 찾을 수 없습니다.");
}

export async function restoreSession(accessToken: string, refreshToken: string): Promise<Session | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
  if (error) {
    console.warn("[supabase] Failed to restore session:", error.message);
    return null;
  }
  return data.session;
}

export async function signOut(): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const supabase = getSupabaseClient();
  // 서버 로그아웃이 실패해도 로컬 정리는 반드시 한다 — 여기서 throw 하면 쿠키·세션이 남아
  // 다음 로그인이 같은 계정으로 자동 진행되고, 다른 계정이 이전 상태를 물려받는다.
  try {
    await supabase.auth.signOut();
  } catch (e) {
    console.warn("[auth] 원격 로그아웃 실패(로컬 정리는 계속):", String(e).slice(0, 120));
  }
  // 구글 쿠키가 남으면 다음 로그인이 같은 계정으로 자동 진행된다 — 로그아웃 시 함께 비운다.
  try {
    const { session: electronSession } = await import("electron");
    await electronSession.fromPartition("persist:google-auth").clearStorageData({ storages: ["cookies"] });
    // TikTok 로그인/연결 이력도 계정에 딸린 상태다. 남겨 두면 새로 로그인한 다른 계정이
    // 이전 사용자의 "연결 완료" 를 물려받아 초기 설정 게이트를 그냥 통과한다.
    for (const part of ["persist:tiktok-auth", "persist:tiktok-tts", "persist:tiktok-rank", "persist:tiktok-userinfo"]) {
      await electronSession.fromPartition(part).clearStorageData({ storages: ["cookies"] });
    }
  } catch { /* 실패해도 로그인 창이 계정 선택을 띄운다 */ }
  try {
    const { setSetting } = await import("./settings");
    setSetting("tiktokConnectedOnce", false);
    setSetting("tiktokSessionId", "");
  } catch { /* 설정 초기화 실패는 로그아웃 자체를 막지 않는다 */ }
}

export async function getProfile(userId: string): Promise<TikkeProfile | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, display_name, avatar_url, plan, created_at")
    .eq("id", userId)
    .single();
  if (error) {
    console.warn("[supabase] getProfile error:", error.message);
    return null;
  }
  return data as TikkeProfile;
}

export interface TikkeProfile {
  id: string;
  email?: string;
  display_name?: string;
  avatar_url?: string;
  plan?: string;
  created_at?: string;
}

export type { Session, User };
