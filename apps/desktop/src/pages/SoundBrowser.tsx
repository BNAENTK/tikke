// myinstants 프록시 브라우저 — Worker가 캐시한 사운드 검색/미리듣기/내 라이브러리에 추가
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSoundStore, type SoundFile } from "../stores/soundStore";

const WORKER = "https://api.tikke.kr";

interface BrowseItem {
  id: string;
  name: string;
  audioPath: string;
  playUrl: string;
}

type TikkeSoundIpc = {
  addFile: (file: SoundFile) => Promise<{ error?: string }>;
  newId: () => Promise<string>;
};

type TikkeSoundsBrowseIpc = {
  index: (lang: string, page: number) => Promise<{ items?: BrowseItem[]; count?: number; page?: number; error?: string }>;
  search: (q: string, page: number) => Promise<{ items?: BrowseItem[]; count?: number; page?: number; error?: string }>;
};

function getSoundIpc(): TikkeSoundIpc | null {
  return (window as unknown as { tikke?: { sound?: TikkeSoundIpc } }).tikke?.sound ?? null;
}

function getSoundsIpc(): TikkeSoundsBrowseIpc | null {
  return (window as unknown as { tikke?: { sounds?: TikkeSoundsBrowseIpc } }).tikke?.sounds ?? null;
}

function buildAudioUrl(playUrl: string): string {
  if (playUrl.startsWith("http")) return playUrl;
  return WORKER + playUrl;
}

