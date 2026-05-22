import React, { useState, useEffect, useRef, useCallback } from "react";
import { useLiveStore, type TikLiveStatus } from "../stores/liveStore";

type TikkeWindow = {
  tikke?: {
    live?: {
      connect: (u: string) => Promise<{ ok?: boolean; error?: string }>;
      disconnect: () => Promise<void>;
    };
    tiktokLogin?: () => Promise<{ sessionId?: string; error?: string }>;
    settings?: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
    };
  };
};

const STATUS_LABEL: Record<TikLiveStatus, string> = {
  idle: "대기 중",
  connecting: "연결 중...",
  connected: "라이브 수신 중",
  disconnected: "연결 끊김",
  error: "오류",
};

const STATUS_COLOR: Record<TikLiveStatus, string> = {
  idle: "var(--text-muted)",
  connecting: "#FBBF24",
  connected: "#34D399",
  disconnected: "var(--text-muted)",
  error: "var(--secondary)",
};

export function Connection(): React.ReactElement {
  const { status, username, error, setStatus, setUsername } = useLiveStore();
  const [input, setInput] = useState("");
  const [sessionReady, setSessionReady] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [autoConnect, setAutoConnect] = useState(false);
  const [autoConnectIntervalMs, setAutoConnectIntervalMs] = useState(30000);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isConnectedRef = useRef(false);

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.settings?.get("lastConnectedUsername").then((v) => {
      if (v && typeof v === "string" && v.trim()) setInput(v);
    }).catch(() => {});
    tikke?.settings?.get("tiktokSessionId").then((v) => {
      if (v && typeof v === "string" && v.trim()) setSessionReady(true);
    }).catch(() => {});
    tikke?.settings?.get("autoConnect").then((v) => {
      if (v === true) setAutoConnect(true);
    }).catch(() => {});
    tikke?.settings?.get("autoConnectIntervalMs").then((v) => {
      if (typeof v === "number" && v > 0) setAutoConnectIntervalMs(v);
    }).catch(() => {});
  }, []);

  // status 변화 추적
  useEffect(() => {
    isConnectedRef.current = status === "connected";
  }, [status]);

  async function handleTikTokLogin(): Promise<void> {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.tiktokLogin) return;
    setLoginBusy(true);
    setConnectError(null);
    const result = await tikke.tiktokLogin();
    setLoginBusy(false);
    if (result.sessionId) {
      setSessionReady(true);
    } else {
      setConnectError(result.error ?? "로그인에 실패했습니다.");
    }
  }

  const isConnected = status === "connected";
  const isBusy = status === "connecting";

  async function handleConnect(): Promise<void> {
    const u = input.trim().replace(/^@/, "");
    if (!u) return;
    setConnectError(null);
    setStatus("connecting");
    setUsername(u);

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
      void tikke.settings?.set("lastConnectedUsername", u);
    }
  }

  async function handleDisconnect(): Promise<void> {
    const tikke = (window as unknown as TikkeWindow).tikke;
    await tikke?.live?.disconnect();
  }

  // 자동연결 폴링
  const tryAutoConnect = useCallback(async () => {
    if (isConnectedRef.current) return;
    const u = input.trim().replace(/^@/, "");
    if (!u) return;
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.live) return;
    setStatus("connecting");
    setUsername(u);
    setConnectError(null);
    const result = await tikke.live.connect(u);
    if (result.error) {
      // 라이브 중이 아님 — 조용히 대기 상태로 복귀
      setStatus("idle");
      setUsername(null);
    } else {
      void tikke.settings?.set("lastConnectedUsername", u);
    }
  }, [input, setStatus, setUsername]);

  useEffect(() => {
    if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null; }
    if (!autoConnect || !input.trim()) return;
    // 연결 안 된 상태면 즉시 1회 시도 후 인터벌 시작
    if (!isConnectedRef.current) void tryAutoConnect();
    pollingRef.current = setInterval(() => {
      if (!isConnectedRef.current) void tryAutoConnect();
    }, autoConnectIntervalMs);
    return () => { if (pollingRef.current) clearInterval(pollingRef.current); };
  }, [autoConnect, autoConnectIntervalMs, input, tryAutoConnect]);

  return (
    <div style={{ padding: 24, flex: 1, overflowY: "auto" }}>
      <h1 style={{ fontSize: 20, fontWeight: 700, marginBottom: 6 }}>TikTok 연결</h1>
      <p style={{ color: "var(--text-muted)", fontSize: 13, marginBottom: 24 }}>
        TikTok LIVE 방송 중인 채널의 사용자 이름을 입력하세요.
      </p>

      {/* Status card */}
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
          background: STATUS_COLOR[status],
          flexShrink: 0,
          boxShadow: isConnected ? "0 0 8px #34D399" : "none",
          transition: "all 0.3s",
        }} />
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 600, fontSize: 14, color: STATUS_COLOR[status] }}>
            {STATUS_LABEL[status]}
          </div>
          {isConnected && username && (
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
              @{username}
            </div>
          )}
        </div>
        {isConnected && (
          <button onClick={() => void handleDisconnect()} style={{
            padding: "7px 18px",
            background: "rgba(255,0,80,0.1)",
            color: "var(--secondary)",
            border: "1px solid rgba(255,0,80,0.25)",
            borderRadius: 7,
            fontWeight: 700,
            cursor: "pointer",
            fontSize: 13,
          }}>
            연결 끊기
          </button>
        )}
      </div>

      {/* Connect form */}
      {!isConnected && (
        <div style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          padding: "20px 24px",
          marginBottom: 20,
        }}>
          <label style={{ fontSize: 13, fontWeight: 600, display: "block", marginBottom: 4 }}>
            TikTok 사용자 이름
          </label>
          <div style={{ fontSize: 11, marginBottom: 8, padding: "4px 8px", borderRadius: 5, background: "rgba(251,191,36,0.1)", border: "1px solid rgba(251,191,36,0.3)", color: "#FBBF24", fontWeight: 600 }}>
            ⚠ @ 없이 아이디만 입력하세요 (예: tiktoklive123) &nbsp;·&nbsp; <span style={{ color: "#94A3B8", fontWeight: 500 }}>*라이브 스타트 후에 연결*</span>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="text"
              placeholder="username (@제외)"
              value={input}
              onChange={(e) => {
                const v = e.target.value;
                setInput(v);
                void (window as unknown as TikkeWindow).tikke?.settings?.set("lastConnectedUsername", v);
              }}
              onKeyDown={(e) => { if (e.key === "Enter") void handleConnect(); }}
              disabled={isBusy}
              style={{
                flex: 1,
                background: "var(--surface-2)",
                border: "1px solid var(--border)",
                borderRadius: 7,
                padding: "10px 14px",
                color: "var(--text)",
                fontSize: 14,
                outline: "none",
                opacity: isBusy ? 0.5 : 1,
              }}
            />
            <button
              onClick={() => void handleConnect()}
              disabled={isBusy || !input.trim()}
              style={{
                padding: "10px 24px",
                background: isBusy || !input.trim() ? "rgba(0,242,234,0.12)" : "var(--primary)",
                color: isBusy || !input.trim() ? "rgba(0,242,234,0.4)" : "#000",
                border: "none",
                borderRadius: 7,
                fontWeight: 700,
                cursor: isBusy || !input.trim() ? "not-allowed" : "pointer",
                fontSize: 14,
                minWidth: 80,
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
            </label>
            {autoConnect && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-muted)" }}>
                <span>폴링 간격</span>
                <select
                  value={autoConnectIntervalMs}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setAutoConnectIntervalMs(v);
                    void (window as unknown as TikkeWindow).tikke?.settings?.set("autoConnectIntervalMs", v);
                  }}
                  style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "2px 6px", color: "var(--text)", fontSize: 12, cursor: "pointer" }}
                >
                  <option value={10000}>10초</option>
                  <option value={30000}>30초</option>
                  <option value={60000}>1분</option>
                  <option value={120000}>2분</option>
                  <option value={300000}>5분</option>
                </select>
                {autoConnect && !isConnectedRef.current && (
                  <span style={{ color: "#FFC857", fontSize: 11 }}>● 라이브 감지 중...</span>
                )}
              </div>
            )}
          </div>

          {/* TikTok 로그인 — sessionId 자동 획득 */}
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
                ? "세션이 저장되어 있습니다. 재로그인은 세션 만료 시에만 필요합니다."
                : "TikTok API 정책 변경으로 로그인 필수. 버튼을 눌러 로그인하세요."}
            </span>
          </div>

          {(connectError ?? (status === "error" && error)) && (
            <div style={{
              marginTop: 10,
              padding: "8px 12px",
              background: "rgba(255,0,80,0.08)",
              border: "1px solid rgba(255,0,80,0.2)",
              borderRadius: 6,
              fontSize: 12,
              color: "var(--secondary)",
            }}>
              {connectError ?? error}
            </div>
          )}
        </div>
      )}

      {/* Help */}
      <div style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 10,
        padding: "16px 20px",
      }}>
        <h3 style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>연결 방법</h3>
        {[
          ["1", "TikTok 앱 또는 웹에서 라이브 중인 채널 확인"],
          ["2", "채널의 사용자 이름(@ 없이)을 입력"],
          ["3", "연결 버튼을 클릭하거나 Enter 키 입력"],
          ["4", "연결 성공 시 이벤트 로그에서 실시간 이벤트 확인 가능"],
        ].map(([num, text]) => (
          <div key={num} style={{ display: "flex", gap: 10, marginBottom: 8, alignItems: "flex-start" }}>
            <span style={{
              width: 20, height: 20, borderRadius: "50%",
              background: "rgba(0,242,234,0.12)",
              color: "var(--primary)",
              fontSize: 11, fontWeight: 700,
              display: "flex", alignItems: "center", justifyContent: "center",
              flexShrink: 0,
            }}>{num}</span>
            <span style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>{text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
