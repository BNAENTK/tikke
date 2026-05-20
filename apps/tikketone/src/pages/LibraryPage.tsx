// 보이스 라이브러리 — 클로닝된 목소리 목록 + 선택
import React, { useEffect, useState } from "react";
import { appState, type VoiceEntry } from "../stores/appStore";

type TikketoneWindow = {
  tikketone?: {
    voice: {
      list: () => Promise<VoiceEntry[]>;
      select: (id: string) => Promise<{ ok: boolean; error?: string }>;
      delete: (id: string) => Promise<{ ok: boolean }>;
    };
    engine: {
      status: () => Promise<Parameters<typeof appState.setEngineStatus>[0]>;
    };
  };
};

function fmtBytes(b: number): string {
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)}KB`;
  return `${(b / (1024 * 1024)).toFixed(1)}MB`;
}

function fmtDate(ts: number): string {
  return new Date(ts).toLocaleDateString("ko-KR", { month: "short", day: "numeric" });
}

export function LibraryPage(): React.ReactElement {
  const [voices, setVoices] = useState<VoiceEntry[]>(appState.getVoices());
  const [selectedId, setSelectedId] = useState<string | null>(appState.getSelectedVoiceId());
  const [loading, setLoading] = useState<string | null>(null);
  const [engineStatus, setEngineStatus] = useState(appState.getEngineStatus());

  useEffect(() => {
    const unsub = appState.subscribe(() => {
      setVoices(appState.getVoices());
      setSelectedId(appState.getSelectedVoiceId());
      setEngineStatus(appState.getEngineStatus());
    });
    reload();
    return unsub;
  }, []);

  async function reload() {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;
    const list = await tt.voice.list();
    appState.setVoices(list);
  }

  async function handleSelect(voiceId: string) {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;
    if (engineStatus.status !== "ready") {
      alert("먼저 설정에서 TTS 엔진을 초기화하세요.");
      return;
    }
    setLoading(voiceId);
    const res = await tt.voice.select(voiceId);
    if (res.ok) {
      appState.setSelectedVoiceId(voiceId);
      const status = await tt.engine.status();
      appState.setEngineStatus(status);
    } else {
      alert(res.error ?? "목소리 로드 실패");
    }
    setLoading(null);
  }

  async function handleDelete(voiceId: string) {
    if (!confirm("이 목소리를 삭제할까요?")) return;
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;
    await tt.voice.delete(voiceId);
    await reload();
  }

  return (
    <div style={{ padding: 24, flex: 1, overflowY: "auto" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <h1 style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>보이스 라이브러리</h1>
          <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
            tikke.kr에서 클로닝한 목소리를 다운로드하고 선택하세요
          </p>
        </div>
        <button
          onClick={() => window.open("https://tikke.kr/voice-clone", "_blank")}
          style={{
            padding: "8px 16px",
            borderRadius: 8,
            background: "linear-gradient(135deg, #a855f7, #ec4899)",
            color: "#fff",
            fontSize: 12,
            fontWeight: 700,
          }}
        >
          + 보이스 클로닝
        </button>
      </div>

      {voices.length === 0 ? (
        <EmptyState />
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 12 }}>
          {voices.map((v) => (
            <VoiceCard
              key={v.id}
              voice={v}
              selected={selectedId === v.id}
              loading={loading === v.id}
              onSelect={() => handleSelect(v.id)}
              onDelete={() => handleDelete(v.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function EmptyState(): React.ReactElement {
  return (
    <div style={{
      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
      height: 300, gap: 12, color: "var(--text-dim)",
    }}>
      <div style={{ fontSize: 40 }}>🎙</div>
      <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-muted)" }}>클로닝된 목소리가 없습니다</div>
      <div style={{ fontSize: 12 }}>tikke.kr에서 목소리를 클로닝하고 다운로드하세요</div>
    </div>
  );
}

interface VoiceCardProps {
  voice: VoiceEntry;
  selected: boolean;
  loading: boolean;
  onSelect: () => void;
  onDelete: () => void;
}

function VoiceCard({ voice, selected, loading, onSelect, onDelete }: VoiceCardProps): React.ReactElement {
  return (
    <div
      style={{
        background: selected ? "var(--primary-dim)" : "var(--surface)",
        border: `1px solid ${selected ? "var(--primary-border)" : "var(--border)"}`,
        borderRadius: 12,
        padding: 16,
        cursor: "pointer",
        transition: "all 0.15s",
        position: "relative",
      }}
      onClick={onSelect}
    >
      {/* 엔진 배지 */}
      <div style={{
        position: "absolute", top: 10, right: 10,
        fontSize: 9, fontWeight: 700, padding: "2px 6px",
        borderRadius: 4, letterSpacing: "0.05em",
        background: voice.engine === "qwen3" ? "rgba(168,85,247,0.2)" : "rgba(236,72,153,0.2)",
        color: voice.engine === "qwen3" ? "#a855f7" : "#ec4899",
        border: `1px solid ${voice.engine === "qwen3" ? "rgba(168,85,247,0.3)" : "rgba(236,72,153,0.3)"}`,
      }}>
        {voice.engine === "qwen3" ? "Qwen3" : "Fish"}
      </div>

      {/* 아이콘 */}
      <div style={{
        width: 44, height: 44, borderRadius: 10, marginBottom: 10,
        background: selected
          ? "linear-gradient(135deg, rgba(168,85,247,0.4), rgba(236,72,153,0.4))"
          : "var(--surface-3)",
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 20,
      }}>
        🎤
      </div>

      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4, paddingRight: 40 }}>
        {voice.name}
      </div>
      <div style={{ fontSize: 10, color: "var(--text-dim)" }}>
        {fmtBytes(voice.size)} · {fmtDate(voice.createdAt)}
      </div>

      {loading && (
        <div style={{
          position: "absolute", inset: 0, borderRadius: 12,
          background: "rgba(10,10,20,0.7)",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 11, color: "var(--primary)",
        }}>
          로딩 중...
        </div>
      )}

      {selected && !loading && (
        <div style={{
          marginTop: 8, fontSize: 11, color: "var(--primary)",
          fontWeight: 600, display: "flex", alignItems: "center", gap: 4,
        }}>
          <span>✓</span> 사용 중
        </div>
      )}

      {/* 삭제 버튼 */}
      <button
        onClick={(e) => { e.stopPropagation(); onDelete(); }}
        style={{
          position: "absolute", bottom: 10, right: 10,
          width: 24, height: 24, borderRadius: 6,
          background: "transparent", color: "var(--text-dim)",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 12, transition: "all 0.15s",
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.background = "rgba(248,113,113,0.15)";
          e.currentTarget.style.color = "var(--error)";
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = "transparent";
          e.currentTarget.style.color = "var(--text-dim)";
        }}
      >
        ✕
      </button>
    </div>
  );
}
