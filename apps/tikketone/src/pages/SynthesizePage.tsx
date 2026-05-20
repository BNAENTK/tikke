// TTS 합성 페이지 — 텍스트 입력 + 실시간 합성
import React, { useState, useRef } from "react";
import { appState } from "../stores/appStore";

type TikketoneWindow = {
  tikketone?: {
    tts: { synthesize: (text: string, voiceId?: string) => Promise<{ audioBase64?: string; error?: string; duration?: number }> };
  };
};

export function SynthesizePage(): React.ReactElement {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastDuration, setLastDuration] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const engineStatus = appState.getEngineStatus();

  async function handleSynthesize() {
    if (!text.trim() || busy) return;
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;

    setBusy(true);
    setError(null);
    const start = Date.now();

    const result = await tt.tts.synthesize(text.trim(), appState.getSelectedVoiceId() ?? undefined);
    if (result.error) {
      setError(result.error);
    } else if (result.audioBase64) {
      const blob = base64ToBlob(result.audioBase64, "audio/wav");
      const url = URL.createObjectURL(blob);
      if (audioRef.current) {
        audioRef.current.src = url;
        audioRef.current.play();
      }
      setLastDuration(result.duration ?? ((Date.now() - start) / 1000));
    }
    setBusy(false);
  }

  return (
    <div style={{ padding: 24, flex: 1, display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>TTS 합성</h1>
        <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
          선택된 목소리: {engineStatus.voice?.name ?? "없음"}
        </p>
      </div>

      {/* 텍스트 입력 */}
      <div style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 12,
        padding: 16,
        flex: 1,
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="합성할 텍스트를 입력하세요..."
          rows={6}
          style={{
            flex: 1,
            resize: "none",
            padding: "10px 12px",
            fontSize: 14,
            lineHeight: 1.6,
            background: "var(--surface-2)",
            border: "1px solid var(--border)",
            borderRadius: 8,
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.ctrlKey) handleSynthesize();
          }}
        />

        {/* 하단 컨트롤 */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
            {text.length}자
            {lastDuration !== null && ` · 합성 ${lastDuration.toFixed(2)}초`}
          </div>
          <button
            onClick={handleSynthesize}
            disabled={busy || !text.trim() || engineStatus.status !== "ready"}
            style={{
              padding: "9px 24px",
              borderRadius: 8,
              background: "linear-gradient(135deg, #a855f7, #ec4899)",
              color: "#fff",
              fontSize: 13,
              fontWeight: 700,
              opacity: (busy || !text.trim() || engineStatus.status !== "ready") ? 0.5 : 1,
              transition: "opacity 0.15s",
            }}
          >
            {busy ? "합성 중..." : "▶ 합성 (Ctrl+Enter)"}
          </button>
        </div>
      </div>

      {/* 오디오 플레이어 */}
      <audio ref={audioRef} controls style={{ width: "100%", display: "none" }} />

      {error && (
        <div style={{
          padding: "10px 14px",
          borderRadius: 8,
          background: "rgba(248,113,113,0.08)",
          border: "1px solid rgba(248,113,113,0.2)",
          color: "var(--error)",
          fontSize: 12,
        }}>
          {error}
        </div>
      )}

      {engineStatus.status !== "ready" && (
        <div style={{
          padding: "10px 14px",
          borderRadius: 8,
          background: "rgba(251,191,36,0.08)",
          border: "1px solid rgba(251,191,36,0.2)",
          color: "var(--warning)",
          fontSize: 12,
        }}>
          설정에서 TTS 엔진을 먼저 초기화하세요.
        </div>
      )}
    </div>
  );
}

function base64ToBlob(b64: string, mime: string): Blob {
  const bytes = atob(b64);
  const arr = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
  return new Blob([arr], { type: mime });
}
