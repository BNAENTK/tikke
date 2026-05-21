// 보이스 추가 모달 — 파일 업로드 또는 직접 녹음 (WAV/MP3 저장)
import React, { useState, useRef, useEffect } from "react";

type TikketoneWindow = {
  tikketone?: {
    voice: {
      addLocal: (audioPath: string, name: string, transcript: string) => Promise<{ ok: boolean; error?: string; voiceId?: string }>;
      addFromBuffer: (wavBytes: Uint8Array, name: string, transcript: string, saveFormat: "wav" | "mp3") => Promise<{ ok: boolean; error?: string; voiceId?: string }>;
    };
  };
};

interface Props {
  onClose: () => void;
  onAdded: () => void;
}

export function AddVoiceModal({ onClose, onAdded }: Props): React.ReactElement {
  const [mode, setMode] = useState<"upload" | "record">("upload");
  // 업로드 모드
  const [filePath, setFilePath] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>("");
  // 녹음 모드
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [recordedWav, setRecordedWav] = useState<Blob | null>(null);
  const [saveFormat, setSaveFormat] = useState<"wav" | "mp3">("wav");
  // 공통
  const [name, setName] = useState("");
  const [transcript, setTranscript] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const buffersRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef<number>(48000);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const playbackRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      // cleanup on unmount
      stopRecordingInternal();
      if (playbackRef.current) playbackRef.current.pause();
    };
  }, []);

  function handleDragOver(e: React.DragEvent) { e.preventDefault(); setDragOver(true); }
  function handleDragLeave() { setDragOver(false); }
  function handleDrop(e: React.DragEvent) {
    e.preventDefault(); setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) acceptFile(f);
  }
  function handleFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) acceptFile(f);
  }
  function acceptFile(f: File) {
    const path = (f as File & { path?: string }).path;
    if (!path) { setError("파일 경로를 읽을 수 없습니다"); return; }
    setFilePath(path);
    setFileName(f.name);
    if (!name) setName(f.name.replace(/\.[^.]+$/, ""));
    setError(null);
  }

  async function startRecording() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
      streamRef.current = stream;
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      sampleRateRef.current = ctx.sampleRate;
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      buffersRef.current = [];
      processor.onaudioprocess = (e) => {
        buffersRef.current.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      processorRef.current = processor;
      setRecording(true);
      setElapsed(0);
      setRecordedWav(null);
      elapsedTimerRef.current = setInterval(() => setElapsed((s) => s + 0.1), 100);
    } catch (err) {
      setError(`마이크 접근 실패: ${err instanceof Error ? err.message : "알 수 없는 오류"}`);
    }
  }

  function stopRecordingInternal() {
    processorRef.current?.disconnect();
    audioCtxRef.current?.close().catch(() => {});
    streamRef.current?.getTracks().forEach((t) => t.stop());
    processorRef.current = null;
    audioCtxRef.current = null;
    streamRef.current = null;
    if (elapsedTimerRef.current) { clearInterval(elapsedTimerRef.current); elapsedTimerRef.current = null; }
  }

  function stopRecording() {
    if (!recording) return;
    stopRecordingInternal();
    setRecording(false);

    const totalLen = buffersRef.current.reduce((s, b) => s + b.length, 0);
    if (totalLen === 0) {
      setError("녹음 데이터가 없습니다");
      return;
    }
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const b of buffersRef.current) { merged.set(b, offset); offset += b.length; }
    const wavBlob = encodeWAV(merged, sampleRateRef.current);
    setRecordedWav(wavBlob);
  }

  function playRecording() {
    if (!recordedWav) return;
    if (!playbackRef.current) playbackRef.current = new Audio();
    const url = URL.createObjectURL(recordedWav);
    playbackRef.current.src = url;
    playbackRef.current.play();
  }

  function resetRecording() {
    setRecordedWav(null);
    setElapsed(0);
  }

  async function handleSubmit() {
    if (!name.trim()) { setError("이름을 입력하세요"); return; }
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;
    setBusy(true);
    setError(null);

    let result;
    if (mode === "upload") {
      if (!filePath) { setError("파일을 선택하세요"); setBusy(false); return; }
      result = await tt.voice.addLocal(filePath, name.trim(), transcript.trim());
    } else {
      if (!recordedWav) { setError("녹음을 먼저 하세요"); setBusy(false); return; }
      const buf = await recordedWav.arrayBuffer();
      const u8 = new Uint8Array(buf);
      result = await tt.voice.addFromBuffer(u8, name.trim(), transcript.trim(), saveFormat);
    }

    setBusy(false);
    if (!result.ok) { setError(result.error ?? "추가 실패"); return; }
    onAdded();
    onClose();
  }

  const canSubmit = !busy && name.trim() && (
    (mode === "upload" && filePath) ||
    (mode === "record" && recordedWav)
  );

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed", inset: 0, zIndex: 100,
        background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)",
        display: "flex", alignItems: "center", justifyContent: "center",
        animation: "fade-in 0.15s ease",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 500, background: "var(--surface)",
          border: "1px solid var(--border)", borderRadius: 16,
          padding: 28, display: "flex", flexDirection: "column", gap: 16,
        }}
      >
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>보이스 클로닝</div>
          <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
            3~10초 분량의 음성으로 즉시 클로닝됩니다
          </div>
        </div>

        {/* 모드 탭 */}
        <div style={{ display: "flex", gap: 4, padding: 4, background: "var(--surface-2)", borderRadius: 10 }}>
          {(["upload", "record"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              style={{
                flex: 1, padding: "9px 12px", borderRadius: 7,
                background: mode === m ? "var(--surface)" : "transparent",
                color: mode === m ? "var(--text)" : "var(--text-muted)",
                fontSize: 12, fontWeight: 600, cursor: "pointer",
                border: mode === m ? "1px solid var(--border)" : "1px solid transparent",
                transition: "all 0.15s",
              }}
            >
              {m === "upload" ? "📁 파일 업로드" : "🎙 직접 녹음"}
            </button>
          ))}
        </div>

        {/* 업로드 모드 */}
        {mode === "upload" && (
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            style={{
              padding: "32px 20px",
              border: `2px dashed ${dragOver ? "var(--primary)" : filePath ? "var(--primary-border)" : "var(--border)"}`,
              borderRadius: 12,
              background: dragOver ? "var(--primary-dim)" : filePath ? "rgba(0,229,255,0.05)" : "var(--surface-2)",
              cursor: "pointer", textAlign: "center", transition: "all 0.15s",
            }}
          >
            {filePath ? (
              <div>
                <div style={{ fontSize: 24, marginBottom: 8 }}>🎵</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: "var(--primary)" }}>{fileName}</div>
                <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>다른 파일을 드롭하거나 클릭</div>
              </div>
            ) : (
              <div>
                <div style={{ fontSize: 28, marginBottom: 8, opacity: 0.6 }}>📁</div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  {dragOver ? "여기에 드롭" : "음성 파일 드롭 또는 클릭"}
                </div>
                <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>WAV · MP3 · FLAC · M4A</div>
              </div>
            )}
            <input ref={fileInputRef} type="file" accept="audio/*,.wav,.mp3,.flac,.m4a" onChange={handleFilePick} style={{ display: "none" }} />
          </div>
        )}

        {/* 녹음 모드 */}
        {mode === "record" && (
          <div style={{
            padding: 20, borderRadius: 12,
            background: "var(--surface-2)", border: "1px solid var(--border)",
            display: "flex", flexDirection: "column", gap: 14, alignItems: "center",
          }}>
            {/* 녹음 상태 + 타이머 */}
            <div style={{
              fontSize: 32, fontWeight: 700,
              color: recording ? "var(--secondary)" : recordedWav ? "var(--primary)" : "var(--text-muted)",
              fontFamily: "monospace",
              display: "flex", alignItems: "center", gap: 10,
            }}>
              {recording && <RecDot />}
              {formatTime(elapsed)}
            </div>

            {/* 녹음 버튼 */}
            {!recording && !recordedWav && (
              <button
                onClick={startRecording}
                style={{
                  width: 64, height: 64, borderRadius: "50%",
                  background: "linear-gradient(135deg, var(--secondary), #B0185E)",
                  border: "none", cursor: "pointer",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 22, color: "#fff",
                  boxShadow: "0 0 20px rgba(255,45,135,0.4)",
                }}
              >
                ●
              </button>
            )}
            {recording && (
              <button
                onClick={stopRecording}
                style={{
                  width: 64, height: 64, borderRadius: "50%",
                  background: "var(--surface-3)", border: "1px solid var(--border)",
                  cursor: "pointer",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 18, color: "var(--secondary)",
                }}
              >
                ■
              </button>
            )}

            {/* 녹음 후 컨트롤 */}
            {recordedWav && !recording && (
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={playRecording} style={btnSecondary}>▶ 재생</button>
                <button onClick={resetRecording} style={btnSecondary}>↺ 다시 녹음</button>
              </div>
            )}

            <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
              {recording ? "마이크에 자연스럽게 말하세요" : recordedWav ? `${(recordedWav.size / 1024).toFixed(0)}KB` : "버튼을 눌러 녹음 시작"}
            </div>

            {/* 저장 형식 선택 */}
            {recordedWav && (
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>저장 형식:</span>
                {(["wav", "mp3"] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setSaveFormat(f)}
                    style={{
                      padding: "5px 14px", borderRadius: 6, fontSize: 11, fontWeight: 600,
                      background: saveFormat === f ? "var(--primary-dim)" : "transparent",
                      color: saveFormat === f ? "var(--primary)" : "var(--text-muted)",
                      border: `1px solid ${saveFormat === f ? "var(--primary-border)" : "var(--border)"}`,
                      cursor: "pointer",
                    }}
                  >
                    {f.toUpperCase()}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 이름 */}
        <div>
          <label style={labelStyle}>이름</label>
          <input
            type="text" value={name} onChange={(e) => setName(e.target.value)}
            placeholder="내 목소리" style={inputStyle}
          />
        </div>

        {/* Transcript */}
        <div>
          <label style={labelStyle}>녹음 내용 (선택)</label>
          <textarea
            value={transcript} onChange={(e) => setTranscript(e.target.value)}
            placeholder="비워두면 Whisper로 자동 전사. 직접 입력하면 정확도 ↑"
            rows={3}
            style={{ ...inputStyle, resize: "none", lineHeight: 1.5 }}
          />
        </div>

        {error && (
          <div style={{
            padding: "10px 12px", borderRadius: 8,
            background: "rgba(248,113,113,0.08)",
            border: "1px solid rgba(248,113,113,0.25)",
            color: "var(--error)", fontSize: 12,
          }}>
            {error}
          </div>
        )}

        <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
          <button
            onClick={onClose} disabled={busy}
            style={{
              flex: 1, padding: "11px 18px", borderRadius: 8,
              background: "transparent", border: "1px solid var(--border)",
              color: "var(--text-muted)", fontSize: 13, fontWeight: 600,
              cursor: "pointer",
            }}
          >
            취소
          </button>
          <button
            onClick={handleSubmit} disabled={!canSubmit}
            style={{
              flex: 2, padding: "11px 18px", borderRadius: 8,
              background: canSubmit ? "var(--brand-gradient)" : "var(--surface-3)",
              color: canSubmit ? "#fff" : "var(--text-dim)",
              border: "none", fontSize: 13, fontWeight: 700,
              cursor: canSubmit ? "pointer" : "not-allowed",
            }}
          >
            {busy ? "처리 중... (~30초)" : "보이스 추가"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── 유틸 ──────────────────────────────────────────────────────────────────────

function RecDot(): React.ReactElement {
  return (
    <span
      style={{
        width: 10, height: 10, borderRadius: "50%",
        background: "var(--secondary)",
        animation: "pulse-dot 1s ease-in-out infinite",
      }}
    />
  );
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec % 1) * 10);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${ms}`;
}

function encodeWAV(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, samples.length * 2, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    off += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

const labelStyle: React.CSSProperties = {
  display: "block", fontSize: 11, fontWeight: 700,
  color: "var(--text-muted)", marginBottom: 6,
  textTransform: "uppercase", letterSpacing: "0.05em",
};

const inputStyle: React.CSSProperties = {
  width: "100%", padding: "10px 12px", fontSize: 13,
  background: "var(--surface-2)", border: "1px solid var(--border)",
  borderRadius: 8, color: "var(--text)",
};

const btnSecondary: React.CSSProperties = {
  padding: "7px 14px", borderRadius: 7, fontSize: 12, fontWeight: 600,
  background: "var(--surface-3)", border: "1px solid var(--border)",
  color: "var(--text)", cursor: "pointer",
};
