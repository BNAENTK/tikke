import React, { useState, useEffect, useRef } from "react";
import { t, useLang } from "../i18n";
import { useEventStore } from "../stores/eventStore";
import { useLiveStore } from "../stores/liveStore";
import type { TikkeEvent } from "@tikke/shared";
import type { TikLiveStatus } from "../stores/liveStore";
import { ExternalQuickConnect } from "../components/ExternalPlatforms";

type TikkeWindow = {
  tikke?: {
    events?: { mock: (e: TikkeEvent) => Promise<void> };
    live?: {
      connect: (username: string) => Promise<{ ok?: boolean; error?: string }>;
      disconnect: () => Promise<void>;
    };
    tiktokLogin?: () => Promise<{ sessionId?: string; error?: string }>;
    tiktokSessionStatus?: () => Promise<{ valid: boolean; reason?: string }>;
    settings?: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    app?: { getVersion: () => Promise<string> };
    cloudOverlay?: {
      getHealth?: () => Promise<CloudOverlayHealth>;
      onHealth?: (cb: (h: CloudOverlayHealth) => void) => () => void;
    };
    gifts?: {
      onNewGiftDiscovered?: (cb: (asset: { giftId: number; name: string; diamond: number; picUrl?: string }) => void) => () => void;
    };
    interest?: {
      snapshot: () => Promise<{ current: InterestSample | null; history: InterestSample[] }>;
      onSample: (cb: (s: InterestSample) => void) => () => void;
      onSuggestion: (cb: (s: { type: "drop" | "peak"; score: number; message: string }) => void) => () => void;
    };
    anchor?: {
      getLeagueBadge: (opts: { uniqueId?: string; displayId?: string }) => Promise<AnchorBadge>;
    };
  };
};

interface InterestSample {
  ts: number;
  score: number;
  chatPerMin: number;
  diamondPerMin: number;
  viewers: number;
}

interface CloudOverlayHealth {
  status: "ok" | "degraded" | "down" | "idle";
  lastSuccessAt: number;
  lastFailureAt: number;
  consecutiveFailures: number;
}

interface AnchorBadge {
  ok?: boolean;
  uniqueId?: string;
  displayId?: string;
  nickname?: string;
  classType?: number | null;
  leagueTier?: string | null;
  currentScore?: number | null;
  currentRank?: number | null;
  percentile?: number | null;
  fetchedAt?: number;
  error?: string;
}

let mockIdCounter = 1;

function makeMockEvent(type: TikkeEvent["type"]): TikkeEvent {
  const id = `mock_${mockIdCounter++}`;
  const base = { id, timestamp: Date.now(), user: { uniqueId: "testuser", nickname: "테스트유저" } };
  switch (type) {
    case "chat":   return { ...base, type: "chat", message: "안녕하세요! 테스트 채팅입니다 😊" };
    case "gift":   return { ...base, type: "gift", giftId: 5655, giftName: "Rose", repeatCount: 3, diamondCount: 5, isStreakEnd: true };
    case "like":   return { ...base, type: "like", likeCount: 5, totalLikeCount: 100 };
    case "follow": return { ...base, type: "follow" };
    case "member": return { ...base, type: "member" };
    default:       return { ...base, type: "system", message: "테스트 시스템 이벤트" } as TikkeEvent;
  }
}

const STATUS_COLOR: Record<TikLiveStatus, string> = {
  idle:         "var(--text-dim)",
  connecting:   "#FBBF24",
  connected:    "#34D399",
  disconnected: "var(--text-dim)",
  error:        "var(--secondary)",
};

// 값은 번역 키(한국어 원문)다. 모듈 상수라 여기서 t() 를 부르면 앱 시작 시 한 번만 정해져
// 언어를 바꿔도 안 따라온다 — 쓰는 자리에서 t() 로 감싼다.
const STATUS_LABEL: Record<TikLiveStatus, string> = {
  idle:         "연결 안됨",
  connecting:   "연결 중...",
  connected:    "라이브 수신 중",
  disconnected: "연결 끊김",
  error:        "연결 오류",
};

interface StatCardProps {
  label: string;
  value: number;
  color: string;
  icon: string;
}

