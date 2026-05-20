// 설정 페이지 — 엔진 초기화 + GPU 정보
import React, { useEffect, useState } from "react";
import { appState } from "../stores/appStore";

type TikketoneWindow = {
  tikketone?: {
    engine: {
      initialize: (type: "qwen3" | "fish") => Promise<{ ok: boolean; error?: string }>;
      status: () => Promise<Parameters<typeof appState.setEngineStatus>[0]>;
      getGpuInfo: () => Promise<{ available: boolean; name?: string; vram?: number }>;
    };
  };
};

export function SettingsPage(): React.ReactElement {
  const [engineStatus, setEngineStatusLocal] = useState(appState.getEngineStatus());
  const [gpuInfo, setGpuInfo] = useState<{ available: boolean; name?: string; vram?: number } | null>(null);
  const [initializing, setInitializing] = useState(false);
  const [selectedEngine, setSelectedEngine] = useState<"qwen3" | "fish">("qwen3");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = appState.subscribe(() => setEngineStatusLocal(appState.getEngineStatus()));
    loadGpuInfo();
    return unsub;
  }, []);

  async function loadGpuInfo() {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;
    const info = await tt.engine.getGpuInfo();
    setGpuInfo(info);
  }

  async function handleInitialize() {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;
    setInitializing(true);
    setError(null);
    const result = await tt.engine.initialize(selectedEngine);
    if (!result.ok) {
      setError(result.error ?? "초기화 실패");
    } else {
      const status = await tt.engine.status();
      appState.setEngineStatus(status);
    }
    setInitializing(false);
  }

  const card: React.CSSProperties = {
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  };

  return (
    <div style={{ padding: 24, flex: 1, overflowY: "auto" }}>
      <h1 style={{ fontSize: 18, fontWeight: 700, marginBottom: 20 }}>설정</h1>

      {/* GPU 정보 */}
      <div style={card}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", marginBottom: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
          GPU 정보
        </div>
        {gpuInfo === null ? (
          <div style={{ fontSize: 12, color: "var(--text-dim)" }}>확인 중...</div>
        ) : gpuInfo.available ? (
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--success)", marginBottom: 4 }}>
              ✓ {gpuInfo.name}
            </div>
            <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
              VRAM: {gpuInfo.vram?.toLocaleString() ?? "?"} MB
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: "var(--error)" }}>
            ✕ GPU 없음 — Tikketone은 NVIDIA GPU가 필요합니다
          </div>
        )}
      </div>

      {/* 엔진 선택 */}
      <div style={card}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", marginBottom: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
          TTS 엔진
        </div>

        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          {(["qwen3", "fish"] as const).map((engine) => (
            <button
              key={engine}
              onClick={() => setSelectedEngine(engine)}
              style={{
                padding: "8px 18px",
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 600,
                border: `1px solid ${selectedEngine === engine ? "var(--primary-border)" : "var(--border)"}`,
                background: selectedEngine === engine ? "var(--primary-dim)" : "transparent",
                color: selectedEngine === engine ? "var(--primary)" : "var(--text-muted)",
                transition: "all 0.15s",
              }}
            >
              {engine === "qwen3" ? "Qwen3-TTS" : "Fish Speech"}
            </button>
          ))}
        </div>

        <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 14, lineHeight: 1.5 }}>
          {selectedEngine === "qwen3"
            ? "Qwen3-TTS: 높은 품질의 보이스 클로닝. VRAM 4GB+ 권장."
            : "Fish Speech: 빠른 합성 속도. VRAM 2GB+ 권장."}
        </div>

        {/* 현재 상태 */}
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "10px 14px",
          background: "var(--surface-2)",
          borderRadius: 8,
          marginBottom: 12,
        }}>
          <div style={{ fontSize: 12 }}>
            상태:{" "}
            <span style={{
              color: engineStatus.status === "ready" ? "var(--success)"
                : engineStatus.status === "loading" || initializing ? "var(--warning)"
                : engineStatus.status === "error" ? "var(--error)"
                : "var(--text-muted)",
              fontWeight: 600,
            }}>
              {initializing ? "초기화 중..."
                : engineStatus.status === "ready" ? `준비됨 (${engineStatus.engine === "qwen3" ? "Qwen3" : "Fish"})`
                : engineStatus.status === "loading" ? "로딩 중"
                : engineStatus.status === "error" ? "오류"
                : "대기 중"}
            </span>
          </div>
          <button
            onClick={handleInitialize}
            disabled={initializing || !gpuInfo?.available}
            style={{
              padding: "7px 16px",
              borderRadius: 7,
              background: "linear-gradient(135deg, #a855f7, #ec4899)",
              color: "#fff",
              fontSize: 12,
              fontWeight: 700,
              opacity: (initializing || !gpuInfo?.available) ? 0.5 : 1,
            }}
          >
            {initializing ? "초기화 중..." : "초기화"}
          </button>
        </div>

        {error && (
          <div style={{
            padding: "8px 12px",
            borderRadius: 7,
            background: "rgba(248,113,113,0.08)",
            border: "1px solid rgba(248,113,113,0.2)",
            color: "var(--error)",
            fontSize: 12,
          }}>
            {error}
          </div>
        )}
      </div>

      {/* Tikke 연동 정보 */}
      <div style={card}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", marginBottom: 8, textTransform: "uppercase", letterSpacing: "0.06em" }}>
          Tikke 연동
        </div>
        <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6 }}>
          <div>포트: <span style={{ color: "var(--primary)", fontWeight: 600 }}>18183</span></div>
          <div style={{ marginTop: 4, color: "var(--text-dim)" }}>
            Tikke 앱에서 TTS 설정 → <b>Tikketone</b> 선택 시 자동 연동됩니다.
          </div>
        </div>
      </div>
    </div>
  );
}
