// 참조 음성 — 업로드/녹음(10초 카운트다운 + 랜덤 대사) + 미리듣기 + 전사 + 라이브러리 저장
import React, { useRef, useState } from "react";
import { tt } from "../lib/tt";
import { blobToWav } from "../lib/wav";

const SCRIPTS = [
  "안녕하세요, 저는 Tikketone을 사용하고 있습니다.",
  "오늘 날씨가 정말 맑고 화창하네요.",
  "라이브 방송 중에 시청자 여러분 감사합니다.",
  "지금부터 목소리를 등록해 보겠습니다.",
  "파란 하늘 아래 바람이 살며시 불어옵니다.",
  "커피 한 잔과 함께 즐거운 하루 보내세요.",
  "여러분의 응원 덕분에 힘이 납니다, 고맙습니다.",
  "천천히 또렷하게 읽으면 품질이 더 좋아집니다.",
  "서울의 봄은 벚꽃과 함께 찾아옵니다.",
  "오늘도 즐겁고 행복한 하루가 되시길 바랍니다.",
  "조용한 목소리로도 충분히 전달됩니다.",
  "매일 새로운 도전으로 성장하고 있습니다.",
];

const RECORD_SECS = 10;
const CIRC = 2 * Math.PI * 17;

function randomScript(): string {
  return SCRIPTS[Math.floor(Math.random() * SCRIPTS.length)];
}

interface Props {
  onSaved: () => void;
}

