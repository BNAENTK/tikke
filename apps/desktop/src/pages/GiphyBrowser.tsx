// Giphy 검색 브라우저 — GIFs/Stickers/Clips 탭, 고른 항목을 방송 오버레이에 고정 표시(지울 때까지)
import React, { useCallback, useEffect, useState } from "react";

type TabKind = "gifs" | "stickers" | "clips";
const TABS: { key: TabKind; label: string }[] = [
  { key: "gifs", label: "GIFs" },
  { key: "stickers", label: "Stickers" },
  { key: "clips", label: "Clips" },
];

interface GiphyResult {
  id: string;
  title: string;
  preview: string;
  full: string;
  video: boolean;
  width: number;
  height: number;
}

type TikkeGiphyIpc = {
  search: (q: string, type?: TabKind, offset?: number) => Promise<{ gifs?: GiphyResult[]; error?: string }>;
};

const PAGE = 24;

type TikkeOverlayIpc = {
  send: (msg: { type: string; gif?: { url: string; video?: boolean } }) => Promise<{ error?: string } | void>;
};

type TikkeCloudOverlayIpc = {
  getUrls: () => Promise<Record<string, string>>;
};

function getClipboardIpc(): { write: (text: string) => Promise<void> } | null {
  return (window as unknown as { tikke?: { clipboard?: { write: (text: string) => Promise<void> } } }).tikke?.clipboard ?? null;
}

function getGiphyIpc(): TikkeGiphyIpc | null {
  return (window as unknown as { tikke?: { giphy?: TikkeGiphyIpc } }).tikke?.giphy ?? null;
}

function getOverlayIpc(): TikkeOverlayIpc | null {
  return (window as unknown as { tikke?: { overlay?: TikkeOverlayIpc } }).tikke?.overlay ?? null;
}

function getCloudOverlayIpc(): TikkeCloudOverlayIpc | null {
  return (window as unknown as { tikke?: { cloudOverlay?: TikkeCloudOverlayIpc } }).tikke?.cloudOverlay ?? null;
}

