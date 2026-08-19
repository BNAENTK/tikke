import React, { useState, useEffect } from "react";
import { TIKTOK_SESSION_EVENT, bypassTikTokGate } from "../hooks/useTikTokSession";
import { t, useLang } from "../i18n";
import { useLiveStore, type TikLiveStatus } from "../stores/liveStore";

type TikkeWindow = {
  tikke?: {
    live?: {
      connect: (u: string) => Promise<{ ok?: boolean; error?: string }>;
      disconnect: () => Promise<void>;
    };
    tiktokLogin?: () => Promise<{ sessionId?: string; error?: string }>;
    tiktokSessionStatus?: () => Promise<{ valid: boolean; reason?: string }>;
    settings?: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
    };
  };
};

// 값은 번역 키(한국어 원문) — 모듈 상수라 여기서 t() 를 부르면 언어 전환을 못 따라온다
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
  useLang();
  const { status, username, error, setStatus, setUsername } = useLiveStore();
  const [input, setInput] = useState("");
  const [sessionReady, setSessionReady] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [signKey, setSignKey] = useState("");
  const [signKeySaved, setSignKeySaved] = useState(false);
  // 운영자 전용 — 서버 수집 세션 자동 갱신 시크릿. 비어 있으면 아무것도 전송하지 않는다.
  const [rankSecret, setRankSecret] = useState("");
  const [rankSecretSaved, setRankSecretSaved] = useState(false);
  // 세션 없이 연결을 누르면 뜨는 안내. 로그인에 성공하면 곧바로 연결까지 이어 준다.
  const [showLoginGate, setShowLoginGate] = useState(false);
  // 다른 탭으로 가려다 막힌 순간 말풍선을 흔들어 시선을 끈다
  const [nudge, setNudge] = useState(false);
  // 첫 연결 전에만 유도한다 — 이미 연결해 본 사용자에게는 잔소리가 된다.
  const [connectedOnce, setConnectedOnce] = useState(true);
  useEffect(() => {
    const api = (window as unknown as { tikke?: { settings?: { get: (k: string) => Promise<unknown> } } }).tikke?.settings;
    void api?.get("tiktokConnectedOnce").then((v) => setConnectedOnce(v === true)).catch(() => {});
  }, [status]);
  // dev 빌드 전용 — 로그인 게이트 원격 스위치. 권한은 워커가 판정하므로 UI 노출은 사고 방지용이다.
  const [gateFlag, setGateFlag] = useState<boolean | null>(null);
  const [gateBusy, setGateBusy] = useState(false);
  const [gateMsg, setGateMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const api = (window as unknown as { tikke?: { flags?: { get: () => Promise<{ tiktokGate: boolean }> } } }).tikke?.flags;
    void api?.get().then((f) => setGateFlag(f.tiktokGate)).catch(() => {});
  }, []);

  async function toggleGate(next: boolean): Promise<void> {
    const api = (window as unknown as { tikke?: { flags?: { set: (k: "tiktokGate", on: boolean) => Promise<{ ok: boolean; error?: string }> } } }).tikke?.flags;
    if (!api) return;
    setGateBusy(true);
    setGateMsg(null);
    const r = await api.set("tiktokGate", next);
    setGateBusy(false);
    if (r.ok) { setGateFlag(next); setGateMsg(next ? "전 사용자 게이트 켬" : "전 사용자 게이트 끔 (반영 최대 1분)"); }
    else setGateMsg(r.error ?? "실패");
  }
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onNudge = (): void => {
      setNudge(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setNudge(false), 1600);
    };
    window.addEventListener(TIKTOK_SESSION_EVENT + ":nudge", onNudge);
    return () => {
      window.removeEventListener(TIKTOK_SESSION_EVENT + ":nudge", onNudge);
      if (timer) clearTimeout(timer);
    };
  }, []);

  // 세션은 이 화면 밖에서도 생긴다 — main 이 앱 시작 시 쿠키에서 늦게 채우거나, 별도 로그인 창에서
  // 돌아오는 경우다. 마운트 때 한 번만 읽으면 로그인이 끝났는데도 "로그인부터" 안내가 남는다.
  useEffect(() => {
    // 저장값은 만료돼도 남는다 — 쿠키를 보는 session-status 로 판정해야 "로그인됨" 표시가 진실이 된다.
    const sync = (): void => {
      const api = (window as unknown as { tikke?: { tiktokSessionStatus?: () => Promise<{ valid: boolean }> } }).tikke;
      void api?.tiktokSessionStatus?.()
        .then((r) => setSessionReady(r.valid === true))
        .catch(() => {});
    };
    window.addEventListener(TIKTOK_SESSION_EVENT, sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener(TIKTOK_SESSION_EVENT, sync);
      window.removeEventListener("focus", sync);
    };
  }, []);

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.settings?.get("lastConnectedUsername").then((v) => {
      if (v && typeof v === "string" && v.trim()) setInput(v);
    }).catch(() => {});
    // 만료 세션을 "로그인됨" 으로 표시하지 않도록 쿠키 기준으로 본다
    (tikke as unknown as { tiktokSessionStatus?: () => Promise<{ valid: boolean }> })?.tiktokSessionStatus?.()
      .then((r) => setSessionReady(r.valid === true)).catch(() => {});
    tikke?.settings?.get("tiktokSignApiKey").then((v) => {
      if (v && typeof v === "string" && v.trim()) { setSignKey(v); setSignKeySaved(true); }
    }).catch(() => {});
    tikke?.settings?.get("rankSessionSecret").then((v) => {
      if (v && typeof v === "string" && v.trim()) { setRankSecret(v); setRankSecretSaved(true); }
    }).catch(() => {});
  }, []);

  async function handleTikTokLogin(): Promise<void> {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.tiktokLogin) return;
    setLoginBusy(true);
    setConnectError(null);
    const result = await tikke.tiktokLogin();
    setLoginBusy(false);
    if (result.sessionId) {
      setSessionReady(true);
      // 사이드바 게이트가 바로 풀리도록 알린다
      window.dispatchEvent(new Event(TIKTOK_SESSION_EVENT));
      // 안내를 보고 로그인한 흐름이면 사용자가 다시 누르지 않아도 연결까지 이어 준다.
      if (showLoginGate) { setShowLoginGate(false); void handleConnect(); }
    } else {
      setConnectError(result.error ?? t("로그인에 실패했습니다."));
    }
  }

  const isConnected = status === "connected";
  const isBusy = status === "connecting";

  async function handleConnect(): Promise<void> {
    const u = input.trim().replace(/^@/, "");
    if (!u) return;
    // TikTok 세션이 없으면 연결하지 않고 로그인부터 안내한다.
    // 세션이 있어야 리그 순위·조각컷 조회가 되고(로그인 없이는 서버가 "User doesn't login" 으로
    // 빈 응답을 준다), 연결 자체도 WebSocket 승급 실패가 줄어든다.
    //
    // 잠그기 전에 설정을 **다시 읽는다**. 세션은 main 이 앱 시작 시 쿠키에서 비동기로 채우는데,
    // 이 화면은 마운트 때 한 번만 읽으므로 순서가 엇갈리면 세션이 있는데도 잠금이 뜬다.
    if (!sessionReady) {
      const fresh = await (window as unknown as TikkeWindow).tikke?.settings?.get("tiktokSessionId").catch(() => null);
      if (typeof fresh === "string" && fresh.trim()) {
        setSessionReady(true);
      } else {
        setShowLoginGate(true);
        return;
      }
    }
    // 저장값이 있어도 **만료됐을 수 있다** — 값은 남고 쿠키만 사라진다(Dashboard 와 동일 규칙).
    // 판정 실패(undefined)는 통과시킨다 — 확인 못 했다고 연결을 막으면 손해가 더 크다.
    {
      const st = await (window as unknown as TikkeWindow).tikke?.tiktokSessionStatus?.().catch(() => undefined);
      if (st && st.valid === false) { setSessionReady(false); setShowLoginGate(true); return; }
    }
    setConnectError(null);
    setStatus("connecting");
    setUsername(u);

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
      void tikke.settings?.set("lastConnectedUsername", u);
      // 게이트를 즉시 연다. 폴링(5초)만 믿으면 연결 직후 메뉴를 눌렀을 때 다시 튕긴다.
      window.dispatchEvent(new Event(TIKTOK_SESSION_EVENT));
    }
  }

  async function handleDisconnect(): Promise<void> {
    const tikke = (window as unknown as TikkeWindow).tikke;
    await tikke?.live?.disconnect();
  }

  return (
    <div style={{ padding: 24, flex: 1, overflowY: "auto" }}>
      {/* 세션 없이 연결을 눌렀을 때 뜨는 안내 */}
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
      <h1 style={{ fontSize: 20, fontWeight: 700, marginBottom: 6 }}>{t("TikTok 연결")}</h1>
      <p style={{ color: "var(--text-muted)", fontSize: 13, marginBottom: 24 }}>
        {t("TikTok LIVE 방송 중인 채널의 사용자 이름을 입력하세요.")}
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
            {t(STATUS_LABEL[status])}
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
            {t("연결 끊기")}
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
          {/* 2단계 안내 — 로그인은 끝났고 아직 연결 전이면 여기를 가리킨다 */}
          {sessionReady && !isConnected && !connectedOnce && (
            <div style={{ marginBottom: 12, position: "relative", display: "inline-block" }}>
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
                {t("TikTok 로그인 완료! 이제 라이브를 시작하고 아이디를 입력해 연결하세요.")}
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
          {/* 안전장치 — 로그인 전이든 연결 전이든, 잠긴 동안에는 항상 빠져나갈 문을 둔다.
              예전엔 1단계(로그인 전)에만 있어서 "로그인은 했는데 방송이 없어 연결을 못 하는" 사람은
              갇혔다. 연결은 라이브 중에만 되므로 그 상태가 실제로 자주 생긴다. */}
          {!isConnected && (
            <div style={{ marginBottom: 10 }}>
              <button
                onClick={() => bypassTikTokGate()}
                style={{
                  background: "none", border: "none", padding: 0,
                  color: "var(--text-muted)", fontSize: 11,
                  textDecoration: "underline", cursor: "pointer",
                }}
              >
                {t("지금은 건너뛰고 다른 메뉴 둘러보기")}
              </button>
            </div>
          )}
          <label style={{ fontSize: 13, fontWeight: 600, display: "block", marginBottom: 4 }}>
            {t("TikTok 사용자 이름")}
          </label>
          <div style={{ fontSize: 11, marginBottom: 8, padding: "4px 8px", borderRadius: 5, background: "rgba(251,191,36,0.1)", border: "1px solid rgba(251,191,36,0.3)", color: "#FBBF24", fontWeight: 600 }}>
            {t("⚠ @ 없이 아이디만 입력 (예: tiktoklive123)")} &nbsp;·&nbsp; <span style={{ color: "#94A3B8", fontWeight: 500 }}>{t("*라이브 스타트 후에 연결*")}</span>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="text"
              placeholder={t("username (@제외)")}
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
            {/* 세션이 없을 때도 버튼은 눌린다 — disabled 로 막으면 왜 안 되는지 알 수 없어
                사용자가 아이디를 의심하게 된다. 눌렀을 때 이유를 띄우고 로그인으로 안내한다. */}
            <button
              onClick={() => void handleConnect()}
              disabled={isBusy || !input.trim()}
              title={!sessionReady ? t("TikTok 로그인이 필요합니다") : undefined}
              style={{
                padding: "10px 24px",
                background: isBusy || !input.trim() ? "rgba(0,242,234,0.12)"
                  : !sessionReady ? "rgba(0,242,234,0.25)" : "var(--primary)",
                color: isBusy || !input.trim() ? "rgba(0,242,234,0.4)"
                  : !sessionReady ? "rgba(0,0,0,0.55)" : "#000",
                border: "none",
                borderRadius: 7,
                fontWeight: 700,
                cursor: isBusy || !input.trim() ? "not-allowed" : "pointer",
                fontSize: 14,
                minWidth: 80,
                display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
              }}
            >
              {!isBusy && !sessionReady && <span style={{ fontSize: 12 }}>🔒</span>}
              {isBusy ? t("연결 중...") : t("연결")}
            </button>
          </div>

          {/* 자동 라이브 감시 (백그라운드 — 앱이 항상 감지해 자동 연결) */}
          <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-muted)" }}>
            <span style={{ color: "#34D399" }}>●</span>
            {input.trim()
              ? <span>@{input.trim().replace(/^@/, "")} 라이브 시작을 자동 감지해 연결합니다.</span>
              : <span>{t("한 번 연결하면 이후 라이브 시작을 자동으로 감지해 연결합니다.")}</span>}
          </div>

          {/* TikTok 로그인 — sessionId 자동 획득 */}
          {!sessionReady && (
            <div style={{ marginTop: 14, position: "relative", display: "inline-block" }}>
              <div
                style={{
                  position: "relative",
                  display: "inline-flex", alignItems: "center", gap: 7,
                  padding: "9px 14px", borderRadius: 10,
                  background: "linear-gradient(135deg, #FF0050, #FF4D7E)",
                  color: "#fff", fontSize: 13, fontWeight: 700,
                  boxShadow: nudge ? "0 0 0 4px rgba(255,0,80,0.25)" : "0 4px 14px rgba(255,0,80,0.35)",
                  transform: nudge ? "scale(1.04)" : "none",
                  transition: "transform 140ms ease, box-shadow 140ms ease",
                }}
              >
                <span style={{ fontSize: 15 }}>👇</span>
                {t("먼저 TikTok 로그인을 진행하세요. 로그인 전에는 다른 메뉴를 사용할 수 없습니다.")}
                {/* 말풍선 꼬리 */}
                <span
                  style={{
                    position: "absolute", left: 22, bottom: -7,
                    width: 14, height: 14, background: "#FF2361",
                    transform: "rotate(45deg)", borderRadius: 2,
                  }}
                />
              </div>
            </div>
          )}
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
              {loginBusy ? t("로그인 중...") : sessionReady ? t("✓ TikTok 로그인됨") : t("TikTok 로그인")}
            </button>
            <span style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.5 }}>
              {sessionReady
                ? t("세션이 저장되어 있습니다. 재로그인은 세션 만료 시에만 필요합니다.")
                : t("TikTok API 정책 변경으로 로그인 필수. 버튼을 눌러 로그인하세요.")}
            </span>
          </div>

          {/* 로그인 게이트 원격 스위치 — dev 빌드에서만 보인다 */}
          {import.meta.env.DEV && (
            <div style={{ marginTop: 14, padding: "10px 12px", borderRadius: 8, background: "var(--surface-2)", border: "1px dashed var(--border)" }}>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>
                🛠 개발자 전용 — 로그인 게이트(전 사용자)
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: gateFlag === false ? "#FBBF24" : "#34D399" }}>
                  {gateFlag === null ? "확인 중…" : gateFlag ? "켜짐(로그인 강제)" : "꺼짐(모두 통과)"}
                </span>
                <button
                  onClick={() => void toggleGate(!(gateFlag ?? true))}
                  disabled={gateBusy || gateFlag === null}
                  style={{
                    padding: "5px 12px", fontSize: 12, borderRadius: 6, fontWeight: 700,
                    background: gateFlag ? "rgba(251,191,36,0.15)" : "rgba(52,211,153,0.15)",
                    border: `1px solid ${gateFlag ? "rgba(251,191,36,0.4)" : "rgba(52,211,153,0.4)"}`,
                    color: gateFlag ? "#FBBF24" : "#34D399",
                    cursor: gateBusy ? "default" : "pointer",
                  }}
                >
                  {gateBusy ? "적용 중…" : gateFlag ? "전 사용자 게이트 끄기" : "다시 켜기"}
                </button>
                {gateMsg && <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{gateMsg}</span>}
              </div>
            </div>
          )}

          {/* 서명 API 키 (EulerStream) — 익명 쿼터 429 회피 */}
          <div style={{ marginTop: 12 }}>
            <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4, color: "var(--text-muted)" }}>
              {t('서명 API 키 (선택) — "요청이 너무 많습니다" 오류가 자주 나면 입력')}
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                type="password"
                placeholder="EulerStream API Key"
                value={signKey}
                onChange={(e) => { setSignKey(e.target.value); setSignKeySaved(false); }}
                style={{
                  flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)",
                  borderRadius: 7, padding: "8px 12px", color: "var(--text)", fontSize: 13, outline: "none",
                }}
              />
              <button
                onClick={() => {
                  void (window as unknown as TikkeWindow).tikke?.settings?.set("tiktokSignApiKey", signKey.trim());
                  setSignKeySaved(true);
                }}
                style={{
                  padding: "8px 16px", borderRadius: 7, fontSize: 13, fontWeight: 700,
                  background: signKeySaved ? "rgba(52,211,153,0.12)" : "var(--surface-2)",
                  border: `1px solid ${signKeySaved ? "rgba(52,211,153,0.35)" : "var(--border)"}`,
                  color: signKeySaved ? "#34D399" : "var(--text)", cursor: "pointer", flexShrink: 0,
                }}
              >
                {signKeySaved ? t("✓ 저장됨") : t("저장")}
              </button>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4, lineHeight: 1.5 }}>
              {t("eulerstream.com에서 무료 발급. 연결 서명 요청 한도를 늘려 429(요청 과다) 오류를 줄입니다. 다음 연결부터 적용.")}
            </div>

            {/* 운영자 전용 — 서버 리그 수집 세션 자동 갱신.
                값이 있어야만 전송하므로 일반 사용자에게는 아무 영향이 없다. */}
            <label style={{ display: "block", fontSize: 12, color: "var(--text-dim)", marginTop: 14, marginBottom: 6 }}>
              {t("리그 수집 세션 갱신 키 (운영자 전용)")}
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                type="password"
                placeholder="RANK_SESSION_SECRET"
                value={rankSecret}
                onChange={(e) => { setRankSecret(e.target.value); setRankSecretSaved(false); }}
                style={{
                  flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)",
                  borderRadius: 7, padding: "8px 12px", color: "var(--text)", fontSize: 13, outline: "none",
                }}
              />
              <button
                onClick={() => {
                  void (window as unknown as TikkeWindow).tikke?.settings?.set("rankSessionSecret", rankSecret.trim());
                  setRankSecretSaved(true);
                }}
                style={{
                  padding: "8px 16px", borderRadius: 7, fontSize: 13, fontWeight: 700,
                  background: rankSecretSaved ? "rgba(52,211,153,0.12)" : "var(--surface-2)",
                  border: `1px solid ${rankSecretSaved ? "rgba(52,211,153,0.35)" : "var(--border)"}`,
                  color: rankSecretSaved ? "#34D399" : "var(--text)", cursor: "pointer", flexShrink: 0,
                }}
              >
                {rankSecretSaved ? t("✓ 저장됨") : t("저장")}
              </button>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4, lineHeight: 1.5 }}>
              {t("서버(24시간 수집)의 틱톡 세션이 만료되지 않게 이 PC의 로그인 쿠키로 자동 갱신합니다. 워커에 등록한 RANK_SESSION_SECRET 과 같은 값을 넣으세요. 비워 두면 아무것도 전송하지 않습니다.")}
            </div>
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
        <h3 style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>{t("연결 방법")}</h3>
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
            <span style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>{t(text)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
