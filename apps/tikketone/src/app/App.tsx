// Tikketone 앱 루트 — 로그인만 유지, 메인 UI 초기화 상태
import React, { useEffect, useState } from "react";
import { Titlebar } from "../components/Titlebar";
import { Login } from "../pages/Login";

interface AuthUser { id: string; email: string }

type TikketoneWindow = {
  tikketone?: {
    auth?: {
      getUser: () => Promise<AuthUser | null>;
      signOut?: () => Promise<{ ok: boolean }>;
    };
  };
};

export function App(): React.ReactElement {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  useEffect(() => {
    void checkAuth();
  }, []);

  async function checkAuth() {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt?.auth?.getUser) { setAuthChecking(false); return; }
    try {
      const u = await tt.auth.getUser();
      if (u) setUser(u);
    } catch {}
    setAuthChecking(false);
  }

  async function handleSignedIn() {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt?.auth?.getUser) return;
    const u = await tt.auth.getUser();
    if (u) setUser(u);
  }

  async function handleSignOut() {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    await tt?.auth?.signOut?.();
    setUser(null);
  }

  if (authChecking) {
    return (
      <div style={{
        height: "100vh", background: "var(--bg)",
        display: "flex", alignItems: "center", justifyContent: "center",
        color: "var(--text-muted)", fontSize: 13,
      }}>
        로딩 중...
      </div>
    );
  }

  if (!user) {
    return <Login onSignedIn={handleSignedIn} />;
  }

  // 로그인 완료 — 메인 UI는 초기화 상태 (다시 만들 예정)
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "var(--bg)" }}>
      <Titlebar />
      <main style={{
        flex: 1, display: "flex", alignItems: "center", justifyContent: "center",
        flexDirection: "column", gap: 12, padding: 24,
      }}>
        <div style={{ fontSize: 14, color: "var(--text-muted)" }}>
          ✓ 로그인됨: {user.email}
        </div>
        <div style={{ fontSize: 12, color: "var(--text-dim)" }}>
          UI 미구현
        </div>
        <button
          onClick={() => void handleSignOut()}
          style={{
            marginTop: 16, padding: "8px 20px", borderRadius: 8,
            background: "transparent", border: "1px solid var(--border)",
            color: "var(--text-muted)", fontSize: 12, cursor: "pointer",
          }}
        >
          로그아웃
        </button>
      </main>
    </div>
  );
}
