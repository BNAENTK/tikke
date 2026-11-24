import React, { useState, useEffect, useCallback, useRef } from "react";
import { useTikTokSession } from "../hooks/useTikTokSession";
import { StatusBar } from "../components/StatusBar";
import { Sidebar, SidebarPage } from "../components/Sidebar";
import { EventFeed } from "../components/EventFeed";
import { Dashboard } from "../pages/Dashboard";
import { EventLog } from "../pages/EventLog";
import { SoundLibrary } from "../pages/SoundLibrary";
import { SoundBrowser } from "../pages/SoundBrowser";
import { TTSSettings } from "../pages/TTSSettings";
import { OverlaySettings } from "../pages/OverlaySettings";
import { VideoRules } from "../pages/VideoRules";
import { CommandSettings } from "../pages/CommandSettings";
import { AutoLike } from "../pages/AutoLike";
import { BuildInfo } from "../pages/BuildInfo";
import { Connection } from "../pages/Connection";
import { Deck } from "../pages/Deck";
import { DeckPip } from "../pages/DeckPip";
import { deckCatalog, runDeckActionLocal } from "../lib/deckActions";
import { useLangStore, isLang } from "../i18n";
import { ChatViewer } from "../pages/ChatViewer";
import { FruitBoxPip } from "../pages/FruitBoxPip";
import { GiftViewer } from "../pages/GiftViewer";
import { GiftBrowser, GiftSoundTab, MenuBoard } from "../pages/GiftBrowser";
import { GiphyBrowser } from "../pages/GiphyBrowser";
import AdminBlocked from "../pages/AdminBlocked";
import { TopDonor } from "../pages/TopDonor";
import { Semantle } from "../pages/Semantle";
import { ChoseongQuiz } from "../pages/ChoseongQuiz";
import { DrawQuiz } from "../pages/DrawQuiz";
import { FruitBox } from "../pages/FruitBox";
import { MiniGameVersus } from "../pages/MiniGameVersus";
import { MiniGamePip } from "../pages/MiniGamePip";
import { AppSettings } from "../pages/AppSettings";
import { TranslationOverlay } from "../pages/TranslationOverlay";
import { SubtitleSettings } from "../pages/SubtitleSettings";
import { WhatsNew } from "../pages/WhatsNew";
import { DbMeter } from "../pages/DbMeter";
import { TimerSettings } from "../pages/TimerSettings";
import { YtMp3 } from "../pages/YtMp3";
import { SongRequest } from "../pages/SongRequest";
import { useDbMeter } from "../hooks/useDbMeter";
import { Integrations } from "../pages/Integrations";
import { ExternalPlatforms } from "../pages/ExternalPlatforms";
import { Gta5 } from "../pages/Gta5";
import { LeagueCutoffs } from "../pages/LeagueCutoffs";
import { LeagueRankings } from "../pages/LeagueRankings";
import { ViewerCRM } from "../pages/ViewerCRM";
import { DesignGallery } from "../pages/DesignGallery";
import { CohostSettings } from "../pages/CohostSettings";
import { VoiceCommandSettings } from "../pages/VoiceCommandSettings";
import { RoomObserver } from "../pages/RoomObserver";
import { BroadcastHistory } from "../pages/BroadcastHistory";
import { GiftFx } from "../pages/GiftFx";
import { TrollGift } from "../pages/TrollGift";
import { EventOverlay } from "../pages/EventOverlay";
import { LATEST_UPDATE } from "../pages/WhatsNew";
import { PageErrorBoundary } from "../components/PageErrorBoundary";
import { Login } from "../pages/Login";
import { useEventStore } from "../stores/eventStore";
import { useAuthStore } from "../stores/authStore";
import { useAnnouncementStore, type Announcement } from "../stores/announcementStore";
import { useLiveStore } from "../stores/liveStore";
import { useSoundPlayer } from "../hooks/useSoundPlayer";
import { useTTSEngine } from "../hooks/useTTSEngine";
import { useTimerEngine } from "../hooks/useTimerEngine";
import { useGiftImageStore } from "../stores/giftImageStore";
import type { TikkeEvent } from "@tikke/shared";
import type { Session, TikkeProfile } from "../../electron/services/supabase";
import type { TikLiveStatus } from "../stores/liveStore";
import type { UpdaterState } from "../../electron/services/updater";

