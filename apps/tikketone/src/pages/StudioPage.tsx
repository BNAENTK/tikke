// Tikketone 메인 스튜디오 — Supertone 스타일 단일 페이지 (보이스 + 합성 + 재생)
import React, { useEffect, useRef, useState } from "react";
import { appState, type VoiceEntry } from "../stores/appStore";
import { AddVoiceModal } from "../components/AddVoiceModal";

type TikketoneWindow = {
  tikketone?: {
    voice: {
      list: () => Promise<VoiceEntry[]>;
      select: (id: string) => Promise<{ ok: boolean; error?: string }>;
    };
    engine: {
      status: () => Promise<Parameters<typeof appState.setEngineStatus>[0]>;
      initialize: (type: "qwen3" | "fish") => Promise<{ ok: boolean; error?: string }>;
    };
    tts: {
      synthesize: (text: string, voiceId?: string) => Promise<{
        audioBase64?: string;
        error?: string;
        duration?: number;
        format?: string;
        mimeType?: string;
      }>;
    };
    app?: { openExternal?: (url: string) => void };
  };
};

interface HistoryItem {
  id: string;
  text: string;
  voiceName: string;
  url: string;
  duration: number;
  timestamp: number;
  format: string;
}

export function StudioPage(): React.ReactElement {
  const tt = (window as unknown as TikketoneWindow).tikketone;

  const [voices, setVoices] = useState<VoiceEntry[]>(appState.getVoices());
  const [selectedId, setSelectedId] = useState<string | null>(appState.getSelectedVoiceId());
  const [engineStatus, setEngineStatus] = useState(appState.getEngineStatus());
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [showAddModal, setShowAddModal] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  async function refreshVoices() {
    const tt2 = (window as unknown as TikketoneWindow).tikketone;
    if (!tt2) return;
    const list = await tt2.voice.list();
    appState.setVoices(list);
  }

  useEffect(() => {
    const unsub = appState.subscribe(() => {
      setVoices(appState.getVoices());
      setSelectedId(appState.getSelectedVoiceId());
      setEngineStatus(appState.getEngineStatus());
    });
    return unsub;
  }, []);

  const selectedVoice = voices.find((v) => v.id === selectedId);

  async function handleSelectVoice(id: string) {
    if (!tt) return;
    if (engineStatus.status !== "ready") {
      setError("먼저 엔진을 초기화하세요");
      return;
    }
    const res = await tt.voice.select(id);
    if (res.ok) {
      appState.setSelectedVoiceId(id);
      const status = await tt.engine.status();
      appState.setEngineStatus(status);
    } else {
      setError(res.error ?? "보이스 로드 실패");
    }
  }

  async function handleInitialize() {
    if (!tt) return;
    setInitializing(true);
    setError(null);
    const result = await tt.engine.initialize("qwen3");
    const status = await tt.engine.status();
    appState.setEngineStatus(status);
    if (!result.ok) setError(result.error ?? "초기화 실패");
    setInitializing(false);
  }

  async function handleGenerate() {
    if (!text.trim() || busy || !tt) return;
    if (engineStatus.status !== "ready") {
      setError("엔진을 먼저 초기화하세요");
      return;
    }
    if (!selectedId) {
      setError("보이스를 먼저 선택하세요");
      return;
    }

    setBusy(true);
    setError(null);
    const result = await tt.tts.synthesize(text.trim(), selectedId);
    setBusy(false);

    if (result.error) {
      setError(result.error);
      return;
    }
    if (!result.audioBase64) return;

    const mime = result.mimeType ?? "audio/wav";
    const fmt = result.format ?? "wav";
    const blob = base64ToBlob(result.audioBase64, mime);
    const url = URL.createObjectURL(blob);

    const item: HistoryItem = {
      id: `gen_${Date.now()}`,
      text: text.trim(),
      voiceName: selectedVoice?.name ?? "보이스",
      url,
      duration: result.duration ?? 0,
      timestamp: Date.now(),
      format: fmt,
    };
    setHistory((prev) => [item, ...prev].slice(0, 20));
    playItem(item);
  }

  function playItem(item: HistoryItem) {
    if (!audioRef.current) return;
    audioRef.current.src = item.url;
    audioRef.current.play();
    setPlayingId(item.id);
  }

  function downloadItem(item: HistoryItem) {
    const a = document.createElement("a");
    a.href = item.url;
    const safeText = item.text.slice(0, 30).replace(/[\\/:*?"<>|]/g, "_");
    a.download = `tikketone_${safeText}.${item.format}`;
    a.click();
  }

  function deleteItem(id: string) {
    setHistory((prev) => prev.filter((h) => h.id !== id));
    if (playingId === id && audioRef.current) {
      audioRef.current.pause();
      setPlayingId(null);
    }
  }

  const canGenerate = text.trim() && engineStatus.status === "ready" && selectedId && !busy;

  return (
    <div style={{
      flex: 1, overflow: "auto",
      display: "grid", gridTemplateColumns: "1fr 320px",
      background: "var(--bg)",
    }}>
      {/* 메인 영역 */}
      <div style={{ padding: "32px 40px", display: "flex", flexDirection: "column", gap: 24 }}>

        {/* 엔진 상태 카드 (준비 안 된 경우만) */}
        {engineStatus.status !== "ready" && (
          <div style={{
            background: "linear-gradient(135deg, rgba(168,85,247,0.15), rgba(20,184,166,0.1))",
            border: "1px solid rgba(168,85,247,0.3)",
            borderRadius: 16, padding: 24,
            display: "flex", alignItems: "center", justifyContent: "space-between",
          }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>
                {engineStatus.status === "loading" ? "엔진 로딩 중..." : "엔진을 시작하세요"}
              </div>
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                Qwen3-TTS Base 모델을 GPU에 로드합니다 (약 10초)
              </div>
            </div>
            <button
              onClick={handleInitialize}
              disabled={initializing || engineStatus.status === "loading"}
              style={btnPrimary(initializing)}
            >
              {initializing ? "초기화 중..." : "시작"}
            </button>
          </div>
        )}

        {/* 보이스 선택 캐러셀 */}
        <div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <div style={{ ...sectionLabel, marginBottom: 0 }}>보이스</div>
            <button
              onClick={() => setShowAddModal(true)}
              style={{
                fontSize: 11, fontWeight: 600, padding: "5px 10px", borderRadius: 6,
                background: "var(--primary-dim)", border: "1px solid var(--primary-border)",
                color: "var(--primary)", cursor: "pointer",
              }}
            >
              + 보이스 추가
            </button>
          </div>
          <div style={{
            display: "flex", gap: 10, overflowX: "auto",
            paddingBottom: 4,
          }}>
            {voices.map((v) => (
              <VoiceCard
                key={v.id}
                voice={v}
                selected={selectedId === v.id}
                onClick={() => handleSelectVoice(v.id)}
              />
            ))}
            {/* + 카드 (드롭존) */}
            <AddVoiceDropCard onClick={() => setShowAddModal(true)} />
          </div>
        </div>

        {/* 텍스트 입력 카드 */}
        <div style={{
          background: "var(--surface)", borderRadius: 16,
          border: "1px solid var(--border)", padding: 20,
          flex: 1, display: "flex", flexDirection: "column", minHeight: 280,
        }}>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={selectedVoice
              ? `${selectedVoice.name}의 목소리로 읽을 텍스트를 입력하세요...`
              : "보이스를 먼저 선택하세요"}
            style={{
              flex: 1, border: "none", background: "transparent",
              fontSize: 18, lineHeight: 1.65, resize: "none",
              fontFamily: "inherit", outline: "none", color: "var(--text)",
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleGenerate();
            }}
          />
          <div style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            paddingTop: 12, borderTop: "1px solid var(--border)",
          }}>
            <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
              {text.length}자 · Ctrl+Enter로 빠른 생성
            </div>
            <button
              onClick={handleGenerate}
              disabled={!canGenerate}
              style={btnGenerate(!canGenerate)}
            >
              {busy ? (
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Spinner />합성 중...
                </span>
              ) : (
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <PlayIcon />생성
                </span>
              )}
            </button>
          </div>
        </div>

        {error && (
          <div style={{
            padding: "12px 16px", borderRadius: 10,
            background: "rgba(248,113,113,0.08)",
            border: "1px solid rgba(248,113,113,0.25)",
            color: "var(--error)", fontSize: 13,
          }}>
            {error}
          </div>
        )}
      </div>

      {/* 우측 히스토리 패널 */}
      <div style={{
        borderLeft: "1px solid var(--border)",
        padding: "32px 24px", display: "flex", flexDirection: "column", gap: 16,
        background: "var(--surface)",
        overflow: "hidden",
      }}>
        <div style={sectionLabel}>최근 생성</div>
        {history.length === 0 ? (
          <div style={{
            padding: 24, textAlign: "center",
            color: "var(--text-dim)", fontSize: 12,
          }}>
            생성된 오디오가 여기에 표시됩니다
          </div>
        ) : (
          <div style={{
            display: "flex", flexDirection: "column", gap: 8,
            overflowY: "auto", flex: 1,
          }}>
            {history.map((h) => (
              <HistoryCard
                key={h.id}
                item={h}
                playing={playingId === h.id}
                onPlay={() => playItem(h)}
                onDownload={() => downloadItem(h)}
                onDelete={() => deleteItem(h.id)}
              />
            ))}
          </div>
        )}
      </div>

      <audio
        ref={audioRef}
        onEnded={() => { setPlayingId(null); setProgress(0); }}
        onTimeUpdate={(e) => {
          const a = e.currentTarget;
          if (a.duration) setProgress(a.currentTime / a.duration);
        }}
        style={{ display: "none" }}
      />

      {showAddModal && (
        <AddVoiceModal
          onClose={() => setShowAddModal(false)}
          onAdded={() => { void refreshVoices(); }}
        />
      )}
    </div>
  );
}

// ── 추가 카드 (캐러셀 끝) ───────────────────────────────────────────────────

function AddVoiceDropCard({ onClick }: { onClick: () => void }): React.ReactElement {
  const [dragOver, setDragOver] = useState(false);
  return (
    <button
      onClick={onClick}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); onClick(); }}
      style={{
        flexShrink: 0, width: 92, padding: "12px 8px",
        background: dragOver ? "var(--primary-dim)" : "transparent",
        border: `1px dashed ${dragOver ? "var(--primary)" : "var(--border)"}`,
        borderRadius: 12, cursor: "pointer",
        display: "flex", flexDirection: "column", alignItems: "center", gap: 6,
        transition: "all 0.15s",
      }}
    >
      <div style={{
        width: 48, height: 48, borderRadius: "50%",
        background: "var(--surface-2)",
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 24, color: "var(--text-muted)",
      }}>
        +
      </div>
      <div style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 600 }}>
        추가
      </div>
    </button>
  );
}

