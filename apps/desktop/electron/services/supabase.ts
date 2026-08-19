import { createClient, SupabaseClient, Session, User } from "@supabase/supabase-js";
import { createServer } from "http";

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

// Opens a one-shot local HTTP server, waits for the OAuth callback code,
// then closes the server and returns the code.
function waitForCallbackCode(): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      try {
        const url = new URL(req.url ?? "/", `http://localhost:${CALLBACK_PORT}`);
        const code = url.searchParams.get("code");
        const error = url.searchParams.get("error");
        const errorDesc = url.searchParams.get("error_description");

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
      reject(new Error(`콜백 서버 시작 실패: ${err.message}`));
    });

    // 5분 타임아웃
    setTimeout(() => {
      server.close();
      reject(new Error("로그인 시간이 초과됐습니다. (5분)"));
    }, 5 * 60 * 1000);
  });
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
  void popup.loadURL(data.url);

  const code = await new Promise<string>((resolve, reject) => {
    // 콜백 서버에서 코드 수신
    waitForCallbackCode()
      .then((c) => { popup.close(); resolve(c); })
      .catch((e) => { popup.close(); reject(e); });

    // 사용자가 팝업을 닫으면 취소
    popup.on("closed", () => reject(new Error("로그인이 취소됐습니다.")));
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
