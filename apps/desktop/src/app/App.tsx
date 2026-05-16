import React, { useState, useEffect } from "react";
import { StatusBar } from "../components/StatusBar";
import { Sidebar, SidebarPage } from "../components/Sidebar";
import { EventFeed } from "../components/EventFeed";
import { Dashboard } from "../pages/Dashboard";
import { EventLog } from "../pages/EventLog";
import { SoundLibrary } from "../pages/SoundLibrary";
import { TTSSettings } from "../pages/TTSSettings";
import { OverlaySettings } from "../pages/OverlaySettings";
import { CommandSettings } from "../pages/CommandSettings";
import { BuildInfo } from "../pages/BuildInfo";
import { Connection } from "../pages/Connection";
import { ChatViewer } from "../pages/ChatViewer";
import { GiftViewer } from "../pages/GiftViewer";
import { GiftBrowser } from "../pages/GiftBrowser";
import { AppSettings } from "../pages/AppSettings";
import { TranslationOverlay } from "../pages/TranslationOverlay";
import { DbMeter } from "../pages/DbMeter";
import { TimerSettings } from "../pages/TimerSettings";
import { useDbMeter } from "../hooks/useDbMeter";
import { Integrations } from "../pages/Integrations";
import { LeagueCutoffs } from "../pages/LeagueCutoffs";
import { EventOverlay } from "../pages/EventOverlay";
import { CloudRelaySettings } from "../pages/CloudRelaySettings";
import { Login } from "../pages/Login";
import { useEventStore } from "../stores/eventStore";
import { useAuthStore } from "../stores/authStore";
import { useLiveStore } from "../stores/liveStore";
import { useSoundPlayer } from "../hooks/useSoundPlayer";
import { useTTSEngine } from "../hooks/useTTSEngine";
import { useGiftImageStore } from "../stores/giftImageStore";
import type { TikkeEvent } from "@tikke/shared";
import type { Session, TikkeProfile } from "../../electron/services/supabase";
import type { TikLiveStatus } from "../stores/liveStore";
import type { UpdaterState } from "../../electron/services/updater";

function UpdateModal({ state, onDownload, onInstall, onDismiss }: {
  state: UpdaterState;
  onDownload: () => void;
  onInstall: () => void;
  onDismiss: () => void;
}): React.ReactElement {
  return (
    <div style={{
      position: "fixed", inset: 0, zIndex: 9999,
      background: "rgba(0,0,0,0.65)",
      display: "flex", alignItems: "center", justifyContent: "center",
    }}>
      <div style={{
        width: 360,
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 14,
        padding: "28px 28px 24px",
        display: "flex", flexDirection: "column", gap: 16,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{
            width: 40, height: 40, borderRadius: 10, flexShrink: 0,
            background: "linear-gradient(135deg, var(--primary) 0%, #0080ff 100%)",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 20, fontWeight: 900, color: "#000",
          }}>T</div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 15 }}>
              {state.status === "checking" ? "업데이트 확인 중..." : "새 업데이트 가능"}
            </div>
            {state.version && state.status !== "checking" && (
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                v{state.version}
              </div>
            )}
          </div>
        </div>

        {state.status === "checking" && (
          <div style={{ fontSize: 13, color: "var(--text-muted)", textAlign: "center" }}>
            서버에서 최신 버전을 확인하고 있습니다.
          </div>
        )}

        {state.status === "downloading" && (
          <div>
            <div style={{ height: 6, background: "var(--border)", borderRadius: 3, overflow: "hidden" }}>
              <div style={{
                height: "100%", borderRadius: 3,
                width: `${state.percent ?? 0}%`,
                background: "var(--primary)",
                transition: "width 0.3s",
              }} />
            </div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>
              다운로드 중... {state.percent ?? 0}%
            </div>
          </div>
        )}

        {state.status === "error" && (
          <div style={{ fontSize: 12, color: "var(--secondary)", padding: "8px 12px", background: "rgba(255,0,80,0.08)", borderRadius: 6 }}>
            오류: {state.error}
          </div>
        )}

        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          {(state.status === "available" || state.status === "error") && (
            <button onClick={onDismiss} style={{
              padding: "8px 18px", borderRadius: 7,
              background: "transparent", border: "1px solid var(--border)",
              color: "var(--text-muted)", cursor: "pointer", fontSize: 13, fontWeight: 600,
            }}>나중에</button>
          )}
          {state.status === "available" && (
            <button onClick={onDownload} style={{
              padding: "8px 20px", borderRadius: 7, border: "none",
              background: "var(--primary)", color: "#000",
              cursor: "pointer", fontSize: 13, fontWeight: 700,
            }}>다운로드</button>
          )}
          {state.status === "downloaded" && (
            <button onClick={onInstall} style={{
              padding: "8px 20px", borderRadius: 7, border: "none",
              background: "#4ade80", color: "#000",
              cursor: "pointer", fontSize: 13, fontWeight: 700,
            }}>재시작 후 설치</button>
          )}
        </div>
      </div>
    </div>
  );
}

