// 보이스 라이브러리 — 클로닝된 목소리 목록 + 선택
import React, { useEffect, useState } from "react";
import { appState, type VoiceEntry } from "../stores/appStore";

interface CloudVoice {
  id: string;
  name: string;
  engine: string;
  status: string;
  created_at: string;
}

type TikketoneWindow = {
  tikketone?: {
    app?: {
      openExternal?: (url: string) => void;
      openPopup?: (url: string) => void;
    };
    auth?: {
      signIn?: () => Promise<{ user?: { id: string; email: string; accessToken?: string } } | null>;
      getUser?: () => Promise<{ id: string; email: string; accessToken?: string } | null>;
    };
    voice: {
      list: () => Promise<VoiceEntry[]>;
      select: (id: string) => Promise<{ ok: boolean; error?: string }>;
      delete: (id: string) => Promise<{ ok: boolean }>;
    };
    engine: {
      status: () => Promise<Parameters<typeof appState.setEngineStatus>[0]>;
    };
    cloud: {
      login: (userId: string) => Promise<{ ok: boolean }>;
      voices: (userId: string) => Promise<{ voices?: CloudVoice[]; error?: string }>;
      downloadVoice: (voiceId: string, userId: string) => Promise<{ ok: boolean; error?: string }>;
    };
    settings: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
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
  const [cloudVoices, setCloudVoices] = useState<CloudVoice[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [tab, setTab] = useState<"local" | "cloud">("local");

  useEffect(() => {
    const unsub = appState.subscribe(() => {
      setVoices(appState.getVoices());
      setSelectedId(appState.getSelectedVoiceId());
      setEngineStatus(appState.getEngineStatus());
    });
    reload();
    loadCloudUser();
    return unsub;
  }, []);

  async function loadCloudUser() {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;
    const id = await tt.settings?.get("cloudUserId") as string | null;
    if (id) {
      setUserId(id);
      await tt.cloud?.login(id);
      loadCloudVoices(id);
    }
  }

  async function loadCloudVoices(uid?: string) {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    const id = uid ?? userId;
    if (!tt || !id) return;
    const res = await tt.cloud?.voices(id);
    if (res?.voices) setCloudVoices(res.voices);
  }

  async function handleCloudLogin() {
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;
    // 이미 로그인된 경우 확인
    const user = await (tt as unknown as { auth?: { getUser: () => Promise<{ id: string; email: string } | null> } }).auth?.getUser();
    if (user) {
      setUserId(user.id);
      await tt.cloud?.login(user.id);
      loadCloudVoices(user.id);
    } else {
      alert("설정 탭에서 먼저 Google 로그인을 완료하세요.");
      appState.setPage("settings");
    }
  }

  async function handleDownload(voice: CloudVoice) {
    if (!userId) return;
    const tt = (window as unknown as TikketoneWindow).tikketone;
    if (!tt) return;
    setDownloading(voice.id);
    const res = await tt.cloud?.downloadVoice(voice.id, userId);
    if (!res?.ok) alert(res?.error ?? "다운로드 실패");
    else await reload();
    setDownloading(null);
  }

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
        <div style={{ display: "flex", gap: 8 }}>
          <button
            onClick={async () => {
              const tt = (window as unknown as TikketoneWindow).tikketone;
              if (!tt) return;
              // 로그인 안 돼있으면 먼저 Google 로그인 (PKCE 팝업)
              let user = await tt.auth?.getUser?.();
              if (!user) {
                const result = await tt.auth?.signIn?.();
                if (!result?.user) return;
                user = result.user;
              }
              // 실제 Chrome으로 voice-clone 오픈 — user_id hash로 자동 로그인
              const params = new URLSearchParams({
                user_id: user.id,
                email: user.email,
              });
              tt.app?.openExternal?.(`https://tikke.kr/voice-clone#${params.toString()}`);
            }}
            style={{ padding: "8px 16px", borderRadius: 8, background: "linear-gradient(135deg, #a855f7, #ec4899)", color: "#fff", fontSize: 12, fontWeight: 700 }}
          >
            + 보이스 클로닝
          </button>
        </div>
      </div>

      {/* 탭 */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {(["local", "cloud"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} style={{
            padding: "6px 16px", borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: "pointer",
            background: tab === t ? "var(--primary-dim)" : "transparent",
            border: `1px solid ${tab === t ? "var(--primary-border)" : "var(--border)"}`,
            color: tab === t ? "var(--primary)" : "var(--text-muted)",
          }}>
            {t === "local" ? `로컬 (${voices.length})` : `클라우드 (${cloudVoices.filter(v => v.status === "ready").length})`}
          </button>
        ))}
        {tab === "cloud" && !userId && (
          <button onClick={handleCloudLogin} style={{ padding: "6px 14px", borderRadius: 7, fontSize: 12, fontWeight: 600, background: "var(--accent-dim)", border: "1px solid rgba(236,72,153,0.3)", color: "var(--accent)", cursor: "pointer" }}>
            계정 연결
          </button>
        )}
        {tab === "cloud" && userId && (
          <button onClick={() => loadCloudVoices()} style={{ padding: "6px 14px", borderRadius: 7, fontSize: 12, background: "transparent", border: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer" }}>
            새로고침
          </button>
        )}
      </div>

      {/* 로컬 탭 */}
      {tab === "local" && (voices.length === 0 ? (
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
      ))}

      {/* 클라우드 탭 */}
      {tab === "cloud" && (
        <div>
          {!userId ? (
            <div style={{ textAlign: "center", padding: "60px 0", color: "var(--text-dim)" }}>
              <div style={{ fontSize: 32, marginBottom: 12 }}>☁️</div>
              <div style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 8 }}>tikke.kr 계정과 연결하세요</div>
              <div style={{ fontSize: 11 }}>tikke.kr/voice-clone에서 업로드한 보이스를 다운로드</div>
            </div>
          ) : cloudVoices.length === 0 ? (
            <div style={{ textAlign: "center", padding: "60px 0", color: "var(--text-dim)" }}>
              <div style={{ fontSize: 32, marginBottom: 12 }}>🎙</div>
              <div style={{ fontSize: 13 }}>클라우드에 보이스가 없습니다</div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {cloudVoices.map((v) => {
                const alreadyDownloaded = voices.some((lv) => lv.id === v.id);
                return (
                  <div key={v.id} style={{
                    display: "flex", alignItems: "center", gap: 12,
                    padding: "12px 16px",
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                  }}>
                    <div style={{ fontSize: 20 }}>🎤</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{v.name}</div>
                      <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 2 }}>
                        {v.engine === "qwen3" ? "Qwen3-TTS" : v.engine === "cosyvoice" ? "CosyVoice 2" : "Fish Speech"} · {new Date(v.created_at).toLocaleDateString("ko-KR")}
                      </div>
                    </div>
                    <div style={{
                      fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 20,
                      background: v.status === "ready" ? "rgba(52,211,153,0.1)" : "rgba(251,191,36,0.1)",
                      color: v.status === "ready" ? "var(--success)" : "var(--warning)",
                    }}>
                      {v.status === "ready" ? "준비됨" : v.status === "processing" ? "처리 중" : "대기"}
                    </div>
                    {v.status === "ready" && !alreadyDownloaded && (
                      <button
                        onClick={() => handleDownload(v)}
                        disabled={downloading === v.id}
                        style={{
                          padding: "7px 14px", borderRadius: 7, fontSize: 11, fontWeight: 600,
                          background: "var(--primary-dim)", border: "1px solid var(--primary-border)",
                          color: "var(--primary)", cursor: "pointer",
                          opacity: downloading === v.id ? 0.5 : 1,
                        }}
                      >
                        {downloading === v.id ? "..." : "↓ 다운로드"}
                      </button>
                    )}
                    {alreadyDownloaded && (
                      <span style={{ fontSize: 11, color: "var(--success)", fontWeight: 600 }}>✓ 로컬에 있음</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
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
        background: voice.engine === "qwen3" ? "rgba(168,85,247,0.2)" : voice.engine === "cosyvoice" ? "rgba(20,184,166,0.2)" : "rgba(236,72,153,0.2)",
        color: voice.engine === "qwen3" ? "#a855f7" : voice.engine === "cosyvoice" ? "#14b8a6" : "#ec4899",
        border: `1px solid ${voice.engine === "qwen3" ? "rgba(168,85,247,0.3)" : voice.engine === "cosyvoice" ? "rgba(20,184,166,0.3)" : "rgba(236,72,153,0.3)"}`,
      }}>
        {voice.engine === "qwen3" ? "Qwen3" : voice.engine === "cosyvoice" ? "CosyVoice" : "Fish"}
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