export function SoundBrowser(): React.ReactElement {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<BrowseItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ownedFiles = useSoundStore((s) => s.files);
  const setFiles = useSoundStore((s) => s.setFiles);

  // 라이브러리에 이미 있는 audioPath 추적
  useEffect(() => {
    const existing = new Set<string>();
    for (const f of ownedFiles) {
      if (f.filePath.includes("/sounds/play?u=")) {
        const m = f.filePath.match(/[?&]u=([^&]+)/);
        if (m) existing.add(m[1]);
      }
    }
    setAdded(existing);
  }, [ownedFiles]);

  const load = useCallback(async (q: string, p: number) => {
    setLoading(true);
    setError(null);
    try {
      const ipc = getSoundsIpc();
      if (!ipc) throw new Error("사운드 IPC 사용 불가 (앱 재시작 필요)");
      const data = q.trim() ? await ipc.search(q.trim(), p) : await ipc.index("kr", p);
      if (data.error) throw new Error(data.error);
      setItems(data.items ?? []);
    } catch (err) {
      setError((err as Error).message);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load("", 1);
  }, [load]);

  function handleSearch(e: React.FormEvent): void {
    e.preventDefault();
    setPage(1);
    void load(query, 1);
  }

  function handlePage(delta: number): void {
    const next = Math.max(1, page + delta);
    setPage(next);
    void load(query, next);
  }

  function play(item: BrowseItem): void {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    const audio = new Audio(buildAudioUrl(item.playUrl));
    audio.volume = 0.8;
    audio.onended = () => setPlayingId(null);
    audio.onerror = () => {
      setPlayingId(null);
      setError(`재생 실패: ${item.name}`);
    };
    audioRef.current = audio;
    setPlayingId(item.id);
    void audio.play().catch(() => setPlayingId(null));
  }

  function stop(): void {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlayingId(null);
  }

  async function addToLibrary(item: BrowseItem): Promise<void> {
    const sound = getSoundIpc();
    if (!sound) {
      setError("사운드 IPC 사용 불가");
      return;
    }
    const id = await sound.newId();
    const file: SoundFile = {
      id,
      name: item.name,
      filePath: buildAudioUrl(item.playUrl),
      durationMs: null,
      volume: 1,
      createdAt: Date.now(),
    };
    const result = await sound.addFile(file);
    if (result.error) {
      setError(result.error);
      return;
    }
    // 라이브러리 리로드
    const ipc = (window as unknown as { tikke?: { sound?: { listFiles: () => Promise<SoundFile[]> } } }).tikke?.sound;
    if (ipc) setFiles(await ipc.listFiles());
  }

  useEffect(() => {
    return () => {
      if (audioRef.current) audioRef.current.pause();
    };
  }, []);

  return (
    <div style={{ padding: 24, flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>사운드 브라우저</h1>
        <p style={{ color: "var(--text-muted)", fontSize: 12 }}>
          한국 인기 사운드 검색 · 미리듣기 · 내 사운드에 추가 (서버 캐시 프록시)
        </p>
      </div>

      <form
        onSubmit={handleSearch}
        style={{ display: "flex", gap: 8 }}
      >
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="검색어 (예: 박수, 부저, 효과음)"
          style={{
            flex: 1, padding: "9px 12px", borderRadius: 8,
            background: "var(--surface)", border: "1px solid var(--border)",
            color: "var(--text)", fontSize: 13,
          }}
        />
        <button
          type="submit"
          style={{
            padding: "9px 18px", borderRadius: 8, border: "none",
            background: "var(--primary)", color: "#000",
            cursor: "pointer", fontSize: 13, fontWeight: 700,
          }}
        >
          검색
        </button>
        <button
          type="button"
          onClick={() => { setQuery(""); setPage(1); void load("", 1); }}
          style={{
            padding: "9px 14px", borderRadius: 8,
            background: "transparent", border: "1px solid var(--border)",
            color: "var(--text-muted)", cursor: "pointer", fontSize: 13,
          }}
        >
          인기
        </button>
      </form>

      {error && (
        <div style={{ padding: "8px 12px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.3)", borderRadius: 8, fontSize: 12, color: "#FF5577" }}>
          {error}
        </div>
      )}

      <div style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
        gap: 10,
      }}>
        {loading && items.length === 0 && (
          <div style={{ gridColumn: "1 / -1", color: "var(--text-muted)", fontSize: 13, padding: 20, textAlign: "center" }}>
            불러오는 중...
          </div>
        )}
        {!loading && items.length === 0 && (
          <div style={{ gridColumn: "1 / -1", color: "var(--text-muted)", fontSize: 13, padding: 20, textAlign: "center" }}>
            결과 없음.
          </div>
        )}
        {items.map((item) => {
          const playing = playingId === item.id;
          const m = item.playUrl.match(/[?&]u=([^&]+)/);
          const uKey = m ? m[1] : "";
          const alreadyAdded = added.has(uKey);
          return (
            <div
              key={item.id}
              style={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: 10,
                padding: 12,
                display: "flex",
                flexDirection: "column",
                gap: 8,
                minHeight: 92,
              }}
            >
              <div style={{
                fontSize: 13, fontWeight: 600, color: "var(--text)",
                overflow: "hidden", textOverflow: "ellipsis",
                display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
              }}>
                {item.name}
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: "auto" }}>
                <button
                  onClick={() => (playing ? stop() : play(item))}
                  style={{
                    flex: 1, padding: "6px 0", borderRadius: 6, border: "none",
                    background: playing ? "var(--secondary, #FF2D87)" : "rgba(0,229,255,0.15)",
                    color: playing ? "#fff" : "#00E5FF",
                    cursor: "pointer", fontSize: 12, fontWeight: 600,
                  }}
                >
                  {playing ? "■ 정지" : "▶ 재생"}
                </button>
                <button
                  onClick={() => void addToLibrary(item)}
                  disabled={alreadyAdded}
                  style={{
                    flex: 1, padding: "6px 0", borderRadius: 6, border: "none",
                    background: alreadyAdded ? "rgba(255,255,255,0.06)" : "rgba(124,58,237,0.18)",
                    color: alreadyAdded ? "var(--text-dim)" : "#C7A6FF",
                    cursor: alreadyAdded ? "default" : "pointer",
                    fontSize: 12, fontWeight: 600,
                  }}
                >
                  {alreadyAdded ? "✓ 추가됨" : "+ 내 사운드"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ display: "flex", justifyContent: "center", gap: 12, paddingTop: 8 }}>
        <button
          onClick={() => handlePage(-1)}
          disabled={page <= 1 || loading}
          style={{
            padding: "8px 16px", borderRadius: 7,
            background: "transparent", border: "1px solid var(--border)",
            color: page <= 1 ? "var(--text-dim)" : "var(--text-muted)",
            cursor: page <= 1 ? "default" : "pointer", fontSize: 12,
          }}
        >
          ← 이전
        </button>
        <span style={{ alignSelf: "center", color: "var(--text-muted)", fontSize: 12 }}>
          페이지 {page}
        </span>
        <button
          onClick={() => handlePage(1)}
          disabled={loading || items.length === 0}
          style={{
            padding: "8px 16px", borderRadius: 7,
            background: "transparent", border: "1px solid var(--border)",
            color: "var(--text-muted)", cursor: "pointer", fontSize: 12,
          }}
        >
          다음 →
        </button>
      </div>
    </div>
  );
}
