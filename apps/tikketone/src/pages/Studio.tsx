// Tikketone Studio — 보이스 클로닝 메인 페이지
import React, { useEffect, useState } from "react";
import { Titlebar } from "../components/Titlebar";
import { EngineStatusBar } from "../components/EngineStatusBar";
import { RefAudioPanel } from "../components/RefAudioPanel";
import { SynthPanel } from "../components/SynthPanel";
import { ResultPanel } from "../components/ResultPanel";
import { VoiceLibrary } from "../components/VoiceLibrary";
import { tt, VoiceEntry } from "../lib/tt";

interface Props {
  email: string;
  onSignOut: () => void;
}

export function Studio({ email, onSignOut }: Props): React.ReactElement {
  const [voices, setVoices] = useState<VoiceEntry[]>([]);
  const [selectedVoice, setSelectedVoice] = useState<{ id: string; name: string } | null>(null);
  const [result, setResult] = useState<{ audioUrl: string; durationSec: number; format: "wav" } | null>(null);

  useEffect(() => { void refresh(); }, []);

  async function refresh(): Promise<void> {
    const list = await tt()?.voice.list();
    if (list) setVoices(list);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "var(--bg)", position: "relative", overflow: "hidden" }}>
      <AmbientGlow />
      <Titlebar />

      {/* Top bar */}
      <div style={{ display: "flex", alignItems: "center", padding: "14px 24px 0", gap: 12 }}>
        <BrandMark />
        <div style={{ flex: 1 }} />
        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{email}</div>
        <button className="tt-btn-ghost" onClick={onSignOut}>로그아웃</button>
      </div>

      <main style={{ flex: 1, overflowY: "auto", padding: "16px 24px 24px", display: "flex", flexDirection: "column", gap: 16, position: "relative", zIndex: 1 }}>
        <EngineStatusBar />

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <RefAudioPanel onSaved={() => void refresh()} />
          <SynthPanel
            voices={voices}
            selectedVoiceId={selectedVoice?.id ?? null}
            selectedVoiceName={selectedVoice?.name ?? null}
            onVoiceSelect={(id, name) => setSelectedVoice({ id, name })}
            onResult={setResult}
          />
        </div>

        <ResultPanel
          audioUrl={result?.audioUrl ?? null}
          durationSec={result?.durationSec ?? 0}
          format={result?.format ?? "wav"}
        />

        <VoiceLibrary
          voices={voices}
          selectedId={selectedVoice?.id ?? null}
          onSelect={(id, name) => setSelectedVoice({ id, name })}
          onChanged={() => void refresh()}
        />
      </main>
    </div>
  );
}

function BrandMark(): React.ReactElement {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <svg width="28" height="28" viewBox="0 0 56 56">
        <defs>
          <linearGradient id="tt-brand-grad" x1="0" y1="0" x2="56" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#00E5FF" />
            <stop offset="0.5" stopColor="#7C3AED" />
            <stop offset="1" stopColor="#FF2D87" />
          </linearGradient>
        </defs>
        <circle cx="28" cy="28" r="22" fill="none" stroke="url(#tt-brand-grad)" strokeWidth="2" opacity="0.4" style={{ animation: "wave-pulse 2s ease-in-out infinite" }} />
        <circle cx="28" cy="28" r="14" fill="none" stroke="url(#tt-brand-grad)" strokeWidth="2" opacity="0.7" style={{ animation: "wave-pulse 2s ease-in-out infinite 0.3s" }} />
        <circle cx="28" cy="28" r="6" fill="url(#tt-brand-grad)" style={{ animation: "wave-pulse 2s ease-in-out infinite 0.6s" }} />
      </svg>
      <div style={{
        fontSize: 20, fontWeight: 800, letterSpacing: "-0.5px",
        background: "var(--brand-gradient)",
        WebkitBackgroundClip: "text",
        WebkitTextFillColor: "transparent",
      }}>
        Tikketone
      </div>
      <span style={{ fontSize: 11, color: "var(--text-dim)", letterSpacing: "0.04em" }}>STUDIO</span>
    </div>
  );
}

function AmbientGlow(): React.ReactElement {
  return (
    <>
      <div style={{
        position: "absolute", top: -120, left: "20%", width: 500, height: 500,
        borderRadius: "50%",
        background: "radial-gradient(circle, rgba(0,229,255,0.06) 0%, transparent 70%)",
        pointerEvents: "none", zIndex: 0,
      }} />
      <div style={{
        position: "absolute", bottom: -150, right: "10%", width: 500, height: 500,
        borderRadius: "50%",
        background: "radial-gradient(circle, rgba(255,45,135,0.05) 0%, transparent 70%)",
        pointerEvents: "none", zIndex: 0,
      }} />
    </>
  );
}
