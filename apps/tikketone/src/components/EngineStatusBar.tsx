// 엔진 상태 + GPU 정보 표시 바 (엔진 선택 + 자동 모델 설치 포함)
import React, { useEffect, useRef, useState } from "react";
import { tt, EngineStatus, GpuInfo } from "../lib/tt";

const ENGINE_LABEL = "Qwen3-TTS";

type SetupPhase =
  | "idle"
  | "checking"
  | "pkg_install"
  | "downloading"
  | "starting"
  | "ready"
  | "error";

interface SetupState {
  phase: SetupPhase;
  pct: number;
  msg: string;
}

export function EngineStatusBar(): React.ReactElement {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [gpu, setGpu] = useState<GpuInfo | null>(null);
  const [tikkeConnected, setTikkeConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const [setup, setSetup] = useState<SetupState>({ phase: "idle", pct: 0, msg: "" });
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;

    async function tick() {
      const api = tt();
      if (!api) return;
      try {
        const [s, srv] = await Promise.all([api.engine.status(), api.server.status()]);
        if (!alive) return;
        setStatus(s);
        setTikkeConnected(srv.connected);
      } catch {}
    }
    void tick();
    const id = setInterval(tick, 5000);
    void tt()?.engine.getGpuInfo().then((g) => alive && setGpu(g));
    return () => { alive = false; clearInterval(id); };
  }, []);

  useEffect(() => {
    const isIdle = (status?.status ?? "idle") === "idle";
    if (isIdle) {
      idleTimerRef.current = setTimeout(() => setShowGuide(true), 3000);
    } else {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      setShowGuide(false);
    }
    return () => { if (idleTimerRef.current) clearTimeout(idleTimerRef.current); };
  }, [status?.status]);

  async function handleInitialize(): Promise<void> {
    const api = tt();
    if (!api) return;
    setBusy(true);
    setShowGuide(false);

    // 1. Python 확인
    setSetup({ phase: "checking", pct: 5, msg: "Python 환경 확인 중..." });
    const py = await api.model.pythonStatus();
    if (!py.available) {
      setSetup({ phase: "error", pct: 0, msg: "Python 3.x가 필요합니다. python.org에서 설치하세요." });
      setBusy(false);
      return;
    }

    // 2. Python 패키지 항상 설치/업데이트 (모델 유무 무관)
    setSetup({ phase: "pkg_install", pct: 10, msg: "Python 패키지 확인 중..." });
    const unsubLog = api.model.onInstallLog((line) => {
      setSetup((prev) => ({ ...prev, msg: line.slice(0, 90) }));
    });
    const pkgResult = await api.model.installPackages("tikketone");
    unsubLog();

    if (!pkgResult.ok) {
      setSetup({ phase: "error", pct: 0, msg: `패키지 설치 실패: ${pkgResult.error ?? ""}` });
      setBusy(false);
      return;
    }

    // 3. 모델 존재 여부 확인 → 없으면 다운로드
    setSetup({ phase: "checking", pct: 55, msg: "모델 파일 확인 중..." });
    const info = await api.model.info("tikketone");

    if (!info.downloaded) {
      setSetup({ phase: "downloading", pct: 60, msg: `${info.name} 다운로드 중... (${info.sizeGB} GB)` });
      const unsubDl = api.model.onDownloadProgress(({ pct, msg }) => {
        setSetup({ phase: "downloading", pct: 60 + Math.floor(pct * 0.28), msg: msg.slice(0, 90) });
      });
      const dlResult = await api.model.download("tikketone");
      unsubDl();

      if (!dlResult.ok) {
        setSetup({ phase: "error", pct: 0, msg: `다운로드 실패: ${dlResult.error ?? ""}` });
        setBusy(false);
        return;
      }
    }

    // 5. 엔진 시작
    setSetup({ phase: "starting", pct: 88, msg: "엔진 시작 중..." });
    const result = await api.engine.initialize("tikketone");

    if (!result.ok) {
      setSetup({ phase: "error", pct: 0, msg: result.error ?? "엔진 시작 실패" });
      setBusy(false);
      return;
    }

    setSetup({ phase: "ready", pct: 100, msg: "준비됨" });
    const s = await api.engine.status();
    setStatus(s);
    setBusy(false);
  }

  async function handleStop(): Promise<void> {
    const api = tt();
    if (!api) return;
    setBusy(true);
    await api.engine.stop();
    const s = await api.engine.status();
    setStatus(s);
    setSetup({ phase: "idle", pct: 0, msg: "" });
    setBusy(false);
  }

  const statusValue = status?.status ?? "idle";
  const dotClass =
    statusValue === "ready" ? "online" :
    statusValue === "loading" ? "warming" :
    statusValue === "error" ? "error" : "offline";

  const statusLabel: Record<string, string> = {
    idle: "대기",
    loading: "로딩 중...",
    ready: "준비됨",
    error: "오류",
  };

  const showProgress = busy && setup.phase !== "idle" && setup.phase !== "ready";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
      <div className="tt-card" style={{ display: "flex", alignItems: "center", gap: 24, padding: "14px 20px", flexWrap: "wrap" }}>
        {/* 엔진 상태 */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className={`tt-dot ${dotClass}`} />
          <div>
            <div style={{ fontSize: 11, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.05em" }}>엔진</div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              {ENGINE_LABEL} · {statusLabel[statusValue]}
            </div>
          </div>
        </div>

        <Divider />

        {/* GPU */}
        <div>
          <div style={{ fontSize: 11, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.05em" }}>GPU</div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>
            {gpu?.available ? `${gpu.name ?? "Unknown"} · ${gpu.vram ?? "?"} MB` : "CPU 모드"}
          </div>
        </div>

        <Divider />

        {/* Tikke 연동 */}
        <div>
          <div style={{ fontSize: 11, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.05em" }}>Tikke 연동</div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
            <span className={`tt-dot ${tikkeConnected ? "online" : "offline"}`} style={{ width: 7, height: 7 }} />
            {tikkeConnected ? "연결됨" : "대기 중"}
          </div>
        </div>

        <div style={{ flex: 1 }} />

        {/* 버튼 */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {statusValue === "ready" ? (
            <button
              className="tt-btn-ghost"
              onClick={() => void handleStop()}
              disabled={busy}
              style={{ color: "var(--error, #f87171)", borderColor: "rgba(248,113,113,0.3)" }}
            >
              {busy ? "종료 중…" : "엔진 종료"}
            </button>
          ) : (
            <>
              <div style={{ position: "relative" }}>
                <button
                  onMouseEnter={() => setTooltipVisible(true)}
                  onMouseLeave={() => setTooltipVisible(false)}
                  style={{
                    width: 22, height: 22, borderRadius: "50%",
                    border: "1px solid var(--border)",
                    background: "var(--surface-2)",
                    color: "var(--text-dim)",
                    fontSize: 12, fontWeight: 700,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    cursor: "default",
                  }}
                >?</button>
                {tooltipVisible && (
                  <div style={{
                    position: "absolute", right: 0, top: "calc(100% + 8px)",
                    width: 260, background: "var(--surface-2)",
                    border: "1px solid var(--border)", borderRadius: 10,
                    padding: "12px 14px", fontSize: 12, color: "var(--text-muted)",
                    lineHeight: 1.6, zIndex: 100, boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
                  }}>
                    <div style={{ fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>자동 설치 흐름</div>
                    <ol style={{ paddingLeft: 16, display: "flex", flexDirection: "column", gap: 3 }}>
                      <li>Python 환경 확인</li>
                      <li>모델 파일 없으면 자동 다운로드</li>
                      <li>Python 패키지 자동 설치</li>
                      <li>엔진 시작 → 준비 완료</li>
                    </ol>
                    <div style={{ marginTop: 8, padding: "6px 8px", background: "rgba(0,229,255,0.06)", borderRadius: 6, color: "var(--text-dim)", fontSize: 11 }}>
                      모델 최초 다운로드: Qwen3 ~1.5 GB
                    </div>
                  </div>
                )}
              </div>

              <button
                className="tt-btn-primary"
                onClick={() => void handleInitialize()}
                disabled={busy}
                style={statusValue === "idle" && showGuide ? { animation: "tt-pulse-border 1.8s ease-in-out infinite" } : undefined}
              >
                {busy ? "준비 중…" : "엔진 시작"}
              </button>
            </>
          )}
        </div>
      </div>

      {/* 진행 상황 바 */}
      {showProgress && (
        <div style={{
          padding: "10px 20px",
          background: "rgba(0,229,255,0.04)",
          border: "1px solid rgba(0,229,255,0.12)",
          borderTop: "none",
          borderRadius: "0 0 12px 12px",
          display: "flex", flexDirection: "column", gap: 6,
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--text-muted)" }}>
            <span>{PHASE_LABEL[setup.phase]}</span>
            <span>{setup.pct}%</span>
          </div>
          {/* 프로그레스 바 */}
          <div style={{ height: 4, background: "var(--border)", borderRadius: 2, overflow: "hidden" }}>
            <div style={{
              height: "100%",
              width: `${setup.pct}%`,
              background: "var(--primary)",
              borderRadius: 2,
              transition: "width 0.3s ease",
            }} />
          </div>
          <div style={{ fontSize: 11, color: "var(--text-dim)", wordBreak: "break-all" }}>
            {setup.msg}
          </div>
        </div>
      )}

      {/* 오류 배너 */}
      {setup.phase === "error" && (
        <div style={{
          display: "flex", alignItems: "flex-start", gap: 10,
          padding: "10px 20px",
          background: "rgba(248,113,113,0.05)",
          border: "1px solid rgba(248,113,113,0.2)",
          borderTop: "none",
          borderRadius: "0 0 12px 12px",
          fontSize: 12, color: "#f87171",
        }}>
          <span>⚠</span>
          <span style={{ flex: 1 }}>{setup.msg}</span>
          <button
            onClick={() => setSetup({ phase: "idle", pct: 0, msg: "" })}
            style={{ fontSize: 12, color: "var(--text-dim)", padding: "2px 6px" }}
          >✕</button>
        </div>
      )}

      {/* 가이드 배너 */}
      {showGuide && statusValue === "idle" && setup.phase === "idle" && (
        <div style={{
          display: "flex", alignItems: "center", gap: 10,
          padding: "10px 20px",
          background: "rgba(0,229,255,0.05)",
          border: "1px solid rgba(0,229,255,0.15)",
          borderTop: "none",
          borderRadius: "0 0 12px 12px",
          fontSize: 12, color: "var(--text-muted)",
        }}>
          <span style={{ fontSize: 16 }}>💡</span>
          <span>
            <strong style={{ color: "var(--primary)" }}>엔진 시작</strong>을 누르세요.
            모델이 없으면 자동 다운로드합니다.
          </span>
          <button
            onClick={() => setShowGuide(false)}
            style={{ marginLeft: "auto", fontSize: 12, color: "var(--text-dim)", padding: "2px 6px" }}
          >✕</button>
        </div>
      )}
    </div>
  );
}

const PHASE_LABEL: Record<SetupPhase, string> = {
  idle: "",
  checking: "환경 확인",
  pkg_install: "패키지 설치",
  downloading: "모델 다운로드",
  starting: "엔진 시작",
  ready: "준비됨",
  error: "오류",
};

function Divider(): React.ReactElement {
  return <div style={{ width: 1, height: 28, background: "var(--border)" }} />;
}
