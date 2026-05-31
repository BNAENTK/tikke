// 사운드 선택 모달 — [Myinstants 검색] / [내 파일] 토글. 선물→사운드 빌더에서 사운드 고를 때 사용.
import React, { useCallback, useEffect, useRef, useState } from "react";

const WORKER = "https://api.tikke.kr";

export interface PickedSound {
  name: string;
  filePath: string; // 원격 URL(Myinstants) 또는 로컬 경로
  durationMs: number | null;
}

interface BrowseItem {
  id: string;
  name: string;
  audioPath: string;
  playUrl: string;
}

type SoundsIpc = {
  index: (lang: string, page: number) => Promise<{ items?: BrowseItem[]; error?: string }>;
  search: (q: string, page: number) => Promise<{ items?: BrowseItem[]; error?: string }>;
};

type SoundFileIpc = {
  openDialog: () => Promise<{ canceled: boolean; paths: string[] }>;
};

function getSoundsIpc(): SoundsIpc | null {
  return (window as unknown as { tikke?: { sounds?: SoundsIpc } }).tikke?.sounds ?? null;
}

function getSoundIpc(): SoundFileIpc | null {
  return (window as unknown as { tikke?: { sound?: SoundFileIpc } }).tikke?.sound ?? null;
}

function buildAudioUrl(playUrl: string): string {
  return playUrl.startsWith("http") ? playUrl : WORKER + playUrl;
}

function basename(filePath: string): string {
  return filePath.replace(/\\/g, "/").split("/").pop() ?? filePath;
}