// 설치 파일 직접 내려받는 주소. updater.ts에도 같은 값이 있지만 그쪽은 electron-updater를 import하므로
// 렌더러에서 값으로 가져오면 번들에 끌려들어가 화면이 죽는다(과거 @tikke/shared에서 겪은 그 문제).
let manualDownloadUrl =
  "https://github.com/BNAENTK/tikke-download/releases/latest/download/Tikke-Setup.exe";

function UpdateModal({ state, brandName, onDownload, onInstall, onDismiss }: {
  state: UpdaterState;
  brandName: string;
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
          <img src="logo.png" alt={brandName} className="logo-anim" style={{ width: 40, height: 40, borderRadius: 10, flexShrink: 0, objectFit: "cover" }} />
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
            <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>
              오래 걸리면 창을 닫고 나중에 다시 시도해도 됩니다.
            </div>
          </div>
        )}

        {state.status === "error" && (
          <div style={{ fontSize: 12, color: "var(--secondary)", padding: "8px 12px", background: "rgba(255,0,80,0.08)", borderRadius: 6 }}>
            오류: {state.error}
          </div>
        )}

        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
          {state.status === "error" && (
            <button onClick={() => {
              const tikke = (window as unknown as { tikke?: { shell?: { openExternal: (u: string) => Promise<void> } } }).tikke;
              void tikke?.shell?.openExternal(manualDownloadUrl);
            }} style={{
              padding: "8px 18px", borderRadius: 7, border: "none",
              background: "var(--primary)", color: "#000",
              cursor: "pointer", fontSize: 13, fontWeight: 700,
            }}>설치 파일 직접 받기</button>
          )}
          {(state.status === "available" || state.status === "error" || state.status === "downloading") && (
            <button onClick={onDismiss} style={{
              padding: "8px 18px", borderRadius: 7,
              background: "transparent", border: "1px solid var(--border)",
              color: "var(--text-muted)", cursor: "pointer", fontSize: 13, fontWeight: 600,
            }}>나중에</button>
          )}
          {(state.status === "available" || state.status === "error") && (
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
    deck?: {
      setCatalog: (list: Array<{ id: string; label: string; group: string; icon?: string }>) => Promise<void>;
      onRun: (cb: (id: string) => void) => () => void;
    };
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
    app?: {
      getBrand?: () => Promise<{ name: string; downloadUrl: string }>;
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
    announcement?: {
      get: () => Promise<{ announcement: Announcement | null; error?: string }>;
    };
    connect?: {
      ping: (token?: string) => Promise<void>;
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

// 접속 알림 ping — 시작 시 getSession/onSession 두 경로가 거의 동시에 발화해
// 서버 KV dedup이 race로 뚫려 이중 알림이 가던 것을 유저당 1회로 제한.
// 로그아웃 시 리셋해 재로그인은 다시 알림.
let pingedUserId: string | null = null;
function pingConnectOnce(tikke: TikkeWindow["tikke"], s: Session): void {
  if (pingedUserId === s.user.id) return;
  pingedUserId = s.user.id;
  tikke?.connect?.ping(s.access_token).catch(() => { pingedUserId = null; });
}

export function App(): React.ReactElement {
  // ChatPip 모드 — 사이드바 없이 ChatViewer만 단독 렌더
  const isChatPip = typeof window !== "undefined" && (
    window.location.hash === "#chat-pip" ||
    new URLSearchParams(window.location.search).get("chatpip") === "1"
  );
  // 사과게임 플레이 보드 팝업 — 보드만 단독 렌더
  const isFruitBoxPip = typeof window !== "undefined" && (
    window.location.hash === "#fruitbox-pip" ||
    new URLSearchParams(window.location.search).get("fruitboxpip") === "1"
  );
  // 덱 팝업 — 버튼판만 단독 렌더
  const isDeckPip = typeof window !== "undefined" && (
    window.location.hash === "#deck-pip" ||
    new URLSearchParams(window.location.search).get("deckpip") === "1"
  );
  // 미니게임 대전 플레이 보드 팝업 — 보드만 단독 렌더
  const isMiniGamePip = typeof window !== "undefined" && (
    window.location.hash === "#minigame-pip" ||
    new URLSearchParams(window.location.search).get("minigamepip") === "1"
  );

  // hook을 conditional return 전에 다 호출
  const [page, setPage] = useState<SidebarPage>("dashboard");
  // TikTok 로그인 전이면 연결 화면에 둔다. 사이드바만 막으면 앱 시작 시 대시보드에 남는다.
  const tiktokReady = useTikTokSession();
  // 콜백들이 최신 값을 보도록 ref 로도 들고 있는다(deps 를 늘리면 리스너가 매번 재등록된다)
  const tiktokReadyRef = useRef<boolean | null>(null);
  useEffect(() => {
    tiktokReadyRef.current = tiktokReady;
    if (tiktokReady === false) setPage("connection");
  }, [tiktokReady]);
  // 이벤트 오버레이 재클릭 시 목록(브라우저)으로 복귀 — 클릭마다 key 갱신해 리마운트
  const [overlayNavTick, setOverlayNavTick] = useState(0);
  const handleSidebarNavigate = useCallback((p: SidebarPage): void => {
    if (p === "eventoverlay") setOverlayNavTick((t) => t + 1);
    setPage(p);
  }, []);
  const [presetKey, setPresetKey] = useState(0);
  const [hasUpdate, setHasUpdate] = useState(false);
  const [updaterState, setUpdaterState] = useState<UpdaterState | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState<boolean | null>(null); // null = 확인 중

  useSoundPlayer();
  useTTSEngine();
  useDbMeter();
  useTimerEngine();

  const mergeGiftImages = useGiftImageStore((s) => s.merge);
  useEffect(() => {
    const tikke = (window as unknown as { tikke?: { live?: { onGiftImages?: (cb: (map: Record<number, string>) => void) => () => void } } }).tikke;
    return tikke?.live?.onGiftImages?.(mergeGiftImages);
  }, [mergeGiftImages]);

  const addEvent = useEventStore((s) => s.addEvent);
  const { session, profile, loading, setSession, setProfile, setLoading, setError, reset } = useAuthStore();
  const { setStatus: setLiveStatus, setUsername: setLiveUsername } = useLiveStore();
  const { announcement, visible: annVisible, setAnnouncement, show: showAnn, dismiss: dismissAnn } = useAnnouncementStore();

  // 다운로드 주소·창 제목은 main 이 알려준다.
  const [brandName, setBrandName] = useState("Tikke");
  useEffect(() => {
    void (window as unknown as TikkeWindow).tikke?.app?.getBrand?.().then((b) => {
      if (b?.downloadUrl) manualDownloadUrl = b.downloadUrl;
      if (b?.name) { setBrandName(b.name); document.title = b.name; }
    }).catch(() => { /* 못 받으면 기본값(Tikke) 그대로 */ });
  }, []);

  // Initialize auth and subscribe to session changes
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.auth) {
      setLoading(false);
      return;
    }

    // 세대 카운터 — getProfile 은 비동기라 늦게 끝난 이전 세션의 프로필이
    // 최신 세션 프로필을 덮어쓸 수 있다. 자기 세대가 아니면 결과를 버린다.
    let authGen = 0;

    tikke.auth.getSession().then(async (s) => {
      const gen = ++authGen;
      if (s) {
        setSession(s);
        const p = await tikke.auth!.getProfile(s.user.id);
        if (gen !== authGen) return;
        setProfile(p);
        pingConnectOnce(tikke, s);
      }
      // loading 해제는 finally 에서 한다. 위 조기 return(세대 불일치)으로 빠지면
      // onSession 쪽은 setLoading 을 부르지 않아 로딩 화면에 영영 갇힌다.
    }).catch(() => { /* 세션 조회 실패 — finally 에서 로딩 해제 */ })
      .finally(() => { setLoading(false); });

    const unsub = tikke.auth.onSession(async (s) => {
      const gen = ++authGen;
      if (s) {
        setSession(s);
        const p = await tikke.auth!.getProfile(s.user.id);
        if (gen !== authGen) return;
        setProfile(p);
        pingConnectOnce(tikke, s);
      } else {
        pingedUserId = null;
        reset();
      }
    });

    return () => {
      authGen++; // 언마운트 후 도착하는 결과 무효화
      unsub();
    };
  }, [setSession, setProfile, setLoading, setError, reset]);

  // 이용약관 동의 여부 — 마운트 시 1회만 확인 (auth와 분리해 세션 복원 레이스로 모달이 깜빡 사라지는 버그 방지)
  // 앱 언어 복원 — 저장된 값이 없거나 이상하면 한국어로 둔다.
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.settings?.get("appLanguage")
      .then((v) => { if (isLang(v)) useLangStore.getState().setLang(v); })
      .catch(() => { /* 못 읽으면 기본값(한국어) */ });
  }, []);

  // 스트림덱 액션 — 카탈로그를 main 에 올리고 실행 요청을 받는다.
  // App 레벨에 두는 이유: 페이지는 하나만 마운트되므로 페이지 안에 두면 덱이 죽는다.
  useEffect(() => {
    const deck = (window as unknown as TikkeWindow).tikke?.deck;
    if (!deck || isDeckPip || isChatPip || isFruitBoxPip || isMiniGamePip) return;
    void deck.setCatalog(deckCatalog());
    return deck.onRun((id) => runDeckActionLocal(id));
  }, []);

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.settings?.get("termsAccepted")
      .then((v) => setTermsAccepted(v === true))
      .catch(() => setTermsAccepted(true)); // 읽기 실패 시 모달 강제 노출 안 함 (오작동 방지)
  }, []);

  // 공지사항 폴링 — 세션 있을 때 즉시 + 3분마다 체크
  useEffect(() => {
    if (!session) return;
    const check = async () => {
      try {
        const tikke = (window as unknown as TikkeWindow).tikke;
        const data = await tikke?.announcement?.get();
        if (!data?.announcement) return;
        const ann = data.announcement;
        const seen = await tikke?.settings?.get("lastSeenAnnouncement").catch(() => null);
        if (seen !== ann.id) {
          setAnnouncement(ann);
          showAnn();
        }
      } catch {}
    };
    void check();
    // tikke IPC 준비 전 즉시 체크 실패 시 2초 후 재시도
    const retry = setTimeout(() => void check(), 2000);
    const interval = setInterval(() => void check(), 3 * 60 * 1000); // 3분마다
    return () => { clearTimeout(retry); clearInterval(interval); };
  }, [session, setAnnouncement, showAnn]);

  // 업데이트 릴리즈 노트 팝업 — 현재 버전이 LATEST_UPDATE.version이고 아직 안 봤으면 1회 표시
  const [showReleaseNotes, setShowReleaseNotes] = useState(false);
  useEffect(() => {
    if (!session) return;
    const w = window as unknown as { tikke?: { app?: { getVersion?: () => Promise<string> }; settings?: { get: (k: string) => Promise<unknown> } } };
    void (async () => {
      try {
        const ver = await w.tikke?.app?.getVersion?.();
        // 릴리즈 노트 버전 이상에서만 표시 (버전 비교 — 이후 패치 버전에서도 뜨도록)
        const cmp = (a: string, b: string): number => {
          const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
          for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d !== 0) return d; }
          return 0;
        };
        if (!ver || cmp(ver, LATEST_UPDATE.version) < 0) return;
        const seen = await w.tikke?.settings?.get("whatsNewSeenVersion").catch(() => null);
        if (seen === LATEST_UPDATE.version) return;
        setShowReleaseNotes(true);
      } catch {}
    })();
  }, [session]);
  const dismissReleaseNotes = useCallback((goWhatsNew: boolean): void => {
    const w = window as unknown as { tikke?: { settings?: { set: (k: string, v: unknown) => Promise<void> } } };
    void w.tikke?.settings?.set("whatsNewSeenVersion", LATEST_UPDATE.version).catch(() => {});
    setShowReleaseNotes(false);
    // 미로그인이면 게이트를 우회하게 되므로 연결 화면을 유지한다.
    if (goWhatsNew) setPage(tiktokReadyRef.current === false ? "connection" : "whatsnew");
  }, []);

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
      // onStatus 페이로드에는 username이 없다. 자동 연결(live-monitor)은 렌더러를 거치지 않아
      // 스토어가 비어 있으므로 연결 시 main에서 다시 읽어온다.
      if (status === "connected") {
        tikke.live?.getStatus().then((s) => setLiveUsername(s.username)).catch(() => {});
      } else {
        setLiveUsername(null);
      }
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
      case "giphybrowser": return <GiphyBrowser />;
      // 개발 빌드에서만 사이드바에 뜬다(Sidebar 의 import.meta.env.DEV 구간).
      case "adminblocked": return <AdminBlocked />;
      case "ytmp3": return <YtMp3 />;
      case "songrequest": return <SongRequest />;
      case "menuboard": return <MenuBoard />;
      case "giftsound": return <GiftSoundTab />;
      case "topdonor": return <TopDonor />;
      case "semantle": return <Semantle />;
      case "choseong": return <ChoseongQuiz />;
      case "drawquiz": return <DrawQuiz />;
      case "fruitbox": return <FruitBox />;
      case "minigame-apple": return <MiniGameVersus kind="apple" />;
      case "minigame-tiles": return <MiniGameVersus kind="tiles" />;
      case "sounds": return <SoundLibrary />;
      case "soundbrowser": return <SoundBrowser />;
      case "tts": return <TTSSettings />;
      case "translation": return <TranslationOverlay />;
      case "subtitle":    return <SubtitleSettings />;
      case "timer":       return <TimerSettings />;
      case "dbmeter":     return <DbMeter />;
      case "overlays": return <OverlaySettings />;
      case "videorules": return <VideoRules />;
      case "eventoverlay": return <EventOverlay key={overlayNavTick} onNavigatePage={setPage} />;
      case "ev-gift":     return <EventOverlay category="gift" />;
      case "ev-roulette": return <EventOverlay category="roulette" />;
      case "ev-chat":     return <EventOverlay category="chat" />;
      case "ev-info":     return <EventOverlay category="info" />;
      case "ev-reaction": return <EventOverlay category="reaction" />;
      case "ev-like":     return <EventOverlay category="like" />;
      case "ev-levelup":  return <EventOverlay category="levelup" />;
      case "ev-redcarpet": return <EventOverlay category="redcarpet" />;
      case "whatsnew":    return <WhatsNew />;
      case "commands": return <CommandSettings />;
      case "autolike": return <AutoLike />;
      case "deck": return <Deck />;
      case "integrations": return <Integrations />;
      case "externalplatforms": return <ExternalPlatforms />;
      case "gta5": return <Gta5 />;
      case "settings": return <AppSettings />;
      case "buildinfo": return <BuildInfo />;
      case "leaguecutoffs": return <LeagueCutoffs />;
      case "leagueranking": return <LeagueRankings />;
      case "viewercrm": return <ViewerCRM />;
      case "designgallery": return <DesignGallery />;
      case "cohost": return <CohostSettings />;
      case "voicecmd": return <VoiceCommandSettings />;
      case "roomobserver": return <RoomObserver />;
      case "broadcasthistory": return import.meta.env.DEV ? <BroadcastHistory /> : <Dashboard />;
      // 개발 모드 전용 유지 (K 지시). 서버 카탈로그는 배포하되 메뉴는 열지 않는다.
      case "giftfx": return import.meta.env.DEV ? <GiftFx /> : <Dashboard />;
      case "trollgift": return <TrollGift />;
      default: return <Dashboard />;
    }
  }

  // ── 사과게임 팝업 모드: 플레이 보드만 (로그인/로딩 게이트 앞 — 게임 상태는 IPC로만 읽는다)
  if (isDeckPip) return <DeckPip />;
  if (isFruitBoxPip) return <FruitBoxPip />;
  // ── 미니게임 대전 팝업 모드: 플레이 보드만 (방 연결은 자체 WS로 한다)
  if (isMiniGamePip) return <MiniGamePip />;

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
        <img src="logo.png" alt={brandName} className="logo-anim" style={{ width: 52, height: 52, borderRadius: 13, objectFit: "cover" }} />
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

  // 약관 확인 중(null)엔 본앱 깜빡임 방지
  if (termsAccepted === null) {
    return <></>;
  }

  if (termsAccepted === false) {
    return (
      <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.85)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 99999 }}>
        <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 16, padding: 32, width: 500, maxWidth: "90vw", display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: 28, marginBottom: 8 }}>📋</div>
            <h2 style={{ fontSize: 18, fontWeight: 700, color: "var(--text)" }}>이용약관 및 개인정보처리방침</h2>
            <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>Tikke를 사용하기 전에 아래 내용을 확인하고 동의해주세요.</p>
          </div>

          <div style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 10, padding: 16, maxHeight: 300, overflowY: "auto", fontSize: 12, color: "var(--text-muted)", lineHeight: 1.7, display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <div style={{ fontWeight: 700, color: "var(--text)", marginBottom: 6, fontSize: 13 }}>📌 이용약관</div>
              <p>Tikke는 TikTok LIVE 방송을 위한 보조 도구입니다. 본 서비스를 이용함으로써 다음 사항에 동의하게 됩니다.</p>
              <ul style={{ paddingLeft: 16, marginTop: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                <li>Tikke는 TikTok의 공식 서비스가 아니며, TikTok과 무관한 독립 소프트웨어입니다.</li>
                <li>서비스 이용 중 발생하는 계정 제한, 데이터 손실 등에 대해 개발자는 책임을 지지 않습니다.</li>
                <li>본 소프트웨어를 악의적인 목적(스팸, 사기, 타인 피해 등)으로 사용할 수 없습니다.</li>
                <li>서비스는 사전 고지 없이 변경되거나 중단될 수 있습니다.</li>
                <li>TikTok 이용약관 및 관련 법규 준수는 사용자의 책임이며, 시청자 정보 처리에 대한 책임도 사용자에게 있습니다.</li>
                <li>본 서비스는 만 14세 이상만 이용할 수 있습니다.</li>
                <li>사용자가 추가한 사운드·GIF·이미지 등의 저작권 및 사용 권리에 대한 책임은 사용자에게 있습니다.</li>
              </ul>
            </div>

            <div>
              <div style={{ fontWeight: 700, color: "var(--text)", marginBottom: 6, fontSize: 13 }}>🔒 개인정보처리방침</div>
              <p>Tikke는 최소한의 정보만 수집하며, 수집된 정보는 서비스 제공 목적으로만 사용됩니다.</p>
              <ul style={{ paddingLeft: 16, marginTop: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                <li><b>수집 항목:</b> Google 계정 이메일, 표시 이름, 프로필 사진 (Google 로그인 시)</li>
                <li><b>보관 위치:</b> Supabase 클라우드 서버 및 로컬 기기</li>
                <li><b>사용 목적:</b> 로그인 인증, 설정 동기화</li>
                <li><b>제3자 제공:</b> 없음. 수집된 정보는 외부에 판매하거나 제공하지 않습니다.</li>
                <li><b>삭제 요청:</b> 계정 탈퇴 시 모든 개인정보가 삭제됩니다.</li>
              </ul>
            </div>
          </div>

          <div style={{ display: "flex", gap: 10 }}>
            <button
              onClick={async () => {
                const tikke = (window as unknown as TikkeWindow).tikke;
                await tikke?.auth?.signOut().catch(() => {});
              }}
              style={{ flex: 1, padding: "10px 0", fontSize: 13, fontWeight: 700, borderRadius: 8, cursor: "pointer", background: "transparent", border: "1px solid var(--border)", color: "var(--text-muted)" }}
            >
              거부 (로그아웃)
            </button>
            <button
              onClick={async () => {
                const tikke = (window as unknown as TikkeWindow).tikke;
                await tikke?.settings?.set("termsAccepted", true).catch(() => {});
                setTermsAccepted(true);
              }}
              style={{ flex: 2, padding: "10px 0", fontSize: 13, fontWeight: 700, borderRadius: 8, cursor: "pointer", background: "var(--primary)", border: "none", color: "#000" }}
            >
              ✓ 동의하고 시작하기
            </button>
          </div>
        </div>
      </div>
    );
  }

  const showModal = updaterState !== null && !updateDismissed &&
    (updaterState.status === "checking" || updaterState.status === "available" ||
     updaterState.status === "downloading" || updaterState.status === "downloaded" ||
     updaterState.status === "error");

  // ── ChatPip 모드: 사이드바/공지/타이틀바 없이 ChatViewer만 ─────────
  if (isChatPip) {
    return (
      <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "transparent" }}>
        <ChatViewer />
      </div>
    );
  }


  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      {/* 공지사항 팝업 */}
      {annVisible && announcement && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 99998 }}>
          <div style={{ background: "var(--surface)", border: "1px solid rgba(0,242,234,0.3)", borderRadius: 16, padding: 28, width: 460, maxWidth: "90vw", display: "flex", flexDirection: "column", gap: 16, boxShadow: "0 8px 40px rgba(0,0,0,0.8)" }}>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
              <span style={{ fontSize: 22, flexShrink: 0 }}>📢</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)", marginBottom: 4 }}>{announcement.title}</div>
                <div style={{ fontSize: 11, color: "var(--text-dim)" }}>{new Date(announcement.createdAt).toLocaleDateString("ko-KR")}</div>
              </div>
            </div>
            <div style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.7, whiteSpace: "pre-wrap", background: "var(--surface-2)", borderRadius: 8, padding: "12px 14px" }}>
              {announcement.message}
            </div>
            <button
              onClick={async () => {
                const tikke = (window as unknown as TikkeWindow).tikke;
                await tikke?.settings?.set("lastSeenAnnouncement", announcement.id).catch(() => {});
                dismissAnn();
              }}
              style={{ padding: "10px 0", fontSize: 13, fontWeight: 700, borderRadius: 8, cursor: "pointer", background: "var(--primary)", border: "none", color: "#000" }}
            >
              확인
            </button>
          </div>
        </div>
      )}

      {/* 업데이트 릴리즈 노트 팝업 */}
      {showReleaseNotes && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 99997 }}>
          <div style={{ background: "var(--surface)", border: "1px solid rgba(0,242,234,0.3)", borderRadius: 16, padding: 28, width: 500, maxWidth: "90vw", display: "flex", flexDirection: "column", gap: 16, boxShadow: "0 8px 40px rgba(0,0,0,0.8)" }}>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
              <span style={{ fontSize: 22, flexShrink: 0 }}>🎉</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)", marginBottom: 4 }}>{LATEST_UPDATE.title}</div>
                <div style={{ fontSize: 11, color: "var(--text-dim)" }}>v{LATEST_UPDATE.version} 업데이트</div>
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, background: "var(--surface-2)", borderRadius: 8, padding: "14px 16px" }}>
              {LATEST_UPDATE.items.map((item, i) => (
                <div key={i} style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>{item}</div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button
                onClick={() => dismissReleaseNotes(false)}
                style={{ flex: 1, padding: "10px 0", fontSize: 13, fontWeight: 700, borderRadius: 8, cursor: "pointer", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)" }}
              >
                닫기
              </button>
              <button
                onClick={() => dismissReleaseNotes(true)}
                style={{ flex: 2, padding: "10px 0", fontSize: 13, fontWeight: 700, borderRadius: 8, cursor: "pointer", background: "var(--primary)", border: "none", color: "#000" }}
              >
                ✨ 새 기능 둘러보기
              </button>
            </div>
          </div>
        </div>
      )}

      {showModal && updaterState && (
        <UpdateModal
          state={updaterState}
          brandName={brandName}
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
        onPresetApplied={() => {
          const tikke = (window as unknown as { tikke?: { settings?: { getAll: () => Promise<Record<string, unknown>> } } }).tikke;
          void tikke?.settings?.getAll().then((all) => {
            // TTS store 리로드
            window.dispatchEvent(new CustomEvent("tikke:preset:applied"));
            // 사운드 설정 즉시 반영
            window.dispatchEvent(new CustomEvent("tikke:sound:configChanged", {
              detail: {
                simultaneous: all["soundSimultaneous"] === true,
                maxQueue: typeof all["soundMaxQueue"] === "number" ? all["soundMaxQueue"] : 1000,
              },
            }));
            // 모든 설정 페이지 리마운트 → DB에서 새로 읽음
            setPresetKey((k) => k + 1);
          });
        }}
      />
      <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
        <Sidebar current={page} onNavigate={handleSidebarNavigate} hasUpdate={hasUpdate} />
        {/* minWidth:0 이 없으면 flex 아이템이 콘텐츠 폭 아래로 안 줄어든다(기본 min-width:auto).
            세로형 모니터처럼 창이 좁으면 본문이 그대로 버티면서 우측이 잘려 나갔다. */}
        <main key={presetKey} style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "hidden", display: "flex" }}>
          <PageErrorBoundary pageKey={page}>{renderPage()}</PageErrorBoundary>
        </main>
        <EventFeed />
      </div>
    </div>
  );
}
