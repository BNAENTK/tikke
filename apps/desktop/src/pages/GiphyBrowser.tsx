// Giphy GIF 검색 브라우저 — 검색해서 고른 GIF를 방송 오버레이에 고정 표시(지울 때까지)
import React, { useCallback, useState } from "react";

interface GiphyResult {
  id: string;
  title: string;
  preview: string;
  full: string;
  width: number;
  height: number;
}

type TikkeGiphyIpc = {
  search: (q: string) => Promise<{ gifs?: GiphyResult[]; error?: string }>;
};

type TikkeOverlayIpc = {
  send: (msg: { type: string; gif?: { url: string } }) => Promise<{ error?: string } | void>;
};

function getGiphyIpc(): TikkeGiphyIpc | null {
  return (window as unknown as { tikke?: { giphy?: TikkeGiphyIpc } }).tikke?.giphy ?? null;
}

function getOverlayIpc(): TikkeOverlayIpc | null {
  return (window as unknown as { tikke?: { overlay?: TikkeOverlayIpc } }).tikke?.overlay ?? null;
}

export function GiphyBrowser(): React.ReactElement {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<GiphyResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shownId, setShownId] = useState<string | null>(null);

  const load = useCallback(async (q: string) => {
    if (!q.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const ipc = getGiphyIpc();
      if (!ipc) throw new Error("Giphy IPC 사용 불가 (앱 재시작 필요)");
      const data = await ipc.search(q.trim());
      if (data.error) throw new Error(data.error);
      setItems(data.gifs ?? []);
    } catch (err) {
      setError((err as Error).message);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  function handleSearch(e: React.FormEvent): void {
    e.preventDefault();
    void load(query);
  }

  function show(item: GiphyResult): void {
    const overlay = getOverlayIpc();
    if (!overlay) {
      setError("오버레이 IPC 사용 불가");
      return;
    }
    void overlay.send({ type: "giphy-show", gif: { url: item.full } });
    setShownId(item.id);
  }

  function clear(): void {
    const overlay = getOverlayIpc();
    if (!overlay) return;
    void overlay.send({ type: "giphy-clear" });
    setShownId(null);
  }

  return (
    <div style={{ padding: 24, flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>GIF 브라우저</h1>
        <p style={{ color: "var(--text-muted)", fontSize: 12 }}>
          Giphy GIF 검색 · 클릭하면 방송 오버레이에 표시 · 지울 때까지 고정
        </p>
      </div>

      <form onSubmit={handleSearch} style={{ display: "flex", gap: 8 }}>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="검색어 (예: 박수, 웃음, 하트, dance)"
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
          onClick={clear}
          style={{
            padding: "9px 14px", borderRadius: 8,
            background: "transparent", border: "1px solid var(--border)",
            color: "var(--text-muted)", cursor: "pointer", fontSize: 13,
          }}
        >
          오버레이 지우기
        </button>
      </form>

      {error && (
        <div style={{ padding: "8px 12px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.3)", borderRadius: 8, fontSize: 12, color: "#FF5577" }}>
          {error}
        </div>
      )}

      <div style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))",
        gap: 10,
      }}>
        {loading && items.length === 0 && (
          <div style={{ gridColumn: "1 / -1", color: "var(--text-muted)", fontSize: 13, padding: 20, textAlign: "center" }}>
            불러오는 중...
          </div>
        )}
        {!loading && items.length === 0 && (
          <div style={{ gridColumn: "1 / -1", color: "var(--text-muted)", fontSize: 13, padding: 20, textAlign: "center" }}>
            검색어를 입력하세요.
          </div>
        )}
        {items.map((item) => {
          const active = shownId === item.id;
          return (
            <button
              key={item.id}
              onClick={() => show(item)}
              title={item.title}
              style={{
                background: "var(--surface)",
                border: active ? "2px solid var(--primary)" : "1px solid var(--border)",
                borderRadius: 10,
                padding: 0,
                cursor: "pointer",
                overflow: "hidden",
                aspectRatio: "1 / 1",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <img
                src={item.preview}
                alt={item.title}
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