type TikkeWindow = {
  tikke?: {
    events?: { onEvent: (cb: (e: TikkeEvent) => void) => () => void };
    updater?: {
      onStatus: (cb: (s: UpdaterState) => void) => () => void;
      downloadUpdate: () => Promise<void>;
      installUpdate: () => Promise<void>;
    };
    auth?: {
      getSession: () => Promise<Session | null>;
      getProfile: (userId: string) => Promise<TikkeProfile | null>;
      signOut: () => Promise<void>;
      onSession: (cb: (s: Session | null) => void) => () => void;
    };
    live?: {
      getStatus: () => Promise<{ status: TikLiveStatus; username: string | null }>;
      onStatus: (cb: (payload: { status: TikLiveStatus; error?: string }) => void) => () => void;
    };
    settings?: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    overlay?: {
      send: (msg: unknown) => Promise<unknown>;
      getUrls: () => Promise<Record<string, string>>;
    };
  };
};

function Placeholder({ title }: { title: string }): React.ReactElement {
  return (
    <div style={{ padding: 24, flex: 1 }}>
      <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>{title}</h1>
      <p style={{ color: "var(--text-muted)", fontSize: 13 }}>
        이 페이지는 다음 Phase에서 구현됩니다.
      </p>
    </div>
  );
}

