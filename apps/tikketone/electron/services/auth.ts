// Tikketone Google 로그인 — Supabase OAuth (히든 BrowserWindow)
import { BrowserWindow, session } from "electron";

const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

export interface AuthUser {
  id: string;
  email: string;
  accessToken: string;
}

let _currentUser: AuthUser | null = null;

export function getCurrentUser(): AuthUser | null {
  return _currentUser;
}

export function setCurrentUser(user: AuthUser | null): void {
  _currentUser = user;
}

export async function signInWithGoogle(parent: BrowserWindow | null): Promise<{ user?: AuthUser; error?: string }> {
  return new Promise((resolve) => {
    let win: BrowserWindow | null = null;
    let resolved = false;

    const done = (result: { user?: AuthUser; error?: string }) => {
      if (resolved) return;
      resolved = true;
      try { win?.close(); } catch {}
      win = null;
      resolve(result);
    };

    const timeout = setTimeout(() => done({ error: "로그인 시간 초과" }), 5 * 60 * 1000);

    win = new BrowserWindow({
      width: 480,
      height: 640,
      parent: parent ?? undefined,
      modal: true,
      title: "Tikketone 로그인",
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        partition: "persist:tikketone-auth",
      },
    });

    win.webContents.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    );

    // access_token 캡처 — 콜백 URL navigate 감지
    const captureToken = async (url: string) => {
      // hash 또는 query string에서 access_token 추출
      let accessToken: string | null = null;
      try {
        const parsed = new URL(url);
        // hash: #access_token=...
        const hash = new URLSearchParams(parsed.hash.slice(1));
        accessToken = hash.get("access_token");
        // query: ?access_token=...
        if (!accessToken) accessToken = parsed.searchParams.get("access_token");
      } catch {}

      if (!accessToken) return;

      try {
        const res = await fetch(`${SB_URL}/auth/v1/user`, {
          headers: { "apikey": SB_KEY, "Authorization": `Bearer ${accessToken}` },
        });
        if (!res.ok) { done({ error: "사용자 정보 조회 실패" }); return; }
        const data = await res.json() as { id: string; email?: string };
        const user: AuthUser = { id: data.id, email: data.email ?? "", accessToken };
        _currentUser = user;
        clearTimeout(timeout);
        done({ user });
      } catch (err) {
        done({ error: String(err) });
      }
    };

    win.webContents.on("did-navigate", (_e, url) => { void captureToken(url); });
    win.webContents.on("did-navigate-in-page", (_e, url) => { void captureToken(url); });

    // TtsServer 콜백 페이지 처리 — /auth/callback 로드되면 hash 추출
    win.webContents.on("did-finish-load", () => {
      const url = win?.webContents.getURL() ?? "";
      if (url.includes("/auth/callback")) {
        win?.webContents.executeJavaScript(`
          (() => {
            const hash = window.location.hash;
            const search = window.location.search;
            return hash || search;
          })()
        `).then((fragment: string) => {
          if (fragment) {
            void captureToken(`http://127.0.0.1:18183/auth/callback${fragment}`);
          }
        }).catch(() => {});
      }
    });

    // Supabase Google OAuth URL — tikke.kr 콜백 페이지 사용 (이미 등록됨)
    const redirectTo = "https://tikke.kr/auth/callback";
    const authUrl = `${SB_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectTo)}`;
    win.loadURL(authUrl);

    win.on("closed", () => {
      clearTimeout(timeout);
      if (!resolved) done({ error: "로그인 취소됨" });
    });
  });
}

export async function signOut(): Promise<void> {
  _currentUser = null;
  try {
    const ses = session.fromPartition("persist:tikketone-auth");
    await ses.clearStorageData({ storages: ["cookies", "localstorage"] });
  } catch {}
}

// 저장된 세션에서 자동 로그인 시도
export async function tryAutoLogin(): Promise<AuthUser | null> {
  try {
    const ses = session.fromPartition("persist:tikketone-auth");
    const cookies = await ses.cookies.get({ domain: "ihdubmvdpggiecnmhpsu.supabase.co" });
    const accessToken = cookies.find((c) => c.name === "sb-access-token")?.value;
    if (!accessToken) return null;

    const res = await fetch(`${SB_URL}/auth/v1/user`, {
      headers: { "apikey": SB_KEY, "Authorization": `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;

    const data = await res.json() as { id: string; email?: string };
    const user: AuthUser = { id: data.id, email: data.email ?? "", accessToken };
    _currentUser = user;
    return user;
  } catch { return null; }
}
