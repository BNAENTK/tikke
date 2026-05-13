// 틱톡 선물 브라우저 — 이미지 탐색 및 다운로드
import React, { useState, useMemo } from "react";
import { TIKTOK_GIFTS } from "../data/tiktokGifts";
import { useGiftImageStore } from "../stores/giftImageStore";

const DIAMOND_FILTERS = [
  { label: "전체", min: 0, max: Infinity },
  { label: "◈ 1", min: 1, max: 1 },
  { label: "◈ 5", min: 5, max: 9 },
  { label: "◈ 10", min: 10, max: 49 },
  { label: "◈ 50", min: 50, max: 99 },
  { label: "◈ 100", min: 100, max: 499 },
  { label: "◈ 500+", min: 500, max: Infinity },
];

function diamondColor(count: number): string {
  if (count >= 500) return "#FF0050";
  if (count >= 100) return "#FBBF24";
  if (count >= 10) return "#A78BFA";
  return "var(--primary)";
}

async function downloadImage(url: string, name: string): Promise<void> {
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    const ext = url.includes(".png") ? "png" : "webp";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${name.replace(/[^\w가-힣]/g, "_")}.${ext}`;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch {
    window.open(url, "_blank");
  }
}

export function GiftBrowser(): React.ReactElement {
  const runtimeImages = useGiftImageStore((s) => s.images);
  const [search, setSearch] = useState("");
  const [diamondFilter, setDiamondFilter] = useState(0);
  const [downloading, setDownloading] = useState<number | null>(null);

  const allGifts = useMemo(() => {
    // 런타임 이미지로 정적 데이터 보완
    const runtime = Array.from(runtimeImages.entries()).map(([id, image]) => {
      const existing = TIKTOK_GIFTS.find((g) => g.id === id);
      return existing ?? { id, name: `Gift #${id}`, diamondCount: 0, image };
    });
    const staticIds = new Set(runtime.map((g) => g.id));
    const staticOnly = TIKTOK_GIFTS.filter((g) => !staticIds.has(g.id));
    return [...runtime, ...staticOnly].sort((a, b) => a.diamondCount - b.diamondCount || a.name.localeCompare(b.name));
  }, [runtimeImages]);

  const filter = DIAMOND_FILTERS[diamondFilter];
  const filtered = useMemo(() => {
    return allGifts.filter((g) => {
      if (g.diamondCount < filter.min || g.diamondCount > filter.max) return false;
      if (search.trim()) return g.name.toLowerCase().includes(search.toLowerCase());
      return true;
    });
  }, [allGifts, filter, search]);

  async function handleDownload(id: number, url: string, name: string): Promise<void> {
    setDownloading(id);
    await downloadImage(url, name);
    setDownloading(null);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, overflow: "hidden" }}>
      {/* Header */}
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
          <h1 style={{ fontSize: 16, fontWeight: 700, flex: 1 }}>선물 브라우저</h1>
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
            {filtered.length} / {allGifts.length}개
          </span>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            type="text"
            placeholder="선물 이름 검색..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              background: "var(--surface-2)", border: "1px solid var(--border)",
              borderRadius: 6, padding: "5px 10px", color: "var(--text)",
              fontSize: 12, outline: "none", flex: 1, minWidth: 140,
            }}
          />
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {DIAMOND_FILTERS.map((f, i) => (
              <button
                key={i}
                onClick={() => setDiamondFilter(i)}
                style={{
                  padding: "4px 9px", fontSize: 11, fontWeight: 600, borderRadius: 5,
                  cursor: "pointer",
                  background: diamondFilter === i ? "rgba(0,242,234,0.15)" : "var(--surface-2)",
                  border: `1px solid ${diamondFilter === i ? "rgba(0,242,234,0.4)" : "var(--border)"}`,
                  color: diamondFilter === i ? "var(--primary)" : "var(--text-muted)",
                }}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Grid */}
      <div style={{ flex: 1, overflowY: "auto", padding: 12 }}>
        {filtered.length === 0 ? (
          <div style={{ padding: 40, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
            검색 결과 없음
          </div>
        ) : (
          <div style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(100px, 1fr))",
            gap: 8,
          }}>
            {filtered.map((gift) => (
              <div
                key={gift.id}
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  padding: "10px 8px 8px",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 6,
                  transition: "border-color 0.15s",
                  cursor: "default",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = "rgba(0,242,234,0.3)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border)"; }}
              >
                {/* 이미지 */}
                <div style={{
                  width: 56, height: 56,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  borderRadius: 8,
                  background: "var(--surface-2)",
                  overflow: "hidden",
                  flexShrink: 0,
                }}>
                  <img
                    src={gift.image}
                    alt={gift.name}
                    style={{ width: 48, height: 48, objectFit: "contain" }}
                    onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
                  />
                </div>

                {/* 이름 */}
                <div style={{
                  fontSize: 11, fontWeight: 600, color: "var(--text)",
                  textAlign: "center", lineHeight: 1.3,
                  overflow: "hidden", textOverflow: "ellipsis",
                  display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
                  width: "100%",
                }}>
                  {gift.name}
                </div>

                {/* 다이아 */}
                <div style={{
                  fontSize: 11, fontWeight: 700,
                  color: diamondColor(gift.diamondCount),
                }}>
                  ◈ {gift.diamondCount.toLocaleString()}
                </div>

                {/* 다운로드 버튼 */}
                <button
                  onClick={() => void handleDownload(gift.id, gift.image, gift.name)}
                  disabled={downloading === gift.id}
                  style={{
                    width: "100%", padding: "4px 0", fontSize: 10, fontWeight: 700,
                    borderRadius: 5, cursor: downloading === gift.id ? "not-allowed" : "pointer",
                    background: downloading === gift.id ? "rgba(52,211,153,0.08)" : "rgba(0,242,234,0.08)",
                    border: `1px solid ${downloading === gift.id ? "rgba(52,211,153,0.3)" : "rgba(0,242,234,0.2)"}`,
                    color: downloading === gift.id ? "#34D399" : "var(--primary)",
                  }}
                >
                  {downloading === gift.id ? "저장 중" : "⬇ 저장"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