export function App(): React.ReactElement {
  const [page, setPage] = useState<SidebarPage>("dashboard");
  const [hasUpdate, setHasUpdate] = useState(false);
  const [updaterState, setUpdaterState] = useState<UpdaterState | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  useSoundPlayer();
  useTTSEngine();
  useDbMeter();

  // 앱 마운트 시 클라우드 릴레이 자동 초기화 (renderer IPC 컨텍스트에서 browserFetch 작동)
  useEffect(() => {
    const tikke = (window as unknown as { tikke?: { relay?: { init: () => Promise<unknown> } } }).tikke;
    if (tikke?.relay?.init) {
      void tikke.relay.init().then((s) => {
        const status = s as { roomId?: string } | null;
        if (status?.roomId) console.log("[relay] 자동 초기화 완료:", status.roomId);
      }).catch(() => {});
    }
  }, []);

  const mergeGiftImages = useGiftImageStore((s) => s.merge);
  useEffect(() => {
    const tikke = (window as unknown as { tikke?: { live?: { onGiftImages?: (cb: (map: Record<number, string>) => void) => () => void } } }).tikke;
    return tikke?.live?.onGiftImages?.(mergeGiftImages);
  }, [mergeGiftImages]);

  const addEvent = useEventStore((s) => s.addEvent);
  const { session, profile, loading, setSession, setProfile, setLoading, setError, reset } = useAuthStore();
  const { setStatus: setLiveStatus, setUsername: setLiveUsername } = useLiveStore();

  // Initialize auth and subscribe to session changes
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.auth) {
      setLoading(false);
      return;
    }

    tikke.auth.getSession().then(async (s) => {
      if (s) {
        setSession(s);
        const p = await tikke.auth!.getProfile(s.user.id);
        setProfile(p);
      }
      setLoading(false);
    }).catch(() => setLoading(false));

    const unsub = tikke.auth.onSession(async (s) => {
      if (s) {
        setSession(s);
        const p = await tikke.auth!.getProfile(s.user.id);
        setProfile(p);
      } else {
        reset();
      }
    });

    return unsub;
  }, [setSession, setProfile, setLoading, setError, reset]);

  // Initialize live status and subscribe to changes
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.live) return;

    tikke.live.getStatus().then(({ status, username }) => {
      setLiveStatus(status);
      setLiveUsername(username);
    }).catch(() => {});

    const unsub = tikke.live.onStatus(({ status, error }) => {
      setLiveStatus(status, error);
      if (status !== "connected") setLiveUsername(null);
    });

    return unsub;
  }, [setLiveStatus, setLiveUsername]);

  // 업데이트 상태 구독
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.updater) return;
    return tikke.updater.onStatus((s) => {
      setHasUpdate(s.status === "available" || s.status === "downloading" || s.status === "downloaded");
      if (s.status === "checking" || s.status === "available" || s.status === "downloading" || s.status === "downloaded" || s.status === "error") {
        setUpdaterState(s);
        if (s.status === "available") setUpdateDismissed(false);
      }
      // 최신 버전이면 팝업 닫기
      if (s.status === "not-available") setUpdaterState(null);
    });
  }, []);

  // Subscribe to TikTok events
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.events?.onEvent) return;
    return tikke.events.onEvent((event) => addEvent(event));
  }, [addEvent]);

  // 앱 시작 시 저장된 메뉴판을 오버레이에 즉시 동기화
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.settings || !tikke?.overlay) return;
    tikke.settings.get("menuBoardData").then((raw: unknown) => {
      if (typeof raw !== "string" || !raw) return;
      try {
        const { boards, activeId } = JSON.parse(raw) as { boards: { id: string; rows: number; cols: number; cellSize: number; gap: number; cells: unknown[] }[]; activeId: string | null };
        const active = boards.find((b) => b.id === activeId) ?? boards[0];
        if (active) void tikke.overlay!.send({ type: "menu_board_sync", payload: active });
      } catch {}
    }).catch(() => {});
  }, []);

  async function handleSignOut(): Promise<void> {
    const tikke = (window as unknown as TikkeWindow).tikke;
    await tikke?.auth?.signOut();
  }

  const liveStatus = useLiveStore((s) => s.status);

  function renderPage(): React.ReactElement {
    switch (page) {
      case "dashboard": return <Dashboard />;
      case "connection": return <Connection />;
      case "eventlog": return <EventLog />;
      case "chat": return <ChatViewer />;
      case "gifts": return <GiftViewer />;
      case "giftbrowser": return <GiftBrowser />;
      case "sounds": return <SoundLibrary />;
      case "tts": return <TTSSettings />;
      case "translation": return <TranslationOverlay />;
      case "timer":       return <TimerSettings />;
      case "dbmeter":     return <DbMeter />;
      case "overlays": return <OverlaySettings />;
      case "eventoverlay": return <EventOverlay />;
      case "cloudrelay": return <CloudRelaySettings />;
      case "commands": return <CommandSettings />;
      case "integrations": return <Integrations />;
      case "settings": return <AppSettings />;
      case "buildinfo": return <BuildInfo />;
      case "leaguecutoffs": return <LeagueCutoffs />;
      default: return <Dashboard />;
    }
  }

  if (loading) {
    return (
      <div
        style={{
          height: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "var(--bg)",
          gap: 16,
        }}
      >
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 13,
            background: "linear-gradient(135deg, var(--primary) 0%, #0080ff 100%)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 26,
            fontWeight: 900,
            color: "#000",
            boxShadow: "0 0 32px rgba(0,242,234,0.35)",
          }}
        >
          T
        </div>
        <span
          style={{
            fontSize: 22,
            fontWeight: 800,
            color: "var(--text)",
            letterSpacing: -0.5,
          }}
        >
          Tikke
        </span>
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>불러오는 중...</span>
      </div>
    );
  }

  if (!session) {
    return <Login />;
  }

  const showModal = updaterState !== null && !updateDismissed &&
    (updaterState.status === "checking" || updaterState.status === "available" ||
     updaterState.status === "downloading" || updaterState.status === "downloaded" ||
     updaterState.status === "error");

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      {showModal && updaterState && (
        <UpdateModal
          state={updaterState}
          onDownload={() => {
            const tikke = (window as unknown as TikkeWindow).tikke;
            void tikke?.updater?.downloadUpdate();
          }}
          onInstall={() => {
            const tikke = (window as unknown as TikkeWindow).tikke;
            void tikke?.updater?.installUpdate();
          }}
          onDismiss={() => setUpdateDismissed(true)}
        />
      )}
      <StatusBar
        status={liveStatus}
        username={profile?.display_name ?? session.user.email}
        onSignOut={() => void handleSignOut()}
      />
      <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
        <Sidebar current={page} onNavigate={setPage} hasUpdate={hasUpdate} />
        <main style={{ flex: 1, overflow: "hidden", display: "flex" }}>
          {renderPage()}
        </main>
        <EventFeed />
      </div>
    </div>
  );
}
