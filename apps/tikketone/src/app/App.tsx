// Tikketone 앱 루트 — Tikke 디자인 + 로그인 게이트
import React, { useEffect, useState } from "react";
import { Titlebar } from "../components/Titlebar";
import { Sidebar } from "../components/Sidebar";
import { Login } from "../pages/Login";
import { StudioPage } from "../pages/StudioPage";
import { LibraryPage } from "../pages/LibraryPage";
import { SynthesizePage } from "../pages/SynthesizePage";
import { SettingsPage } from "../pages/SettingsPage";
import { appState, type Page } from "../stores/appStore";

interface AuthUser { id: string; email: string }

type TikketoneWindow = {
  tikketone?: {
    auth?: {
      getUser: () => Promise<AuthUser | null>;
      signOut?: () => Promise<{ ok: boolean }>;
    };
    engine: {
      status: () => Promise<{ status: string; engine: string | null; voice: unknown }>;
    };
    voice: {
      list: () => Promise<unknown[]>;
    };
  };
};

export function App(): React.ReactElement {
  const [page, setPage] = useState<Page>(appState.getPage());
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  useEffect(() => {
    const unsub = appState.subscribe(() => setPage(appState.getPage()));
    void checkAuth();
    return unsub;
  }, []);

  async function checkAuth() {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt?.auth?.getUser) {
      setAuthChecking(false);
      return;
    }
    try {
      const u = await tt.auth.getUser();
      if (u) {
        setUser(u);
        await loadInitial();
      }
    } catch {}
    setAuthChecking(false);
  }

  async function loadInitial() {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;
    try {
      const [status, voices] = await Promise.all([
        tt.engine.status(),
        tt.voice.list(),
      ]);
      appState.setEngineStatus(status as Parameters<typeof appState.setEngineStatus>[0]);
      appState.setVoices(voices as Parameters<typeof appState.setVoices>[0]);
    } catch {}
  }

  async function handleSignedIn() {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt?.auth?.getUser) return;
    const u = await tt.auth.getUser();
    if (u) {
      setUser(u);
      await loadInitial();
    }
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

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "var(--bg)" }}>
      <Titlebar />
      <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
        <Sidebar currentPage={page} onNavigate={(p) => appState.setPage(p)} />
        <main style={{ flex: 1, overflow: "hidden", display: "flex", flexDirection: "column" }}>
          {page === "studio" && <StudioPage />}
          {page === "library" && <LibraryPage />}
          {page === "synthesize" && <SynthesizePage />}
          {page === "settings" && <SettingsPage />}
        </main>
      </div>
    </div>
  );
}
