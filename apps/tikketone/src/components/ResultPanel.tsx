// 합성 결과 — 오디오 플레이어 + 메타
import React, { useEffect, useRef } from "react";

interface Props {
  audioUrl: string | null;
  durationSec: number;
  format: "wav" | "mp3";
}

export function ResultPanel({ audioUrl, durationSec, format }: Props): React.ReactElement {
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (audioUrl && audioRef.current) {
      audioRef.current.load();
      void audioRef.current.play().catch(() => undefined);
    }
  }, [audioUrl]);

  return (
    <div className="tt-card">
      <div className="tt-section-title">3 · 결과</div>
      {audioUrl ? (
        <>
          <audio ref={audioRef} src={audioUrl} controls style={{ width: "100%", borderRadius: 8 }} />
          <div style={{ display: "flex", gap: 8, marginTop: 10, fontSize: 12, color: "var(--text-muted)" }}>
            <span className="tt-chip">완료</span>
            <span>{durationSec.toFixed(2)}초</span>
            <span>·</span>
            <span>{format.toUpperCase()}</span>
          </div>
        </>
      ) : (
        <EmptyState />
      )}
    </div>
  );
}

function EmptyState(): React.ReactElement {
  return (
    <div style={{
      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
      gap: 10, padding: "32px 0", color: "var(--text-dim)", fontSize: 12,
    }}>
      <svg width="48" height="48" viewBox="0 0 56 56">
        <defs>
          <linearGradient id="tt-empty-grad" x1="0" y1="0" x2="56" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#00E5FF" />
            <stop offset="0.5" stopColor="#7C3AED" />
            <stop offset="1" stopColor="#FF2D87" />
          </linearGradient>
        </defs>
        <circle cx="28" cy="28" r="22" fill="none" stroke="url(#tt-empty-grad)" strokeWidth="1.5" opacity="0.25" />
        <circle cx="28" cy="28" r="14" fill="none" stroke="url(#tt-empty-grad)" strokeWidth="1.5" opacity="0.5" />
        <circle cx="28" cy="28" r="6" fill="url(#tt-empty-grad)" opacity="0.8" />
      </svg>
      합성 결과가 여기에 표시됩니다
    </div>
  );
}
