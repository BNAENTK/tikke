// Tikketone 앱 루트
import React, { useEffect, useState } from "react";
import { Titlebar } from "../components/Titlebar";
import { Sidebar } from "../components/Sidebar";
import { StudioPage } from "../pages/StudioPage";
import { LibraryPage } from "../pages/LibraryPage";
import { SynthesizePage } from "../pages/SynthesizePage";
import { SettingsPage } from "../pages/SettingsPage";
import { appState, type Page } from "../stores/appStore";

type TikketoneWindow = {
  tikketone?: {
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

  useEffect(() => {
    const unsub = appState.subscribe(() => setPage(appState.getPage()));
    loadInitial();
    return unsub;
  }, []);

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
