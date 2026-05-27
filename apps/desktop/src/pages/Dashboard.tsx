import React, { useState, useEffect, useRef, useCallback } from "react";
import { useEventStore } from "../stores/eventStore";
import { useLiveStore } from "../stores/liveStore";
import type { TikkeEvent } from "@tikke/shared";
import type { TikLiveStatus } from "../stores/liveStore";

type TikkeWindow = {
  tikke?: {
    events?: { mock: (e: TikkeEvent) => Promise<void> };
    live?: {
      connect: (username: string) => Promise<{ ok?: boolean; error?: string }>;
      disconnect: () => Promise<void>;
    };
    tiktokLogin?: () => Promise<{ sessionId?: string; error?: string }>;
    settings?: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    app?: { getVersion: () => Promise<string> };
    cloudOverlay?: {
      setRoomKey: (k: string) => Promise<void>;
      getRoomKey: () => Promise<string>;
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
  { type: "chat" as const,   label: "채팅",   color: "var(--primary)" },
  { type: "gift" as const,   label: "선물",   color: "var(--secondary)" },
  { type: "like" as const,   label: "좋아요", color: "#FF6B9D" },
  { type: "follow" as const, label: "팔로우", color: "#A78BFA" },
  { type: "member" as const, label: "입장",   color: "#60A5FA" },
];

export function Dashboard(): React.ReactElement {
  const events = useEventStore((s) => s.events);
  const { status, username: connectedUsername, error: liveError, setStatus, setUsername } = useLiveStore();
  const [inputUsername, setInputUsername] = useState("");
  const [connectError, setConnectError] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState("");
  const [sessionReady, setSessionReady] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [autoConnect, setAutoConnect] = useState(false);
  const [recentUsernames, setRecentUsernames] = useState<string[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [keyResetDone, setKeyResetDone] = useState(false);
  const autoConnectIntervalMs = 5000;
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isConnectedRef = useRef(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { isConnectedRef.current = status === "connected"; }, [status]);

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.app?.getVersion().then((v) => setAppVersion(v));
    tikke?.settings?.get("tiktokSessionId").then((v) => {
      if (v && typeof v === "string" && v.trim()) setSessionReady(true);
    }).catch(() => {});
    tikke?.settings?.get("autoConnect").then((v) => {
      if (v === true) setAutoConnect(true);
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
    if (result.sessionId) setSessionReady(true);
    else setConnectError(result.error ?? "로그인 실패");
  }

  const isConnected = status === "connected";

  // G7 — 신규 선물 발견 토스트
  const [newGiftToast, setNewGiftToast] = useState<{ giftId: number; name: string; diamond: number; picUrl?: string } | null>(null);
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.gifts?.onNewGiftDiscovered) return;
    const unsub = tikke.gifts.onNewGiftDiscovered((asset) => {
      setNewGiftToast(asset);
      setTimeout(() => setNewGiftToast((c) => (c?.giftId === asset.giftId ? null : c)), 6000);
    });
    return unsub;
  }, []);

  // N1 — 흥미도 점수
  const [interestSample, setInterestSample] = useState<InterestSample | null>(null);
  const [interestHistory, setInterestHistory] = useState<InterestSample[]>([]);
  const [interestSuggestion, setInterestSuggestion] = useState<{ type: "drop" | "peak"; score: number; message: string; ts: number } | null>(null);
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
    const unsubSugg = tikke.interest.onSuggestion((s) => {
      setInterestSuggestion({ ...s, ts: Date.now() });
      setTimeout(() => setInterestSuggestion((c) => (c && Date.now() - c.ts > 30000 ? null : c)), 31000);
    });
    return () => { unsubSample?.(); unsubSugg?.(); };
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
    setConnectError(null);
    setStatus("connecting");
    setUsername(u.replace(/^@/, ""));
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.live) {
      setConnectError("live API를 찾을 수 없습니다.");
      setStatus("error", "live API 없음");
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

  const tryAutoConnect = useCallback(async () => {
    if (isConnectedRef.current) return;
    const u = inputUsername.trim().replace(/^@/, "");
    if (!u) return;
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.live) return;
    setStatus("connecting");
    setUsername(u);
    setConnectError(null);
    const result = await tikke.live.connect(u);
    if (result.error) {
      setStatus("idle");
      setUsername(null);
    } else {
      void tikke.settings?.set("lastConnectedUsername", u);
      addRecentUsername(u);
    }
  }, [inputUsername, setStatus, setUsername]);

  useEffect(() => {
    if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null; }
    if (!autoConnect || !inputUsername.trim()) return;
    if (!isConnectedRef.current) void tryAutoConnect();
    pollingRef.current = setInterval(() => {
      if (!isConnectedRef.current) void tryAutoConnect();
    }, autoConnectIntervalMs);
    return () => { if (pollingRef.current) clearInterval(pollingRef.current); };
  }, [autoConnect, autoConnectIntervalMs, inputUsername, tryAutoConnect]);

  function sendMock(type: TikkeEvent["type"]): void {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.events?.mock(makeMockEvent(type));
  }

  async function handleResetRoomKey(): Promise<void> {
    if (!window.confirm("오버레이 방 키를 새로 생성합니다.\nTikTok LIVE Studio의 모든 오버레이 URL을 교체해야 합니다.\n계속할까요?")) return;
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    const newKey = Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
    const tikke = (window as unknown as TikkeWindow).tikke;
    await tikke?.cloudOverlay?.setRoomKey(newKey);
    setKeyResetDone(true);
    setTimeout(() => setKeyResetDone(false), 3000);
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

      {/* G7 신규 선물 토스트 */}
      {newGiftToast && (
        <div style={{
          position: "fixed", top: 20, right: 20, zIndex: 1000,
          display: "flex", alignItems: "center", gap: 12,
          padding: "12px 16px",
          background: "linear-gradient(135deg, rgba(255,210,0,0.18), rgba(255,80,200,0.12))",
          border: "1px solid rgba(255,210,0,0.5)", borderRadius: 10,
          boxShadow: "0 4px 24px rgba(0,0,0,0.4)",
          animation: "fadeIn 0.3s ease",
          minWidth: 280,
        }}>
          {newGiftToast.picUrl
            ? <img src={newGiftToast.picUrl} alt="" style={{ width: 40, height: 40, borderRadius: 6, objectFit: "contain" }} />
            : <div style={{ fontSize: 30 }}>🎁</div>}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 11, color: "#FFD200", fontWeight: 700, letterSpacing: "0.1em", marginBottom: 2 }}>🆕 신규 선물 발견</div>
            <div style={{ fontSize: 14, fontWeight: 700, color: "#fff" }}>{newGiftToast.name}</div>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.7)" }}>{newGiftToast.diamond}💎 · 카탈로그 자동 추가됨</div>
          </div>
          <button onClick={() => setNewGiftToast(null)}
            style={{ background: "none", border: "none", color: "rgba(255,255,255,0.6)", fontSize: 18, cursor: "pointer" }}>×</button>
        </div>
      )}

      {/* Page header */}
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.5, marginBottom: 4 }}>대시보드</h1>
        <p style={{ color: "var(--text-muted)", fontSize: 12 }}>
          Tikke {appVersion ? `v${appVersion}` : ""} — TikTok LIVE 방송 툴킷
        </p>
      </div>

      {/* Stats */}
      <div style={{ display: "flex", gap: 10, marginBottom: 20, flexWrap: "wrap" }}>
        <StatCard label="채팅"   value={chatCount}   color="var(--primary)"  icon="✦" />
        <StatCard label="선물"   value={giftCount}   color="var(--secondary)" icon="◈" />
        <StatCard label="팔로우" value={followCount} color="#A78BFA"          icon="+" />
        <StatCard label="좋아요" value={likeCount}   color="#FF6B9D"          icon="♥" />
      </div>

      {/* 오버레이 문제 해결 */}
      <div style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 10,
        padding: "16px 20px",
        marginBottom: 20,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
      }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>🔄 오버레이 이벤트 겹침 문제</div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.6 }}>
            다른 스트리머 오버레이에 내 방 이벤트가 나타나거나, 남의 데이터가 내 오버레이에 보이면 방 키를 재생성하세요.<br />
            생성 후 TikTok LIVE Studio의 모든 오버레이 URL을 새 URL로 교체해야 합니다.
          </div>
        </div>
        <button
          onClick={() => void handleResetRoomKey()}
          style={{
            flexShrink: 0,
            padding: "8px 16px",
            background: keyResetDone ? "rgba(52,211,153,0.12)" : "rgba(255,0,80,0.08)",
            border: `1px solid ${keyResetDone ? "rgba(52,211,153,0.4)" : "rgba(255,0,80,0.25)"}`,
            borderRadius: 8,
            color: keyResetDone ? "#34D399" : "#FF0050",
            fontSize: 12,
            fontWeight: 700,
            cursor: "pointer",
            whiteSpace: "nowrap",
            transition: "all 0.2s",
          }}
        >
          {keyResetDone ? "✓ 새 키 생성됨" : "새 방 키 생성"}
        </button>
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
            {STATUS_LABEL[status]}
          </div>
          {isConnected && connectedUsername && (
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
              @{connectedUsername}
            </div>
          )}
        </div>
        {cloudHealth && cloudHealth.status !== "idle" && (() => {
          const meta = cloudHealth.status === "ok" ? { c: "#34D399", t: "오버레이 OK" }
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
            연결 끊기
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
                <span style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 600, letterSpacing: "0.1em" }}>흥미도</span>
                <span style={{ fontSize: 24, fontWeight: 800, color, fontFamily: "'Bebas Neue', sans-serif", letterSpacing: "0.05em" }}>{score}</span>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>/ 100</span>
              </div>
              <div style={{ display: "flex", gap: 12, fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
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
          </div>
        );
      })()}

      {/* N1 — 흥미도 제안 토스트 */}
      {interestSuggestion && (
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
        return (
          <div style={{
            display: "flex", alignItems: "center", gap: 12,
            background: "var(--surface)", border: `1px solid ${tierColor}55`,
            borderRadius: 10, padding: "12px 18px", marginBottom: 16,
            boxShadow: `0 0 16px ${tierColor}22`,
          }}>
            <div style={{ fontSize: 24 }}>🏆</div>
            <div style={{ flex: 1, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              {tier && (
                <div style={{
                  padding: "5px 14px", borderRadius: 14, fontWeight: 800, fontSize: 14,
                  background: `${tierColor}22`, color: tierColor, border: `1px solid ${tierColor}55`,
                  fontFamily: "'Bebas Neue', sans-serif", letterSpacing: "0.05em",
                }}>{tier}</div>
              )}
              {anchorBadge.classType != null && (
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  Class <strong style={{ color: "var(--text)" }}>{anchorBadge.classType}</strong>
                </div>
              )}
              {rank != null && rank > 0 && (
                <div style={{ fontSize: 12, color: "var(--text)" }}>
                  <strong style={{ color: "#FFD200" }}>#{rank}</strong> <span style={{ color: "var(--text-muted)" }}>오늘 순위</span>
                </div>
              )}
              {pct != null && (
                <div style={{ fontSize: 12, color: "var(--text)" }}>
                  상위 <strong style={{ color: tierColor }}>{pct}%</strong>
                </div>
              )}
              {score != null && score > 0 && (
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  점수 <strong style={{ color: "var(--text)" }}>{score.toLocaleString()}</strong>
                </div>
              )}
              {anchorBadge.fetchedAt && (
                <div style={{ fontSize: 10, color: "var(--text-dim)", marginLeft: "auto" }}>
                  {new Date(anchorBadge.fetchedAt).toLocaleTimeString("ko-KR")} 기준
                </div>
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
            TikTok 사용자 이름
          </label>
          <div style={{ fontSize: 11, marginBottom: 8, padding: "4px 8px", borderRadius: 5, background: "rgba(251,191,36,0.1)", border: "1px solid rgba(251,191,36,0.3)", color: "#FBBF24", fontWeight: 600 }}>
            ⚠ @ 없이 아이디만 입력 (예: tiktoklive123) &nbsp;·&nbsp; <span style={{ color: "#94A3B8", fontWeight: 500 }}>*라이브 스타트 후에 연결*</span>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <div ref={dropdownRef} style={{ flex: 1, position: "relative" }}>
              <input
                type="text"
                placeholder="username (@제외)"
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
                    최근 연결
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
                        title="삭제"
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
              {isBusy ? "연결 중..." : "연결"}
            </button>
          </div>

          {/* 자동연결 */}
          <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 13, userSelect: "none" }}>
              <input
                type="checkbox"
                checked={autoConnect}
                onChange={(e) => {
                  const v = e.target.checked;
                  setAutoConnect(v);
                  void (window as unknown as TikkeWindow).tikke?.settings?.set("autoConnect", v);
                }}
                style={{ accentColor: "var(--primary)", width: 15, height: 15, cursor: "pointer" }}
              />
              <span style={{ color: autoConnect ? "var(--primary)" : "var(--text-muted)", fontWeight: 600 }}>
                자동연결
              </span>
              <span style={{ fontSize: 11, color: "var(--text-dim)", fontWeight: 400 }}>
                라이브 인식 되면 다음 부터 자동연결
              </span>
            </label>
            {autoConnect && !isConnectedRef.current && (
              <span style={{ color: "#FFC857", fontSize: 11 }}>● 라이브 감지 중...</span>
            )}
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
              {loginBusy ? "로그인 중..." : sessionReady ? "✓ TikTok 로그인됨" : "TikTok 로그인"}
            </button>
            <span style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.5 }}>
              {sessionReady
                ? "세션 저장됨. 만료 시 재로그인."
                : "TikTok API 정책 변경으로 로그인 필수."}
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
            <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-muted)" }}>테스트 패널</span>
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
                {label}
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
              스트레스 ×100
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
