// 엔진 상태 + GPU 정보 표시 바
import React, { useEffect, useRef, useState } from "react";
import { tt, EngineStatus, GpuInfo } from "../lib/tt";

export function EngineStatusBar(): React.ReactElement {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [gpu, setGpu] = useState<GpuInfo | null>(null);
  const [tikkeConnected, setTikkeConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;
    let autoStarted = false;

    async function tick() {
      const api = tt();
      if (!api) return;
      try {
        const [s, srv] = await Promise.all([
          api.engine.status(),
          api.server.status(),
        ]);
        if (!alive) return;
        setStatus(s);
        setTikkeConnected(srv.connected);

        // 최초 idle 감지 시 자동 시작
        if (s.status === "idle" && !autoStarted) {
          autoStarted = true;
          setBusy(true);
          setShowGuide(false);
          await api.engine.initialize("tikketone");
          const fresh = await api.engine.status();
          if (alive) { setStatus(fresh); setBusy(false); }
        }
      } catch {}
    }
    void tick();
    const id = setInterval(tick, 5000);
    void tt()?.engine.getGpuInfo().then((g) => alive && setGpu(g));
    return () => { alive = false; clearInterval(id); };
  }, []);

  // idle 상태 3초 유지 → 가이드 배너 표시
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
    await api.engine.initialize("tikketone");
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

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
      <div className="tt-card" style={{ display: "flex", alignItems: "center", gap: 24, padding: "14px 20px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className={`tt-dot ${dotClass}`} />
          <div>
            <div style={{ fontSize: 11, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.05em" }}>엔진</div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              Tikketone-TTS · {statusLabel[statusValue]}
            </div>
          </div>
        </div>

        <Divider />

        <div>
          <div style={{ fontSize: 11, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.05em" }}>GPU</div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>
            {gpu?.available ? `${gpu.name ?? "Unknown"} · ${gpu.vram ?? "?"} MB` : "CPU 모드"}
          </div>
        </div>

        <Divider />

        <div>
          <div style={{ fontSize: 11, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.05em" }}>Tikke 브리지</div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>localhost:18183</div>
        </div>

        <Divider />

        <div>
          <div style={{ fontSize: 11, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.05em" }}>Tikke 연동</div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
            <span className={`tt-dot ${tikkeConnected ? "online" : "offline"}`} style={{ width: 7, height: 7 }} />
            {tikkeConnected ? "연결됨" : "대기 중"}
          </div>
        </div>

        <div style={{ flex: 1 }} />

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
              {/* 물음표 툴팁 */}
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
                >
                  ?
                </button>
                {tooltipVisible && (
                  <div style={{
                    position: "absolute", right: 0, top: "calc(100% + 8px)",
                    width: 240,
                    background: "var(--surface-2)",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    padding: "12px 14px",
                    fontSize: 12,
                    color: "var(--text-muted)",
                    lineHeight: 1.6,
                    zIndex: 100,
                    boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
                  }}>
                    <div style={{ fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>엔진 시작이 필요한 경우</div>
                    <ul style={{ paddingLeft: 14, display: "flex", flexDirection: "column", gap: 4 }}>
                      <li>앱을 처음 실행했을 때</li>
                      <li>앱을 재시작한 후</li>
                      <li>보이스 클로닝 합성 전</li>
                      <li>Tikke 앱과 연동하기 전</li>
                    </ul>
                    <div style={{ marginTop: 8, padding: "6px 8px", background: "rgba(0,229,255,0.06)", borderRadius: 6, color: "var(--text-dim)", fontSize: 11 }}>
                      첫 실행 시 모델 로딩에 30~60초 소요됩니다.
                    </div>
                  </div>
                )}
              </div>

              <button
                className="tt-btn-primary"
                onClick={() => void handleInitialize()}
                disabled={busy}
                style={statusValue === "idle" && showGuide ? {
                  animation: "tt-pulse-border 1.8s ease-in-out infinite",
                } : undefined}
              >
                {busy ? "초기화 중…" : "엔진 시작"}
              </button>
            </>
          )}
        </div>
      </div>

      {/* 가이드 배너 — idle 3초 경과 시 */}
      {showGuide && statusValue === "idle" && (
        <div style={{
          display: "flex", alignItems: "center", gap: 10,
          padding: "10px 20px",
          background: "rgba(0,229,255,0.05)",
          border: "1px solid rgba(0,229,255,0.15)",
          borderTop: "none",
          borderRadius: "0 0 12px 12px",
          fontSize: 12,
          color: "var(--text-muted)",
        }}>
          <span style={{ fontSize: 16 }}>💡</span>
          <span>
            <strong style={{ color: "var(--primary)" }}>엔진 시작</strong>을 눌러야 보이스 클로닝과 Tikke 연동이 활성화됩니다.
            첫 실행은 30~60초 소요됩니다.
          </span>
          <button
            onClick={() => setShowGuide(false)}
            style={{ marginLeft: "auto", fontSize: 12, color: "var(--text-dim)", padding: "2px 6px" }}
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

function Divider(): React.ReactElement {
  return <div style={{ width: 1, height: 28, background: "var(--border)" }} />;
}