export function SoundPicker({ open, onClose, onSelect }: {
  open: boolean;
  onClose: () => void;
  onSelect: (sound: PickedSound) => void;
}): React.ReactElement | null {
  const [mode, setMode] = useState<"search" | "local">("search");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<BrowseItem[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const load = useCallback(async (q: string, p: number) => {
    const ipc = getSoundsIpc();
    if (!ipc) { setError("사운드 IPC 사용 불가 (앱 재시작 필요)"); return; }
    setLoading(true);
    setError(null);
    try {
      const data = q.trim() ? await ipc.search(q.trim(), p) : await ipc.index("kr", p);
      if (data.error) throw new Error(data.error);
      setItems(data.items ?? []);
    } catch (e) {
      setError((e as Error).message);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && mode === "search") void load("", 1);
    // 닫힐 때 미리듣기 중지
    if (!open && audioRef.current) { audioRef.current.pause(); setPlayingId(null); }
  }, [open, mode, load]);

  useEffect(() => () => { if (audioRef.current) audioRef.current.pause(); }, []);

  function preview(item: BrowseItem): void {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.currentTime = 0; }
    if (playingId === item.id) { setPlayingId(null); return; }
    const audio = new Audio(buildAudioUrl(item.playUrl));
    audio.volume = 0.8;
    audio.onended = () => setPlayingId(null);
    audio.onerror = () => { setPlayingId(null); setError(`재생 실패: ${item.name}`); };
    audioRef.current = audio;
    setPlayingId(item.id);
    void audio.play().catch(() => setPlayingId(null));
  }

  function pickRemote(item: BrowseItem): void {
    if (audioRef.current) audioRef.current.pause();
    setPlayingId(null);
    onSelect({ name: item.name, filePath: buildAudioUrl(item.playUrl), durationMs: null });
    onClose();
  }

  async function pickLocal(): Promise<void> {
    const ipc = getSoundIpc();
    if (!ipc) { setError("파일 선택 IPC 사용 불가"); return; }
    const res = await ipc.openDialog();
    if (res.canceled || res.paths.length === 0) return;
    const filePath = res.paths[0];
    onSelect({ name: basename(filePath).replace(/\.[^.]+$/, ""), filePath, durationMs: null });
    onClose();
  }

  if (!open) return null;

  const tabBtn = (m: "search" | "local", label: string): React.ReactElement => (
    <button onClick={() => setMode(m)} style={{
      padding: "7px 16px", background: mode === m ? "rgba(0,242,234,0.12)" : "transparent",
      border: "none", borderBottom: `2px solid ${mode === m ? "var(--primary)" : "transparent"}`,
      color: mode === m ? "var(--primary)" : "var(--text-muted)", cursor: "pointer",
      fontSize: 13, fontWeight: mode === m ? 700 : 400,
    }}>{label}</button>
  );

  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.6)",
      display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
    }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        width: "min(720px, 100%)", maxHeight: "80vh", display: "flex", flexDirection: "column",
        background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12,
        boxShadow: "0 20px 60px rgba(0,0,0,0.5)", overflow: "hidden",
      }}>
        {/* 헤더 */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 18px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ fontSize: 15, fontWeight: 700 }}>사운드 선택</div>
          <button onClick={onClose} style={{ background: "none", border: "none", color: "var(--text-muted)", fontSize: 18, cursor: "pointer" }}>✕</button>
        </div>

        {/* 탭 */}
        <div style={{ display: "flex", borderBottom: "1px solid var(--border)", padding: "0 12px" }}>
          {tabBtn("search", "🔎 Myinstants 검색")}
          {tabBtn("local", "📁 내 파일")}
        </div>

        {error && (
          <div style={{ margin: "10px 18px 0", padding: "8px 12px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.3)", borderRadius: 8, fontSize: 12, color: "#FF5577" }}>{error}</div>
        )}

        {mode === "search" ? (
          <div style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
            <form onSubmit={(e) => { e.preventDefault(); setPage(1); void load(query, 1); }} style={{ display: "flex", gap: 8, padding: "12px 18px" }}>
              <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="검색어 (예: 박수, 부저, 효과음)"
                style={{ flex: 1, padding: "9px 12px", borderRadius: 8, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)", fontSize: 13, outline: "none" }} />
              <button type="submit" style={{ padding: "9px 18px", borderRadius: 8, border: "none", background: "var(--primary)", color: "#000", cursor: "pointer", fontSize: 13, fontWeight: 700 }}>검색</button>
              <button type="button" onClick={() => { setQuery(""); setPage(1); void load("", 1); }} style={{ padding: "9px 14px", borderRadius: 8, background: "transparent", border: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer", fontSize: 13 }}>인기</button>
            </form>

            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0 18px 12px", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 10, alignContent: "start" }}>
              {loading && items.length === 0 && <div style={{ gridColumn: "1 / -1", textAlign: "center", padding: 20, color: "var(--text-muted)", fontSize: 13 }}>불러오는 중...</div>}
              {!loading && items.length === 0 && <div style={{ gridColumn: "1 / -1", textAlign: "center", padding: 20, color: "var(--text-muted)", fontSize: 13 }}>결과 없음.</div>}
              {items.map((item) => {
                const playing = playingId === item.id;
                return (
                  <div key={item.id} style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 10, padding: 12, display: "flex", flexDirection: "column", gap: 8, minHeight: 88 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{item.name}</div>
                    <div style={{ display: "flex", gap: 6, marginTop: "auto" }}>
                      <button onClick={() => preview(item)} style={{ flex: 1, padding: "6px 0", borderRadius: 6, border: "none", background: playing ? "var(--secondary, #FF2D87)" : "rgba(0,229,255,0.15)", color: playing ? "#fff" : "#00E5FF", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>{playing ? "■ 정지" : "▶ 미리듣기"}</button>
                      <button onClick={() => pickRemote(item)} style={{ flex: 1, padding: "6px 0", borderRadius: 6, border: "none", background: "rgba(0,242,234,0.18)", color: "var(--primary)", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>선택</button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div style={{ display: "flex", justifyContent: "center", gap: 12, padding: "8px 0 14px", borderTop: "1px solid var(--border)" }}>
              <button onClick={() => { const p = Math.max(1, page - 1); setPage(p); void load(query, p); }} disabled={page <= 1 || loading} style={{ padding: "7px 14px", borderRadius: 7, background: "transparent", border: "1px solid var(--border)", color: page <= 1 ? "var(--text-dim)" : "var(--text-muted)", cursor: page <= 1 ? "default" : "pointer", fontSize: 12 }}>← 이전</button>
              <span style={{ alignSelf: "center", color: "var(--text-muted)", fontSize: 12 }}>페이지 {page}</span>
              <button onClick={() => { const p = page + 1; setPage(p); void load(query, p); }} disabled={loading || items.length === 0} style={{ padding: "7px 14px", borderRadius: 7, background: "transparent", border: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}>다음 →</button>
            </div>
          </div>
        ) : (
          <div style={{ padding: 32, display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}>
            <div style={{ fontSize: 13, color: "var(--text-muted)", textAlign: "center" }}>
              내 컴퓨터의 mp3 / wav / ogg / m4a / flac 파일을 사운드로 사용합니다.
            </div>
            <button onClick={() => void pickLocal()} style={{ padding: "10px 24px", borderRadius: 8, border: "none", background: "var(--primary)", color: "#000", cursor: "pointer", fontSize: 13, fontWeight: 700 }}>📁 파일 선택</button>
          </div>
        )}
      </div>
    </div>
  );
}
