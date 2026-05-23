// Tikketone 앱 루트 — 로그인 → Studio
import React, { useEffect, useState } from "react";
import { Login } from "../pages/Login";
import { Studio } from "../pages/Studio";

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

  useEffect(() => { void checkAuth(); }, []);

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

  if (!user) return <Login onSignedIn={handleSignedIn} />;

  return <Studio email={user.email} onSignOut={() => void handleSignOut()} />;
}