export function GiphyBrowser(): React.ReactElement {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<GiphyResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shownId, setShownId] = useState<string | null>(null);
  const [trending, setTrending] = useState(true);
  const [tab, setTab] = useState<TabKind>("gifs");
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [overlayUrl, setOverlayUrl] = useState("");
  const [copied, setCopied] = useState(false);

  // 클라우드 오버레이 URL — TTLS 브라우저 소스로 1회 추가용
  useEffect(() => {
    const ipc = getCloudOverlayIpc();
    if (!ipc) return;
    ipc.getUrls().then((urls) => {
      if (urls["GIF"]) { setOverlayUrl(urls["GIF"]); return; }
      // 라벨 누락 시 room 추출해 직접 구성
      const any = Object.values(urls)[0] ?? "";
      const m = any.match(/[?&]room=([^&]+)/);
      if (m) setOverlayUrl(`https://api.tikke.kr/overlay/giphy?room=${m[1]}`);
    }).catch(() => {});
  }, []);

  function copyUrl(): void {
    if (!overlayUrl) return;
    const done = (): void => { setCopied(true); setTimeout(() => setCopied(false), 1500); };
    const clip = getClipboardIpc();
    if (clip) { void clip.write(overlayUrl).then(done).catch(() => {}); return; }
    void navigator.clipboard.writeText(overlayUrl).then(done).catch(() => {});
  }

  // 첫 페이지 로드 (교체)
  const load = useCallback(async (q: string, kind: TabKind) => {
    setLoading(true);
    setError(null);
    try {
      const ipc = getGiphyIpc();
      if (!ipc) throw new Error("Giphy IPC 사용 불가 (앱 재시작 필요)");
      const data = await ipc.search(q.trim(), kind, 0); // 빈 문자열 → 트렌딩
      if (data.error) throw new Error(data.error);
      const list = data.gifs ?? [];
      setItems(list);
      setHasMore(list.length >= PAGE);
      setTrending(!q.trim());
    } catch (err) {
      setError((err as Error).message);
      setItems([]);
      setHasMore(false);
    } finally {
      setLoading(false);
    }
  }, []);

  // 다음 페이지 로드 (무한 스크롤, 누적)
  const loadMore = useCallback(async (q: string, kind: TabKind, offset: number) => {
    setLoadingMore(true);
    try {
      const ipc = getGiphyIpc();
      if (!ipc) return;
      const data = await ipc.search(q.trim(), kind, offset);
      if (data.error) { setHasMore(false); return; }
      const list = data.gifs ?? [];
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...list.filter((g) => !seen.has(g.id))];
      });
      setHasMore(list.length >= PAGE);
    } finally {
      setLoadingMore(false);
    }
  }, []);

  // 탭/마운트 시 로드 — 검색어 유지하며 탭 전환 (giphy.com 기본 트렌딩)
  useEffect(() => { void load(query, tab); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [tab, load]);

  function handleScroll(e: React.UIEvent<HTMLDivElement>): void {
    const el = e.currentTarget;
    if (loading || loadingMore || !hasMore) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 400) {
      void loadMore(query, tab, items.length);
    }
  }

  function handleSearch(e: React.FormEvent): void {
    e.preventDefault();
    void load(query, tab);
  }

  function show(item: GiphyResult): void {
    const overlay = getOverlayIpc();
    if (!overlay) {
      setError("오버레이 IPC 사용 불가");
      return;
    }
    void overlay.send({ type: "giphy-show", gif: { url: item.full, video: item.video } });
    setShownId(item.id);
  }

  function clear(): void {
    const overlay = getOverlayIpc();
    if (!overlay) return;
    void overlay.send({ type: "giphy-clear" });
    setShownId(null);
  }

  return (
    <div onScroll={handleScroll} style={{ padding: 24, flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>GIF 브라우저</h1>
        <p style={{ color: "var(--text-muted)", fontSize: 12 }}>
          Giphy GIF 검색 · 클릭하면 방송 오버레이에 표시 · 지울 때까지 고정
        </p>
      </div>

      <div style={{
        display: "flex", alignItems: "center", gap: 8,
        background: "var(--surface)", border: "1px solid var(--border)",
        borderRadius: 8, padding: "8px 12px",
      }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)", fontWeight: 600, flexShrink: 0 }}>
          오버레이 URL
        </span>
        <input
          type="text"
          readOnly
          value={overlayUrl || "로딩 중..."}
          onFocus={(e) => e.target.select()}
          style={{
            flex: 1, padding: "6px 10px", borderRadius: 6,
            background: "var(--bg, #111)", border: "1px solid var(--border)",
            color: "var(--text)", fontSize: 12, fontFamily: "monospace",
          }}
        />
        <button
          onClick={copyUrl}
          disabled={!overlayUrl}
          style={{
            padding: "6px 14px", borderRadius: 6, border: "none",
            background: copied ? "#22C55E" : "var(--primary)", color: "#000",
            cursor: overlayUrl ? "pointer" : "default", fontSize: 12, fontWeight: 700, flexShrink: 0,
          }}
        >
          {copied ? "복사됨 ✓" : "복사"}
        </button>
      </div>
      <p style={{ color: "var(--text-dim)", fontSize: 11, marginTop: -8 }}>
        이 URL을 TTLS 브라우저 소스로 1회 추가하면, 아래에서 GIF 클릭 시 방송에 표시됩니다.
      </p>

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

      <div style={{ display: "flex", gap: 6 }}>
        {TABS.map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              style={{
                padding: "7px 18px", borderRadius: 999, border: "none",
                background: active ? "var(--primary)" : "var(--surface)",
                color: active ? "#000" : "var(--text-muted)",
                cursor: "pointer", fontSize: 13, fontWeight: 700,
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text)" }}>
        {trending ? "🔥 Trending Now" : `검색 결과: ${query}`}
      </div>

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
            결과 없음.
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

      {loadingMore && (
        <div style={{ color: "var(--text-muted)", fontSize: 12, padding: 12, textAlign: "center" }}>
          더 불러오는 중...
        </div>
      )}
      {!hasMore && items.length > 0 && (
        <div style={{ color: "var(--text-dim)", fontSize: 11, padding: 12, textAlign: "center" }}>
          끝
        </div>
      )}
    </div>
  );
}