function StatCard({ label, value, color, icon }: StatCardProps): React.ReactElement {
  const [hov, setHov] = useState(false);
  return (
    <div
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        background: "var(--surface-2)",
        border: `1px solid ${hov ? color + "33" : "var(--border)"}`,
        borderRadius: "var(--radius)",
        padding: "16px 18px",
        flex: 1,
        minWidth: 110,
        transition: "border-color 0.2s, box-shadow 0.2s",
        boxShadow: hov ? `0 0 20px ${color}18` : "none",
        cursor: "default",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <span style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.05em" }}>
          {label}
        </span>
        <span style={{ fontSize: 16, opacity: 0.5 }}>{icon}</span>
      </div>
      <div
        style={{
          fontSize: 28,
          fontWeight: 800,
          fontFamily: "var(--f-mono)",
          color,
          letterSpacing: -1,
          lineHeight: 1,
          transition: "color 0.2s",
        }}
      >
        {value.toLocaleString()}
      </div>
    </div>
  );
}

const MOCK_TYPES = [
  // label 은 번역 키(한국어 원문) — 쓰는 자리에서 t() 로 감싼다
  { type: "chat" as const,   label: "채팅",   color: "var(--primary)" },
  { type: "gift" as const,   label: "선물",   color: "var(--secondary)" },
  { type: "like" as const,   label: "좋아요", color: "#FF6B9D" },
  { type: "follow" as const, label: "팔로우", color: "#A78BFA" },
  { type: "member" as const, label: "입장",   color: "#60A5FA" },
];