// ── 보이스 카드 ────────────────────────────────────────────────────────────────

function VoiceCard({ voice, selected, onClick }: {
  voice: VoiceEntry;
  selected: boolean;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button
      onClick={onClick}
      style={{
        flexShrink: 0, width: 92, padding: "12px 8px",
        background: selected
          ? "linear-gradient(135deg, rgba(168,85,247,0.25), rgba(20,184,166,0.15))"
          : "var(--surface)",
        border: `1px solid ${selected ? "rgba(168,85,247,0.5)" : "var(--border)"}`,
        borderRadius: 12, cursor: "pointer",
        display: "flex", flexDirection: "column", alignItems: "center", gap: 6,
        transition: "all 0.15s",
      }}
    >
      <div style={{
        width: 48, height: 48, borderRadius: "50%",
        background: selected
          ? "linear-gradient(135deg, #a855f7, #14b8a6)"
          : "var(--surface-2)",
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 20,
      }}>
        🎙
      </div>
      <div style={{
        fontSize: 11, fontWeight: 600,
        color: selected ? "var(--text)" : "var(--text-muted)",
        maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
      }}>
        {voice.name}
      </div>
    </button>
  );
}

// ── 히스토리 카드 ──────────────────────────────────────────────────────────────

function HistoryCard({ item, playing, onPlay, onDownload, onDelete }: {
  item: HistoryItem;
  playing: boolean;
  onPlay: () => void;
  onDownload: () => void;
  onDelete: () => void;
}): React.ReactElement {
  return (
    <div style={{
      padding: 12, borderRadius: 10,
      background: playing ? "rgba(168,85,247,0.1)" : "var(--surface-2)",
      border: `1px solid ${playing ? "rgba(168,85,247,0.3)" : "var(--border)"}`,
      display: "flex", flexDirection: "column", gap: 8,
    }}>
      <div style={{
        fontSize: 12, lineHeight: 1.4,
        display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
        overflow: "hidden",
      }}>
        {item.text}
      </div>
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        fontSize: 10, color: "var(--text-dim)",
      }}>
        <span>{item.voiceName} · {item.duration.toFixed(1)}초 · {item.format.toUpperCase()}</span>
        <span>{fmtTimeAgo(item.timestamp)}</span>
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        <button onClick={onPlay} style={btnHistory(playing)}>
          {playing ? "■" : "▶"}
        </button>
        <button onClick={onDownload} style={btnHistory(false)}>↓</button>
        <button onClick={onDelete} style={{ ...btnHistory(false), marginLeft: "auto", color: "var(--text-dim)" }}>✕</button>
      </div>
    </div>
  );
}

