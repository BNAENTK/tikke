// 합성 패널 — 텍스트 + 언어 + 포맷 + 생성 버튼
import React, { useState } from "react";
import { tt, VoiceEntry } from "../lib/tt";

interface Props {
  voices: VoiceEntry[];
  selectedVoiceId: string | null;
  selectedVoiceName: string | null;
  onVoiceSelect: (id: string, name: string) => void;
  onResult: (result: { audioUrl: string; durationSec: number; format: "wav" }) => void;
}

const LANGUAGES = ["Auto", "Korean", "English", "Chinese", "Japanese", "Spanish", "French", "German"];

export function SynthPanel({ voices, selectedVoiceId, selectedVoiceName, onVoiceSelect, onResult }: Props): React.ReactElement {
  const [text, setText] = useState("안녕하세요, Tikketone입니다.");
  const [lang, setLang] = useState("Auto");
  const [speed, setSpeed] = useState(0.9);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rtf, setRtf] = useState<number | null>(null);

  async function handleGenerate(): Promise<void> {
    if (!selectedVoiceId) { setError("라이브러리에서 보이스를 선택하세요"); return; }
    if (!text.trim()) { setError("합성할 텍스트를 입력하세요"); return; }
    setBusy(true);
    setError(null);
    void lang; // 현재 백엔드 미사용 (Auto). 향후 확장 시 사용.

    const res = await tt()?.tts.synthesize(text.trim(), selectedVoiceId, speed);
    if (!res || res.error || !res.audioBase64) {
      setError(res?.error ?? "합성 실패");
      setBusy(false);
      return;
    }

    if (res.rtf !== undefined) setRtf(res.rtf);
    const bytes = base64ToBytes(res.audioBase64);
    const blob = new Blob([new Uint8Array(bytes)], { type: "audio/wav" });
    const url = URL.createObjectURL(blob);
    onResult({ audioUrl: url, durationSec: res.duration ?? 0, format: "wav" });
    setBusy(false);
  }

  return (
    <div className="tt-card">
      <div className="tt-section-title">2 · 합성</div>

      <div style={{ marginBottom: 12 }}>
        <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 6 }}>보이스 선택</label>
        <select
          className="tt-select"
          value={selectedVoiceId ?? ""}
          onChange={(e) => {
            const v = voices.find((x) => x.id === e.target.value);
            if (v) void tt()?.voice.select(v.id).then((res) => { if (res?.ok) onVoiceSelect(v.id, v.name); });
          }}
          style={{ color: selectedVoiceId ? "var(--primary)" : "var(--text-dim)" }}
        >
          <option value="" disabled>— 라이브러리에서 선택 —</option>
          {voices.map((v) => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
        </select>
        {voices.length === 0 && (
          <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>
            왼쪽 패널에서 참조 음성을 먼저 저장하세요
          </div>
        )}
      </div>

      <div style={{ marginBottom: 12 }}>
        <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 6 }}>합성 텍스트</label>
        <textarea
          className="tt-textarea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="합성할 텍스트를 입력하세요"
          rows={5}
        />
      </div>

      <div style={{ display: "flex", gap: 12, marginBottom: 14 }}>
        <div style={{ flex: 1 }}>
          <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 6 }}>언어</label>
          <select className="tt-select" value={lang} onChange={(e) => setLang(e.target.value)}>
            {LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <div>
          <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 6 }}>포맷</label>
          <div className="tt-radio-group">
            <button className="active">WAV</button>
          </div>
        </div>
      </div>

      {/* 속도 슬라이더 */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <label style={{ fontSize: 11, color: "var(--text-muted)" }}>말하기 속도</label>
          <span style={{ fontSize: 11, color: "var(--primary)", fontWeight: 600 }}>{speed.toFixed(2)}×</span>
        </div>
        <input
          type="range"
          min={0.5}
          max={1.5}
          step={0.05}
          value={speed}
          onChange={(e) => setSpeed(parseFloat(e.target.value))}
          style={{ width: "100%", accentColor: "var(--primary)" }}
        />
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "var(--text-dim)", marginTop: 2 }}>
          <span>느리게 0.5×</span>
          <span style={{ color: speed >= 0.85 && speed <= 0.95 ? "var(--primary)" : "var(--text-dim)" }}>0.9× 권장</span>
          <span>빠르게 1.5×</span>
        </div>
      </div>

      <button className="tt-btn-primary" style={{ width: "100%" }} onClick={() => void handleGenerate()} disabled={busy}>
        {busy ? "합성 중…" : "🎙 보이스 클로닝 생성"}
      </button>

      {rtf !== null && !busy && (
        <div style={{ marginTop: 8, fontSize: 11, color: rtf < 1 ? "var(--primary)" : "var(--text-muted)", textAlign: "right" }}>
          RTF {rtf.toFixed(2)} · {rtf < 1 ? "실시간 이하 ✓" : "실시간 초과"}
        </div>
      )}

      {error && (
        <div style={{ marginTop: 10, padding: "8px 12px", background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 8, fontSize: 12, color: "var(--error)" }}>
          {error}
        </div>
      )}
    </div>
  );
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
