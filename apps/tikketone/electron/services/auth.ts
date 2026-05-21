// Tikketone Google 로그인 — 시스템 브라우저 + 로컬 HTTP 콜백 서버
import { shell, session } from "electron";
import { createServer } from "http";

const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";
const CALLBACK_PORT = 18185;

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

export async function signInWithGoogle(): Promise<{ user?: AuthUser; error?: string }> {
  return new Promise((resolve) => {
    let resolved = false;
    let server: ReturnType<typeof createServer> | null = null;

    const done = (result: { user?: AuthUser; error?: string }) => {
      if (resolved) return;
      resolved = true;
      try { server?.close(); } catch {}
      resolve(result);
    };

    const timeout = setTimeout(() => done({ error: "로그인 시간 초과 (5분)" }), 5 * 60 * 1000);

    const redirectTo = `http://127.0.0.1:${CALLBACK_PORT}/callback`;
    const authUrl = `${SB_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectTo)}`;

    // 로컬 HTTP 콜백 서버 — 시스템 브라우저에서 토큰 수신
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${CALLBACK_PORT}`);

      if (url.pathname !== "/callback") {
        res.writeHead(404); res.end(); return;
      }

      // Supabase는 fragment(#)로 토큰 전달 → JS가 query로 재전송
      let accessToken = url.searchParams.get("access_token");

      if (!accessToken) {
        // fragment를 JS로 query로 변환해서 재요청하게 하는 HTML 반환
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(`<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>
<script>
  const hash = window.location.hash.slice(1);
  if (hash && hash.includes('access_token')) {
    window.location.replace('/callback?' + hash);
  } else {
    document.body.textContent = '토큰 없음';
  }
</script>
<p style="font-family:sans-serif;padding:24px;color:#888">처리 중...</p>
</body></html>`);
        return;
      }

      try {
        const userRes = await fetch(`${SB_URL}/auth/v1/user`, {
          headers: { "apikey": SB_KEY, "Authorization": `Bearer ${accessToken}` },
        });
        if (!userRes.ok) { done({ error: "사용자 정보 조회 실패" }); return; }
        const data = await userRes.json() as { id: string; email?: string };
        const user: AuthUser = { id: data.id, email: data.email ?? "", accessToken };
        _currentUser = user;

        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(`<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body style="background:#0a0a14;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
<div style="text-align:center;color:#f1f0f8">
  <div style="font-size:48px;margin-bottom:16px">✓</div>
  <div style="font-size:20px;font-weight:700;color:#34d399">로그인 성공</div>
  <div style="font-size:13px;color:rgba(241,240,248,0.5);margin-top:8px">이 탭을 닫으세요</div>
</div>
</body></html>`);

        clearTimeout(timeout);
        done({ user });
      } catch (err) {
        done({ error: String(err) });
      }
    });

    server.listen(CALLBACK_PORT, "127.0.0.1", () => {
      // 시스템 기본 브라우저로 OAuth URL 열기
      void shell.openExternal(authUrl);
    });

    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        done({ error: `포트 ${CALLBACK_PORT} 사용 중. 잠시 후 다시 시도하세요.` });
      } else {
        done({ error: String(err) });
      }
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