// ── 유틸 ──────────────────────────────────────────────────────────────────────

function Spinner(): React.ReactElement {
  return (
    <div style={{
      width: 14, height: 14, border: "2px solid rgba(255,255,255,0.3)",
      borderTopColor: "#fff", borderRadius: "50%",
      animation: "spin 0.8s linear infinite",
    }} />
  );
}

function PlayIcon(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
      <path d="M4 2 L13 8 L4 14 Z" />
    </svg>
  );
}

function base64ToBlob(b64: string, mime: string): Blob {
  const bytes = atob(b64);
  const arr = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

function fmtTimeAgo(ts: number): string {
  const d = (Date.now() - ts) / 1000;
  if (d < 60) return `${Math.floor(d)}초 전`;
  if (d < 3600) return `${Math.floor(d / 60)}분 전`;
  return `${Math.floor(d / 3600)}시간 전`;
}

// ── 스타일 ────────────────────────────────────────────────────────────────────

const sectionLabel: React.CSSProperties = {
  fontSize: 10, fontWeight: 700, letterSpacing: "0.08em",
  color: "var(--text-muted)", textTransform: "uppercase",
  marginBottom: 10,
};

function btnPrimary(disabled: boolean): React.CSSProperties {
  return {
    padding: "10px 24px", borderRadius: 10,
    background: "linear-gradient(135deg, #a855f7, #14b8a6)",
    color: "#fff", fontSize: 13, fontWeight: 700,
    border: "none", cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.6 : 1,
  };
}

function btnGenerate(disabled: boolean): React.CSSProperties {
  return {
    padding: "10px 28px", borderRadius: 10,
    background: disabled ? "var(--surface-2)" : "linear-gradient(135deg, #a855f7, #14b8a6)",
    color: disabled ? "var(--text-dim)" : "#fff",
    fontSize: 13, fontWeight: 700,
    border: "none", cursor: disabled ? "not-allowed" : "pointer",
    transition: "all 0.15s",
  };
}

function btnHistory(active: boolean): React.CSSProperties {
  return {
    width: 28, height: 28, borderRadius: 6,
    background: active ? "rgba(168,85,247,0.3)" : "var(--surface)",
    border: "1px solid var(--border)",
    color: active ? "#a855f7" : "var(--text-muted)",
    fontSize: 11, cursor: "pointer",
    display: "flex", alignItems: "center", justifyContent: "center",
  };
}
