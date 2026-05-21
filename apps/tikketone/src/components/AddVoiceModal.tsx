// 보이스 추가 모달 — 드래그앤드롭 + 이름 + transcript
import React, { useState, useRef } from "react";

type TikketoneWindow = {
  tikketone?: {
    voice: {
      addLocal: (audioPath: string, name: string, transcript: string) => Promise<{ ok: boolean; error?: string; voiceId?: string }>;
    };
  };
};

interface Props {
  onClose: () => void;
  onAdded: () => void;
}

export function AddVoiceModal({ onClose, onAdded }: Props): React.ReactElement {
  const [filePath, setFilePath] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>("");
  const [name, setName] = useState("");
  const [transcript, setTranscript] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(true);
  }
  function handleDragLeave() { setDragOver(false); }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) acceptFile(f);
  }

  function handleFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) acceptFile(f);
  }

  function acceptFile(f: File) {
    // Electron: File.path 사용 가능
    const path = (f as File & { path?: string }).path;
    if (!path) {
      setError("파일 경로를 읽을 수 없습니다");
      return;
    }
    setFilePath(path);
    setFileName(f.name);
    if (!name) {
      // 확장자 제거한 파일명을 기본 이름으로
      setName(f.name.replace(/\.[^.]+$/, ""));
    }
    setError(null);
  }

  async function handleSubmit() {
    if (!filePath || !name.trim()) {
      setError("파일과 이름을 입력하세요");
      return;
    }
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;
    setBusy(true);
    setError(null);
    const res = await tt.voice.addLocal(filePath, name.trim(), transcript.trim());
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? "추가 실패");
      return;
    }
    onAdded();
    onClose();
  }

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
          width: 480, background: "var(--surface)",
          border: "1px solid var(--border)", borderRadius: 16,
          padding: 28, display: "flex", flexDirection: "column", gap: 16,
        }}
      >
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>보이스 클로닝</div>
          <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
            3~10초 음성 파일을 업로드하면 즉시 클로닝됩니다
          </div>
        </div>

        {/* 드롭존 */}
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
            cursor: "pointer", textAlign: "center",
            transition: "all 0.15s",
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
              <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>
                WAV · MP3 · FLAC · M4A
              </div>
            </div>
          )}
          <input
            ref={fileInputRef} type="file"
            accept="audio/*,.wav,.mp3,.flac,.m4a"
            onChange={handleFilePick}
            style={{ display: "none" }}
          />
        </div>

        {/* 이름 */}
        <div>
          <label style={labelStyle}>이름</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="내 목소리"
            style={inputStyle}
          />
        </div>

        {/* Transcript */}
        <div>
          <label style={labelStyle}>녹음 내용 (선택)</label>
          <textarea
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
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

        {/* 버튼 */}
        <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
          <button
            onClick={onClose}
            disabled={busy}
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
            onClick={handleSubmit}
            disabled={busy || !filePath || !name.trim()}
            style={{
              flex: 2, padding: "11px 18px", borderRadius: 8,
              background: (!filePath || !name.trim() || busy) ? "var(--surface-3)" : "var(--brand-gradient)",
              color: (!filePath || !name.trim() || busy) ? "var(--text-dim)" : "#fff",
              border: "none", fontSize: 13, fontWeight: 700,
              cursor: (!filePath || !name.trim() || busy) ? "not-allowed" : "pointer",
            }}
          >
            {busy ? "처리 중... (~30초)" : "보이스 추가"}
          </button>
        </div>
      </div>
    </div>
  );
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
