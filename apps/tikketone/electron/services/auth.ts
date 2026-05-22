// Tikketone Google 로그인 — Tikke와 동일한 방식 (PKCE + 로컬 콜백 서버)
import { BrowserWindow, session, app } from "electron";
import { createServer } from "http";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { join } from "path";
import { readFileSync, writeFileSync, unlinkSync, existsSync } from "fs";

const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";
const CALLBACK_PORT = 18185;
const LOCAL_CALLBACK_URL = `http://localhost:${CALLBACK_PORT}/auth/callback`;

export interface AuthUser {
  id: string;
  email: string;
  accessToken: string;
}

let _currentUser: AuthUser | null = null;
let _supabase: SupabaseClient | null = null;

function sessionFilePath(): string {
  return join(app.getPath("userData"), "tikketone-session.json");
}

interface PersistedSession {
  accessToken: string;
  refreshToken: string;
  userId: string;
  email: string;
}

function saveSession(user: AuthUser, refreshToken: string): void {
  try {
    const data: PersistedSession = { accessToken: user.accessToken, refreshToken, userId: user.id, email: user.email };
    writeFileSync(sessionFilePath(), JSON.stringify(data), "utf-8");
  } catch {}
}

function loadSession(): PersistedSession | null {
  try {
    const p = sessionFilePath();
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, "utf-8")) as PersistedSession;
  } catch { return null; }
}

function deleteSession(): void {
  try { unlinkSync(sessionFilePath()); } catch {}
}

function getSupabase(): SupabaseClient {
  if (!_supabase) {
    _supabase = createClient(SB_URL, SB_KEY, {
      auth: { flowType: "pkce", autoRefreshToken: true, persistSession: false, detectSessionInUrl: false },
    });
    // TOKEN_REFRESHED 시 새 토큰 저장 (refresh token rotation 대응)
    _supabase.auth.onAuthStateChange((event, session) => {
      if (event === "TOKEN_REFRESHED" && session) {
        const user: AuthUser = {
          id: session.user.id,
          email: session.user.email ?? "",
          accessToken: session.access_token,
        };
        _currentUser = user;
        saveSession(user, session.refresh_token);
      }
      if (event === "SIGNED_OUT") {
        _currentUser = null;
        deleteSession();
      }
    });
  }
  return _supabase;
}

const SUCCESS_HTML = `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>로그인 완료</title>
<style>*{margin:0;padding:0;box-sizing:border-box}body{background:#0a0a14;color:#f1f0f8;font-family:-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;flex-direction:column;gap:16px;text-align:center}</style>
</head><body>
<div style="font-size:48px">✓</div>
<h1 style="font-size:22px;font-weight:700;color:#a855f7">Tikketone 로그인 완료</h1>
<p style="font-size:14px;color:rgba(241,240,248,0.5)">이 창을 닫아도 됩니다.</p>
<script>setTimeout(()=>window.close(),1500);</script>
</body></html>`;

const ERROR_HTML = (msg: string) => `<!DOCTYPE html><html><head><meta charset="UTF-8"></head>
<body style="background:#0a0a14;color:#f87171;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;flex-direction:column;gap:12px">
<h1>로그인 오류</h1><p style="color:rgba(241,240,248,0.5)">${msg}</p>
</body></html>`;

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
        res.end(SUCCESS_HTML, () => {
          server.close();
          resolve(code);
        });
      } catch (err) {
        res.writeHead(500);
        res.end("Internal error");
        server.close();
        reject(err);
      }
    });

    server.on("error", (err: NodeJS.ErrnoException) => {
      reject(new Error(`콜백 서버 오류: ${err.message}`));
    });

    server.listen(CALLBACK_PORT, "127.0.0.1");

    setTimeout(() => {
      server.close();
      reject(new Error("로그인 시간 초과 (5분)"));
    }, 5 * 60 * 1000);
  });
}

export function getCurrentUser(): AuthUser | null {
  return _currentUser;
}

export function setCurrentUser(user: AuthUser | null): void {
  _currentUser = user;
}

export async function signInWithGoogle(): Promise<{ user?: AuthUser; error?: string }> {
  try {
    const supabase = getSupabase();

    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: LOCAL_CALLBACK_URL, skipBrowserRedirect: true },
    });
    if (error) return { error: error.message };
    if (!data.url) return { error: "OAuth URL을 받지 못했습니다." };

    // 팝업 창으로 Google 로그인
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
      },
    });
    popup.setMenuBarVisibility(false);
    void popup.loadURL(data.url);

    const code = await new Promise<string>((resolve, reject) => {
      let done = false;
      waitForCallbackCode()
        .then((c) => {
          if (done) return;
          done = true;
          // SUCCESS_HTML 렌더 후 창 닫기
          setTimeout(() => { try { popup.close(); } catch {} }, 1200);
          resolve(c);
        })
        .catch((e) => {
          if (done) return;
          done = true;
          try { popup.close(); } catch {}
          reject(e);
        });

      popup.on("closed", () => {
        if (!done) { done = true; reject(new Error("로그인이 취소됐습니다.")); }
      });
    });

    const { data: sessionData, error: sessionError } = await supabase.auth.exchangeCodeForSession(code);
    if (sessionError) return { error: sessionError.message };
    if (!sessionData.session) return { error: "세션을 받지 못했습니다." };

    const user: AuthUser = {
      id: sessionData.session.user.id,
      email: sessionData.session.user.email ?? "",
      accessToken: sessionData.session.access_token,
    };
    _currentUser = user;
    saveSession(user, sessionData.session.refresh_token);
    return { user };

  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function signOut(): Promise<void> {
  _currentUser = null;
  _supabase = null;
  deleteSession();
  try {
    const ses = session.fromPartition("persist:tikketone-auth");
    await ses.clearStorageData({ storages: ["cookies", "localstorage"] });
  } catch {}
}

export async function tryAutoLogin(): Promise<AuthUser | null> {
  const saved = loadSession();
  if (!saved) return null;

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase.auth.setSession({
      access_token: saved.accessToken,
      refresh_token: saved.refreshToken,
    });
    if (error || !data.session) {
      deleteSession();
      return null;
    }
    const user: AuthUser = {
      id: data.session.user.id,
      email: data.session.user.email ?? saved.email,
      accessToken: data.session.access_token,
    };
    _currentUser = user;
    // 갱신된 토큰 재저장
    saveSession(user, data.session.refresh_token);
    return user;
  } catch {
    deleteSession();
    return null;
  }
}