export function Dashboard(): React.ReactElement {
  useLang();
  const events = useEventStore((s) => s.events);
  const { status, username: connectedUsername, error: liveError, setStatus, setUsername } = useLiveStore();
  const [inputUsername, setInputUsername] = useState("");
  const [connectError, setConnectError] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState("");
  const [sessionReady, setSessionReady] = useState(false);
  // 세션 없이 연결을 누르면 뜨는 안내. 로그인에 성공하면 곧바로 연결까지 이어 준다.
  const [showLoginGate, setShowLoginGate] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [recentUsernames, setRecentUsernames] = useState<string[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.app?.getVersion().then((v) => setAppVersion(v));
    tikke?.settings?.get("lastConnectedUsername").then((v) => {
      if (v && typeof v === "string" && v.trim()) setInputUsername(v);
    }).catch(() => {});
    tikke?.settings?.get("tiktokSessionId").then((v) => {
      if (v && typeof v === "string" && v.trim()) setSessionReady(true);
    }).catch(() => {});
    tikke?.settings?.get("recentUsernames").then((v) => {
      if (typeof v === "string") {
        try { setRecentUsernames(JSON.parse(v)); } catch {}
      }
    }).catch(() => {});
  }, []);

  // 외부 클릭 시 드롭다운 닫기
  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  function addRecentUsername(u: string): void {
    const tikke = (window as unknown as TikkeWindow).tikke;
    setRecentUsernames((prev) => {
      const next = [u, ...prev.filter((x) => x !== u)].slice(0, 5);
      void tikke?.settings?.set("recentUsernames", JSON.stringify(next));
      return next;
    });
  }

  function removeRecentUsername(u: string): void {
    const tikke = (window as unknown as TikkeWindow).tikke;
    setRecentUsernames((prev) => {
      const next = prev.filter((x) => x !== u);
      void tikke?.settings?.set("recentUsernames", JSON.stringify(next));
      return next;
    });
  }

  async function handleTikTokLogin(): Promise<void> {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.tiktokLogin) return;
    setLoginBusy(true);
    setConnectError(null);
    const result = await tikke.tiktokLogin();
    setLoginBusy(false);
    if (result.sessionId) {
      setSessionReady(true);
      // 안내를 보고 로그인한 흐름이면 사용자가 다시 누르지 않아도 연결까지 이어 준다.
      if (showLoginGate) { setShowLoginGate(false); void handleConnect(); }
    } else setConnectError(result.error ?? t("로그인 실패"));
  }

  const isConnected = status === "connected";
  // 말풍선은 "첫 연결 유도" 다. 이미 연결해 본 사용자는 방송을 쉬는 중일 뿐이라 띄우지 않는다.
  const [connectedOnce, setConnectedOnce] = useState(true);
  useEffect(() => {
    const api = (window as unknown as { tikke?: { settings?: { get: (k: string) => Promise<unknown> } } }).tikke?.settings;
    void api?.get("tiktokConnectedOnce").then((v) => setConnectedOnce(v === true)).catch(() => {});
  }, [isConnected]);


  // N1 — 흥미도 점수
  const [interestSample, setInterestSample] = useState<InterestSample | null>(null);
  const [interestHistory, setInterestHistory] = useState<InterestSample[]>([]);
  const [interestSuggestion, setInterestSuggestion] = useState<{ type: "drop" | "peak"; score: number; message: string; ts: number } | null>(null);
  // 흥미도 알림(제안 토스트) on/off — 설정 저장
  const [interestAlertOn, setInterestAlertOn] = useState(true);
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.settings?.get("interestAlertEnabled").then((v) => { if (v === false) setInterestAlertOn(false); }).catch(() => {});
  }, []);
  const toggleInterestAlert = (): void => {
    setInterestAlertOn((prev) => {
      const next = !prev;
      void (window as unknown as TikkeWindow).tikke?.settings?.set("interestAlertEnabled", next);
      if (!next) setInterestSuggestion(null);
      return next;
    });
  };
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.interest) return;
    tikke.interest.snapshot().then((snap) => {
      setInterestSample(snap.current);
      setInterestHistory(snap.history);
    }).catch(() => {});
    const unsubSample = tikke.interest.onSample((s) => {
      setInterestSample(s);
      setInterestHistory((prev) => {
        const next = [...prev, s];
        return next.length > 60 ? next.slice(next.length - 60) : next;
      });
    });
    // 제안마다 만드는 타이머를 정리하지 않으면 언마운트 뒤에도 상태를 건드린다
    const suggTimers: Array<ReturnType<typeof setTimeout>> = [];
    const unsubSugg = tikke.interest.onSuggestion((s) => {
      setInterestSuggestion({ ...s, ts: Date.now() });
      suggTimers.push(setTimeout(() => setInterestSuggestion((c) => (c && Date.now() - c.ts > 30000 ? null : c)), 31000));
    });
    return () => {
      unsubSample?.(); unsubSugg?.();
      for (const t of suggTimers) clearTimeout(t);
    };
  }, []);

  // 클라우드 오버레이 health
  const [cloudHealth, setCloudHealth] = useState<CloudOverlayHealth | null>(null);
  useEffect(() => {
    const co = (window as unknown as TikkeWindow).tikke?.cloudOverlay;
    if (!co?.getHealth) return;
    co.getHealth().then(setCloudHealth).catch(() => {});
    const unsub = co.onHealth?.(setCloudHealth);
    const poll = setInterval(() => { co.getHealth?.().then(setCloudHealth).catch(() => {}); }, 15_000);
    return () => { unsub?.(); clearInterval(poll); };
  }, []);

  // 앵커 리그 배지 — 연결된 라이브 앵커 정보
  const [anchorBadge, setAnchorBadge] = useState<AnchorBadge | null>(null);
  useEffect(() => {
    if (!isConnected || !connectedUsername) { setAnchorBadge(null); return; }
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.anchor) return;
    const fetchBadge = (): void => {
      tikke.anchor!.getLeagueBadge({ displayId: connectedUsername, uniqueId: connectedUsername })
        .then((r) => { if (r.ok) setAnchorBadge(r); })
        .catch(() => {});
    };
    fetchBadge();
    const h = setInterval(fetchBadge, 60_000); // 1분마다 갱신
    return () => clearInterval(h);
  }, [isConnected, connectedUsername]);
  const isBusy = status === "connecting";

  const chatCount  = events.filter((e) => e.type === "chat").length;
  const giftCount  = events.filter((e) => e.type === "gift").length;
  const followCount = events.filter((e) => e.type === "follow").length;
  const likeCount  = events.filter((e) => e.type === "like").length;

  async function handleConnect(): Promise<void> {
    const u = inputUsername.trim();
    if (!u) return;
    // TikTok 세션이 없으면 연결하지 않고 로그인부터 안내한다(Connection.tsx 와 동일 규칙).
    // 리그 순위·조각컷은 로그인 세션에만 오고, 로그인 없이는 서버가 "User doesn't login" 을 준다.
    // 잠그기 전에 설정을 다시 읽는다 — 세션은 main 이 앱 시작 시 쿠키에서 비동기로 채우므로
    // 이 화면이 마운트 때 읽은 값이 낡았을 수 있다.
    if (!sessionReady) {
      const fresh = await (window as unknown as TikkeWindow).tikke?.settings?.get("tiktokSessionId").catch(() => null);
      if (typeof fresh === "string" && fresh.trim()) setSessionReady(true);
      else { setShowLoginGate(true); return; }
    }
    // 저장값이 있어도 **만료됐을 수 있다** — 값은 남고 쿠키만 사라진다.
    // 그대로 두면 방송은 붙는데 리그 순위·조각컷만 조용히 실패한다.
    // 판정 실패(undefined)는 통과시킨다 — 확인 못 했다고 연결을 막으면 손해가 더 크다.
    {
      const st = await (window as unknown as TikkeWindow).tikke?.tiktokSessionStatus?.().catch(() => undefined);
      if (st && st.valid === false) { setSessionReady(false); setShowLoginGate(true); return; }
    }
    setConnectError(null);
    setStatus("connecting");
    setUsername(u.replace(/^@/, ""));
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.live) {
      setConnectError(t("live API를 찾을 수 없습니다."));
      setStatus("error", t("live API 없음"));
      return;
    }
    const result = await tikke.live.connect(u);
    if (result.error) {
      setConnectError(result.error);
      setStatus("error", result.error);
      setUsername(null);
    } else {
      const clean = u.replace(/^@/, "");
      void tikke.settings?.set("lastConnectedUsername", clean);
      addRecentUsername(clean);
    }
  }

  async function handleDisconnect(): Promise<void> {
    const tikke = (window as unknown as TikkeWindow).tikke;
    await tikke?.live?.disconnect();
  }


  function sendMock(type: TikkeEvent["type"]): void {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.events?.mock(makeMockEvent(type));
  }

  async function sendStress(): Promise<void> {
    const types: TikkeEvent["type"][] = ["chat", "gift", "like", "follow", "member"];
    for (let i = 0; i < 100; i++) {
      sendMock(types[i % types.length]);
      await new Promise((r) => setTimeout(r, 8));
    }
  }

  const statusColor = STATUS_COLOR[status];
  const errorMsg = connectError ?? liveError;

  return (
    <div className="anim-fade-in" style={{ padding: "24px 28px", overflowY: "auto", flex: 1, position: "relative" }}>

      {/* 세션 없이 연결을 눌렀을 때 뜨는 안내 (Connection.tsx 와 같은 규칙) */}
      {showLoginGate && (
        <div
          onClick={() => setShowLoginGate(false)}
          style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 1000,
            display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 380, background: "var(--surface, #16161c)", borderRadius: 14,
              border: "1px solid rgba(255,255,255,0.12)", padding: 24,
              display: "flex", flexDirection: "column", gap: 14,
            }}
          >
            <div style={{ fontSize: 16, fontWeight: 800 }}>{t("TikTok 로그인이 필요합니다")}</div>
            <div style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.65 }}>
              {t("세션이 만료되어 연결할 수 없습니다. TikTok 로그인을 먼저 진행한 뒤 연결하세요.")}
              <br />
              {t("한 번 로그인하면 이후에는 자동으로 유지됩니다.")}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
              <button
                onClick={() => void handleTikTokLogin()}
                disabled={loginBusy}
                style={{
                  flex: 1, padding: "10px 0", borderRadius: 8, border: "none",
                  background: "var(--primary)", color: "#000", fontWeight: 800, fontSize: 13,
                  cursor: loginBusy ? "not-allowed" : "pointer", opacity: loginBusy ? 0.6 : 1,
                }}
              >
                {loginBusy ? t("로그인 중...") : t("TikTok 로그인")}
              </button>
              <button
                onClick={() => setShowLoginGate(false)}
                style={{
                  padding: "10px 16px", borderRadius: 8, fontSize: 13, fontWeight: 700,
                  background: "transparent", color: "var(--text-muted)",
                  border: "1px solid rgba(255,255,255,0.15)", cursor: "pointer",
                }}
              >
                {t("닫기")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Page header */}
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.5, marginBottom: 4 }}>{t("대시보드")}</h1>
        <p style={{ color: "var(--text-muted)", fontSize: 12 }}>
          Tikke {appVersion ? `v${appVersion}` : ""} — {t("TikTok LIVE 방송 툴킷")}
        </p>
      </div>

      {/* Stats */}
      <div style={{ display: "flex", gap: 10, marginBottom: 20, flexWrap: "wrap" }}>
        <StatCard label={t("채팅")}   value={chatCount}   color="var(--primary)"  icon="✦" />
        <StatCard label={t("선물")}   value={giftCount}   color="var(--secondary)" icon="◈" />
        <StatCard label={t("팔로우")} value={followCount} color="#A78BFA"          icon="+" />
        <StatCard label={t("좋아요")} value={likeCount}   color="#FF6B9D"          icon="♥" />
      </div>

      {/* TikTok 연결 — Status card */}
      <div style={{
        background: "var(--surface)",
        border: `1px solid ${isConnected ? "rgba(52,211,153,0.3)" : "var(--border)"}`,
        borderRadius: 10,
        padding: "20px 24px",
        marginBottom: 20,
        display: "flex",
        alignItems: "center",
        gap: 14,
      }}>
        <div style={{
          width: 12, height: 12, borderRadius: "50%",
          background: statusColor, flexShrink: 0,
          boxShadow: isConnected ? "0 0 8px #34D399" : "none",
          transition: "all 0.3s",
        }} />
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 600, fontSize: 14, color: statusColor }}>
            {t(STATUS_LABEL[status])}
          </div>
          {isConnected && connectedUsername && (
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
              @{connectedUsername}
            </div>
          )}
        </div>
        {cloudHealth && cloudHealth.status !== "idle" && (() => {
          const meta = cloudHealth.status === "ok" ? { c: "#34D399", t: t("오버레이 OK") }
                     : cloudHealth.status === "degraded" ? { c: "#FBBF24", t: `오버레이 불안정 (${cloudHealth.consecutiveFailures}회 실패)` }
                     : { c: "#FF0050", t: `오버레이 끊김 (${cloudHealth.consecutiveFailures}회 실패)` };
          return (
            <div title={meta.t} style={{
              display: "inline-flex", alignItems: "center", gap: 6,
              padding: "4px 10px", borderRadius: 14,
              background: `${meta.c}15`, border: `1px solid ${meta.c}55`,
              fontSize: 11, color: meta.c, fontWeight: 600,
            }}>
              <span style={{ width: 6, height: 6, borderRadius: 3, background: meta.c, boxShadow: `0 0 6px ${meta.c}` }} />
              ☁ {meta.t}
            </div>
          );
        })()}
        {isConnected && (
          <button onClick={() => void handleDisconnect()} style={{
            padding: "7px 18px",
            background: "rgba(255,0,80,0.1)",
            color: "var(--secondary)",
            border: "1px solid rgba(255,0,80,0.25)",
            borderRadius: 7,
            fontWeight: 700, cursor: "pointer", fontSize: 13,
          }}>
            {t("연결 끊기")}
          </button>
        )}
      </div>

      {/* N1 — 라이브 흥미도 점수 */}
      {isConnected && interestSample && (() => {
        const score = interestSample.score;
        const color = score >= 70 ? "#34D399" : score >= 40 ? "#FBBF24" : "#FF0050";
        const w = 220, h = 50;
        const maxScore = 100;
        const points = interestHistory.length > 1
          ? interestHistory.map((s, i) => {
              const x = (i / Math.max(1, interestHistory.length - 1)) * w;
              const y = h - (s.score / maxScore) * h;
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            }).join(" ")
          : "";
        return (
          <div style={{
            display: "flex", alignItems: "center", gap: 16,
            background: "var(--surface)", border: `1px solid ${color}33`,
            borderRadius: 10, padding: "12px 18px", marginBottom: 12,
          }}>
            <div style={{ fontSize: 24 }}>📊</div>
            <div style={{ flex: 1 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 600, letterSpacing: "0.1em" }}>{t("흥미도")}</span>
                <span style={{ fontSize: 24, fontWeight: 800, color, fontFamily: "'Bebas Neue', sans-serif", letterSpacing: "0.05em" }}>{score}</span>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>/ 100</span>
              </div>
              <div style={{ display: "flex", gap: 12, fontSize: 11, color: "var(--text-muted)", marginTop: 2, fontFamily: "var(--f-mono)" }}>
                <span>💬 {interestSample.chatPerMin}/min</span>
                <span>💎 {interestSample.diamondPerMin}/min</span>
                <span>👥 {interestSample.viewers}</span>
              </div>
            </div>
            {points && (
              <svg width={w} height={h} style={{ flexShrink: 0 }}>
                <polyline points={points} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                <polyline points={`0,${h} ${points} ${w},${h}`} fill={`${color}22`} stroke="none" />
              </svg>
            )}
            <button onClick={toggleInterestAlert} title={t("흥미도 점수 변화 알림(제안 토스트) 켜고 끄기")}
              style={{
                flexShrink: 0, cursor: "pointer", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontWeight: 700,
                background: interestAlertOn ? "rgba(52,211,153,0.15)" : "var(--surface-2)",
                border: `1px solid ${interestAlertOn ? "rgba(52,211,153,0.4)" : "var(--border)"}`,
                color: interestAlertOn ? "#34D399" : "var(--text-muted)",
              }}>
              {interestAlertOn ? `🔔 ${t("알림 ON")}` : `🔕 ${t("알림 OFF")}`}
            </button>
          </div>
        );
      })()}

      {/* N1 — 흥미도 제안 토스트 */}
      {interestAlertOn && interestSuggestion && (
        <div style={{
          padding: "10px 14px", marginBottom: 12,
          background: interestSuggestion.type === "drop" ? "rgba(255,0,80,0.1)" : "rgba(52,211,153,0.1)",
          border: `1px solid ${interestSuggestion.type === "drop" ? "rgba(255,0,80,0.4)" : "rgba(52,211,153,0.4)"}`,
          borderRadius: 8, fontSize: 13, color: "var(--text)",
          display: "flex", alignItems: "center", gap: 10,
        }}>
          <span style={{ fontSize: 20 }}>{interestSuggestion.type === "drop" ? "📉" : "📈"}</span>
          <span style={{ flex: 1 }}>{interestSuggestion.message}</span>
          <button onClick={() => setInterestSuggestion(null)}
            style={{ background: "none", border: "none", color: "var(--text-muted)", fontSize: 18, cursor: "pointer" }}>×</button>
        </div>
      )}

      {/* AP7 — 앵커 리그 배지 */}
      {isConnected && anchorBadge && (anchorBadge.classType != null || anchorBadge.leagueTier || anchorBadge.currentRank != null) && (() => {
        const tier = anchorBadge.leagueTier ?? "";
        const tierColor = tier.includes("S") || tier.startsWith("A") ? "#FFD700"
                       : tier.startsWith("B") ? "#A78BFA"
                       : tier.startsWith("C") ? "#00F2EA"
                       : "#94A3B8";
        const pct = anchorBadge.percentile;
        const rank = anchorBadge.currentRank;
        const score = anchorBadge.currentScore;
        const hasMetric = (rank != null && rank > 0) || pct != null || (score != null && score > 0);
        const Metric = ({ value, label, color }: { value: string; label: string; color?: string }): JSX.Element => (
          <div style={{ display: "flex", flexDirection: "column", lineHeight: 1.15 }}>
            <span style={{ fontSize: 19, fontWeight: 800, color: color ?? "var(--text)", fontFamily: "'Bebas Neue', sans-serif", letterSpacing: "0.02em" }}>{value}</span>
            <span style={{ fontSize: 10, color: "var(--text-dim)", letterSpacing: "0.04em" }}>{label}</span>
          </div>
        );
        return (
          <div style={{
            display: "flex", alignItems: "center", gap: 16,
            background: `linear-gradient(135deg, ${tierColor}14, var(--surface) 55%)`,
            border: `1px solid ${tierColor}40`,
            borderRadius: 14, padding: "14px 18px", marginBottom: 16,
            boxShadow: `0 4px 22px ${tierColor}1f, inset 0 1px 0 ${tierColor}22`,
          }}>
            {/* tier 엠블럼 — 그라데이션 링 */}
            <div style={{
              width: 52, height: 52, borderRadius: "50%", flexShrink: 0,
              display: "grid", placeItems: "center",
              background: `conic-gradient(from 140deg, ${tierColor}, ${tierColor}44, ${tierColor})`,
              boxShadow: `0 0 14px ${tierColor}55`,
            }}>
              <div style={{
                width: 44, height: 44, borderRadius: "50%", background: "var(--surface)",
                display: "grid", placeItems: "center",
                fontFamily: "'Bebas Neue', sans-serif", fontSize: 19, fontWeight: 800,
                color: tierColor, letterSpacing: "0.02em",
              }}>{tier || "—"}</div>
            </div>
            {/* 정보 */}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: tierColor, letterSpacing: "0.1em", textTransform: "uppercase" }}>League</span>
                {anchorBadge.classType != null && (
                  <span style={{ fontSize: 10, color: "var(--text-muted)" }}>Class {anchorBadge.classType}</span>
                )}
                {anchorBadge.fetchedAt && (
                  <span style={{ fontSize: 10, color: "var(--text-dim)", marginLeft: "auto" }}>
                    {new Date(anchorBadge.fetchedAt).toLocaleTimeString("ko-KR")} 기준
                  </span>
                )}
              </div>
              {hasMetric ? (
                <div style={{ display: "flex", gap: 22, alignItems: "baseline", flexWrap: "wrap" }}>
                  {rank != null && rank > 0 && <Metric value={`#${rank}`} label={t("오늘 순위")} color="#FFD200" />}
                  {pct != null && <Metric value={`상위 ${pct}%`} label={t("백분위")} color={tierColor} />}
                  {score != null && score > 0 && <Metric value={score.toLocaleString()} label={t("점수")} />}
                </div>
              ) : (
                <div style={{ fontSize: 11, color: "var(--text-dim)" }}>{t("리그 데이터 수집 중…")}</div>
              )}
            </div>
          </div>
        );
      })()}

      {/* 연결 폼 */}
      {!isConnected && (
        <div style={{
          background: "var(--surface)", border: "1px solid var(--border)",
          borderRadius: 10, padding: "20px 24px", marginBottom: 20,
        }}>
          <label style={{ fontSize: 13, fontWeight: 600, display: "block", marginBottom: 4 }}>
            {t("TikTok 사용자 이름")}
          </label>
          <div style={{ fontSize: 11, marginBottom: 8, padding: "4px 8px", borderRadius: 5, background: "rgba(251,191,36,0.1)", border: "1px solid rgba(251,191,36,0.3)", color: "#FBBF24", fontWeight: 600 }}>
            {t("⚠ @ 없이 아이디만 입력 (예: tiktoklive123)")} &nbsp;·&nbsp; <span style={{ color: "#94A3B8", fontWeight: 500 }}>{t("*라이브 스타트 후에 연결*")}</span>
          </div>
          {/* 연결 유도 — 입력창 바로 위에서 아래(입력창)를 가리킨다.
              예전엔 통계 카드 밑에 있어 한참 떨어진 곳을 가리켰다. */}
          {!connectedOnce && (
            <div style={{ marginBottom: 10, display: "inline-block" }}>
              <div
                className="connect-nudge"
                style={{
                  position: "relative",
                  display: "inline-flex", alignItems: "center", gap: 7,
                  padding: "10px 16px", borderRadius: 10,
                  background: "linear-gradient(135deg, #00C2BC, #00F2EA)",
                  color: "#00201F", fontSize: 13.5, fontWeight: 800,
                }}
              >
                <span style={{ fontSize: 15 }}>👇</span>
                {t("라이브를 시작한 뒤 아래에 아이디를 입력해 연결하세요.")}
                <span
                  style={{
                    position: "absolute", left: 22, bottom: -7,
                    width: 14, height: 14, background: "#00E0D9",
                    transform: "rotate(45deg)", borderRadius: 2,
                  }}
                />
              </div>
            </div>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <div ref={dropdownRef} style={{ flex: 1, position: "relative" }}>
              <input
                type="text"
                placeholder={t("username (@제외)")}
                value={inputUsername}
                onChange={(e) => setInputUsername(e.target.value)}
                onFocus={() => { if (recentUsernames.length > 0) setShowDropdown(true); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { setShowDropdown(false); void handleConnect(); }
                  if (e.key === "Escape") setShowDropdown(false);
                }}
                disabled={isBusy}
                style={{
                  width: "100%", background: "var(--surface-2)",
                  border: "1px solid var(--border)", borderRadius: 7,
                  padding: "10px 14px", color: "var(--text)",
                  fontSize: 14, outline: "none", boxSizing: "border-box",
                  opacity: isBusy ? 0.5 : 1,
                }}
              />
              {showDropdown && recentUsernames.length > 0 && (
                <div style={{
                  position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0,
                  background: "var(--surface)", border: "1px solid var(--border)",
                  borderRadius: 7, overflow: "hidden", zIndex: 100,
                  boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
                }}>
                  <div style={{ padding: "6px 10px 4px", fontSize: 10, color: "var(--text-dim)", fontWeight: 700, letterSpacing: 0.5 }}>
                    {t("최근 연결")}
                  </div>
                  {recentUsernames.map((u) => (
                    <div
                      key={u}
                      style={{
                        display: "flex", alignItems: "center",
                        borderTop: "1px solid rgba(255,255,255,0.05)",
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(0,242,234,0.08)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
                    >
                      <button
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setInputUsername(u);
                          setShowDropdown(false);
                        }}
                        style={{
                          display: "flex", alignItems: "center", gap: 8, flex: 1,
                          padding: "8px 12px", background: "transparent",
                          border: "none", color: "var(--text)", fontSize: 13,
                          cursor: "pointer", textAlign: "left",
                        }}
                      >
                        <span style={{ color: "var(--text-muted)", fontSize: 12 }}>@</span>
                        {u}
                      </button>
                      <button
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          removeRecentUsername(u);
                        }}
                        title={t("삭제")}
                        style={{
                          padding: "8px 10px", background: "transparent", border: "none",
                          color: "var(--text-dim)", fontSize: 14, cursor: "pointer",
                          flexShrink: 0, lineHeight: 1,
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.color = "#FF4466"; }}
                        onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-dim)"; }}
                      >×</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <button
              onClick={() => void handleConnect()}
              disabled={isBusy || !inputUsername.trim()}
              style={{
                padding: "10px 24px",
                background: isBusy || !inputUsername.trim() ? "rgba(0,242,234,0.12)" : "var(--primary)",
                color: isBusy || !inputUsername.trim() ? "rgba(0,242,234,0.4)" : "#000",
                border: "none", borderRadius: 7,
                fontWeight: 700, cursor: isBusy || !inputUsername.trim() ? "not-allowed" : "pointer",
                fontSize: 14, minWidth: 80,
              }}
            >
              {!isBusy && !sessionReady && <span style={{ fontSize: 12, marginRight: 4 }}>🔒</span>}
              {isBusy ? t("연결 중...") : t("연결")}
            </button>
          </div>

          {/* 자동 라이브 감시 (백그라운드 — 앱이 항상 감지해 자동 연결) */}
          <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-muted)" }}>
            <span style={{ color: "#34D399" }}>●</span>
            <span>{t("라이브 시작을 자동 감지해 연결합니다. (한 번 연결하면 다음부터 자동)")}</span>
          </div>

          {/* TikTok 로그인 */}
          <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 10 }}>
            <button
              onClick={() => void handleTikTokLogin()}
              disabled={loginBusy}
              style={{
                padding: "8px 18px", borderRadius: 7, fontSize: 13, fontWeight: 700,
                background: sessionReady ? "rgba(52,211,153,0.12)" : "rgba(255,0,80,0.1)",
                border: `1px solid ${sessionReady ? "rgba(52,211,153,0.35)" : "rgba(255,0,80,0.3)"}`,
                color: sessionReady ? "#34D399" : "var(--secondary)",
                cursor: loginBusy ? "not-allowed" : "pointer",
                flexShrink: 0,
              }}
            >
              {loginBusy ? t("로그인 중...") : sessionReady ? `✓ ${t("TikTok 로그인됨")}` : t("TikTok 로그인")}
            </button>
            <span style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.5 }}>
              {sessionReady
                ? t("세션 저장됨. 만료 시 재로그인.")
                : t("TikTok API 정책 변경으로 로그인 필수.")}
            </span>
          </div>


          {errorMsg && (
            <div style={{
              marginTop: 10, padding: "8px 12px",
              background: "rgba(255,0,80,0.08)",
              border: "1px solid rgba(255,0,80,0.2)",
              borderRadius: 6, fontSize: 12, color: "var(--secondary)",
            }}>
              {errorMsg}
            </div>
          )}
        </div>
      )}

      {/* 유튜브·치지직 — TikTok 연결과 따로 붙는다(TikTok 연결 여부와 상관없이 늘 보인다). */}
      <ExternalQuickConnect />

      {/* Dev panel */}
      {process.env.NODE_ENV !== "production" && (
        <div
          style={{
            background: "var(--surface-2)",
            border: "1px solid rgba(255,0,80,0.18)",
            borderRadius: "var(--radius)",
            padding: "16px 20px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <span
              style={{
                fontSize: 9,
                fontWeight: 700,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                background: "rgba(255,0,80,0.15)",
                color: "var(--secondary)",
                borderRadius: 4,
                padding: "2px 7px",
              }}
            >
              DEV
            </span>
            <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-muted)" }}>{t("테스트 패널")}</span>
          </div>
          <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
            {MOCK_TYPES.map(({ type, label, color }) => (
              <button
                key={type}
                onClick={() => sendMock(type)}
                style={{
                  padding: "6px 13px",
                  background: `${color}18`,
                  border: `1px solid ${color}33`,
                  borderRadius: "var(--radius-sm)",
                  color,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 600,
                  transition: "background 0.15s, box-shadow 0.15s",
                  fontFamily: "var(--font)",
                }}
                onMouseEnter={(e) => { const el = e.currentTarget; el.style.background = `${color}28`; el.style.boxShadow = `0 0 8px ${color}33`; }}
                onMouseLeave={(e) => { const el = e.currentTarget; el.style.background = `${color}18`; el.style.boxShadow = "none"; }}
              >
                {t(label)}
              </button>
            ))}
            <button
              onClick={() => void sendStress()}
              style={{
                padding: "6px 13px",
                background: "rgba(255,0,80,0.12)",
                border: "1px solid rgba(255,0,80,0.28)",
                borderRadius: "var(--radius-sm)",
                color: "var(--secondary)",
                cursor: "pointer",
                fontSize: 12,
                fontWeight: 600,
                fontFamily: "var(--font)",
                transition: "background 0.15s",
              }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "rgba(255,0,80,0.2)"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "rgba(255,0,80,0.12)"; }}
            >
              {t("스트레스")} ×100
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