export function RefAudioPanel({ onSaved }: Props): React.ReactElement {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [wavBytes, setWavBytes] = useState<Uint8Array | null>(null);
  const [transcript, setTranscript] = useState("");
  const [name, setName] = useState("내 목소리");
  const [recording, setRecording] = useState(false);
  const [countdown, setCountdown] = useState(RECORD_SECS);
  const [script, setScript] = useState(randomScript);
  const [busy, setBusy] = useState<"" | "transcribe" | "save">("");
  const [error, setError] = useState<string | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scriptRef = useRef(script);
  scriptRef.current = script;

  async function handleFile(file: File): Promise<void> {
    setError(null);
    try {
      const wav = await blobToWav(file);
      setWavBytes(wav);
      const blob = new Blob([new Uint8Array(wav)], { type: "audio/wav" });
      setAudioUrl(URL.createObjectURL(blob));
    } catch (err) {
      setError(`오디오 디코딩 실패: ${String(err)}`);
    }
  }

  function clearCountdown(): void {
    if (countdownRef.current) {
      clearInterval(countdownRef.current);
      countdownRef.current = null;
    }
  }

  function stopRecording(autoTranscript = true): void {
    clearCountdown();
    mediaRecRef.current?.stop();
    setRecording(false);
    setCountdown(RECORD_SECS);
    // 사용자가 읽은 대사를 참조 텍스트에 자동 주입
    if (autoTranscript) setTranscript(scriptRef.current);
  }

  async function startRecording(): Promise<void> {
    setError(null);
    setAudioUrl(null);
    setWavBytes(null);
    setCountdown(RECORD_SECS);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
        try {
          const wav = await blobToWav(blob);
          setWavBytes(wav);
          const wavBlob = new Blob([new Uint8Array(wav)], { type: "audio/wav" });
          setAudioUrl(URL.createObjectURL(wavBlob));
        } catch (err) {
          setError(`녹음 인코딩 실패: ${String(err)}`);
        }
      };
      rec.start();
      mediaRecRef.current = rec;
      setRecording(true);

      let remaining = RECORD_SECS;
      countdownRef.current = setInterval(() => {
        remaining -= 1;
        setCountdown(remaining);
        if (remaining <= 0) {
          stopRecording(true);
        }
      }, 1000);
    } catch (err) {
      setError(`마이크 접근 실패: ${String(err)}`);
    }
  }

  async function handleTranscribe(): Promise<void> {
    if (!wavBytes) { setError("먼저 음성을 업로드하거나 녹음하세요"); return; }
    setBusy("transcribe");
    setError(null);
    const res = await tt()?.voice.transcribe(wavBytes, "wav");
    if (res?.ok && res.text) setTranscript(res.text);
    else setError(res?.error ?? "전사 실패");
    setBusy("");
  }

  async function handleSave(): Promise<void> {
    if (!wavBytes) { setError("저장할 음성이 없습니다"); return; }
    if (!name.trim()) { setError("이름을 입력하세요"); return; }
    setBusy("save");
    setError(null);
    const res = await tt()?.voice.addFromBuffer(wavBytes, name.trim(), transcript, "wav");
    if (res?.ok) {
      setAudioUrl(null);
      setWavBytes(null);
      setTranscript("");
      onSaved();
    } else {
      setError(res?.error ?? "저장 실패");
    }
    setBusy("");
  }

  const progress = countdown / RECORD_SECS;

  return (
    <div className="tt-card">
      <div className="tt-section-title">1 · 참조 음성</div>

      {/* 업로드 / 녹음 버튼 */}
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        <label className="tt-btn-ghost" style={{ flex: 1 }}>
          📁 파일 업로드
          <input
            type="file"
            accept="audio/*"
            style={{ display: "none" }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFile(f); }}
          />
        </label>
        {recording ? (
          <button
            className="tt-btn-ghost tt-btn-danger"
            style={{ flex: 1 }}
            onClick={() => stopRecording(true)}
          >
            ⏹ 중지
          </button>
        ) : (
          <button
            className="tt-btn-ghost"
            style={{ flex: 1 }}
            onClick={() => void startRecording()}
          >
            🎤 마이크 녹음
          </button>
        )}
      </div>

      {/* 대사 카드 */}
      <div
        style={{
          position: "relative",
          marginBottom: 12,
          padding: "14px 16px",
          background: "var(--surface-2)",
          border: `1px solid ${recording ? "var(--primary)" : "var(--border)"}`,
          borderRadius: 10,
          boxShadow: recording ? "0 0 0 1px var(--primary), 0 0 20px rgba(0,229,255,0.08)" : "none",
          transition: "border-color 0.2s, box-shadow 0.2s",
        }}
      >
        {/* 셔플 버튼 */}
        <button
          onClick={() => setScript(randomScript())}
          disabled={recording}
          title="다른 대사"
          style={{
            position: "absolute", top: 10, right: 10,
            fontSize: 13, color: "var(--text-dim)",
            padding: "2px 6px", borderRadius: 6,
            opacity: recording ? 0.3 : 1,
            transition: "opacity 0.2s",
          }}
        >
          🔀
        </button>

        <div style={{ fontSize: 10, color: "var(--text-dim)", letterSpacing: "0.04em", textTransform: "uppercase", marginBottom: 8 }}>
          {recording ? "읽어주세요" : "이 대사를 읽어보세요"}
        </div>
        <div style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.7, color: recording ? "var(--text)" : "var(--text-muted)", paddingRight: 28 }}>
          {script}
        </div>

        {/* 카운트다운 (녹음 중에만) */}
        {recording && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 12 }}>
            <div style={{ position: "relative", width: 40, height: 40, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <svg width="40" height="40" style={{ position: "absolute", transform: "rotate(-90deg)" }}>
                <circle cx="20" cy="20" r="17" fill="none" stroke="var(--border)" strokeWidth="2.5" />
                <circle
                  cx="20" cy="20" r="17" fill="none"
                  stroke="var(--primary)" strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={CIRC}
                  strokeDashoffset={CIRC * progress}
                  style={{ transition: "stroke-dashoffset 0.9s linear" }}
                />
              </svg>
              <span style={{ fontSize: 13, fontWeight: 700, color: "var(--primary)", zIndex: 1 }}>{countdown}</span>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              {countdown}초 후 자동 중지
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              {[...Array(3)].map((_, i) => (
                <span key={i} style={{
                  display: "inline-block", width: 4, height: 14, borderRadius: 2,
                  background: "var(--primary)",
                  opacity: 0.4 + 0.3 * ((Date.now() / 200 + i) % 3 < 1 ? 1 : 0),
                  animation: `wave-pulse ${0.8 + i * 0.15}s ease-in-out infinite ${i * 0.1}s`,
                }} />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 안내 (idle) */}
      {!recording && !audioUrl && (
        <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 12, textAlign: "center" }}>
          약 10초 녹음됩니다 · 조용한 환경 권장
        </div>
      )}

      {/* 오디오 플레이어 */}
      {audioUrl && (
        <audio src={audioUrl} controls style={{ width: "100%", marginBottom: 12, borderRadius: 8 }} />
      )}

      {/* 이름 */}
      <div style={{ marginBottom: 12 }}>
        <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 6 }}>이름</label>
        <input
          className="tt-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="내 목소리"
        />
      </div>

      {/* 참조 텍스트 + 자동 전사 */}
      <div style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <label style={{ fontSize: 11, color: "var(--text-muted)" }}>참조 텍스트 (녹음 내용)</label>
          <button
            className="tt-btn-ghost"
            onClick={() => void handleTranscribe()}
            disabled={!wavBytes || busy === "transcribe"}
            style={{ padding: "4px 10px", fontSize: 11 }}
          >
            {busy === "transcribe" ? "전사 중…" : "🔤 Whisper 전사"}
          </button>
        </div>
        <textarea
          className="tt-textarea"
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          placeholder="녹음 후 자동 입력됩니다. 직접 수정하면 품질이 더 좋아집니다."
          rows={3}
        />
      </div>

      <button
        className="tt-btn-primary"
        style={{ width: "100%" }}
        onClick={() => void handleSave()}
        disabled={!wavBytes || busy === "save"}
      >
        {busy === "save" ? "저장 중…" : "라이브러리에 저장"}
      </button>

      {error && (
        <div style={{ marginTop: 10, padding: "8px 12px", background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 8, fontSize: 12, color: "var(--error)" }}>
          {error}
        </div>
      )}
    </div>
  );
}
