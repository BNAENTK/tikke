// 틱톡 선물 브라우저 — 다중선택 PNG 다운로드
import React, { useState, useMemo, useCallback } from "react";
import JSZip from "jszip";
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

async function imageUrlToPngBlob(url: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) { reject(new Error("canvas ctx 없음")); return; }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("toBlob 실패"));
      }, "image/png");
    };
    img.onerror = () => reject(new Error("이미지 로드 실패"));
    img.src = url;
  });
}

function safeName(name: string): string {
  return name.replace(/[^\w가-힣]/g, "_").slice(0, 60);
}

export function GiftBrowser(): React.ReactElement {
  const runtimeImages = useGiftImageStore((s) => s.images);
  const [search, setSearch] = useState("");
  const [diamondFilter, setDiamondFilter] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkStatus, setBulkStatus] = useState<"idle" | "loading" | "done">("idle");
  const [bulkProgress, setBulkProgress] = useState(0);

  const allGifts = useMemo(() => {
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

  const toggleSelect = useCallback((id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  function selectAll(): void {
    setSelected(new Set(filtered.map((g) => g.id)));
  }

  function clearSelect(): void {
    setSelected(new Set());
  }

  async function downloadSelected(): Promise<void> {
    const targets = filtered.filter((g) => selected.has(g.id));
    if (targets.length === 0) return;
    setBulkStatus("loading");
    setBulkProgress(0);

    const zip = new JSZip();
    const folder = zip.folder("tikke_gifts") ?? zip;

    for (let i = 0; i < targets.length; i++) {
      const g = targets[i];
      try {
        const blob = await imageUrlToPngBlob(g.image);
        folder.file(`${safeName(g.name)}_${g.id}.png`, blob);
      } catch {
        // 실패한 이미지 건너뜀
      }
      setBulkProgress(Math.round(((i + 1) / targets.length) * 100));
    }

    const zipBlob = await zip.generateAsync({ type: "blob" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(zipBlob);
    a.download = `tikke_gifts_${targets.length}개.zip`;
    a.click();
    URL.revokeObjectURL(a.href);

    setBulkStatus("done");
    setTimeout(() => { setBulkStatus("idle"); setBulkProgress(0); }, 2000);
  }

  const selectedCount = selected.size;
  const isAllSelected = filtered.length > 0 && filtered.every((g) => selected.has(g.id));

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

        {/* 검색 + 다이아 필터 */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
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
              <button key={i} onClick={() => setDiamondFilter(i)} style={{
                padding: "4px 9px", fontSize: 11, fontWeight: 600, borderRadius: 5, cursor: "pointer",
                background: diamondFilter === i ? "rgba(0,242,234,0.15)" : "var(--surface-2)",
                border: `1px solid ${diamondFilter === i ? "rgba(0,242,234,0.4)" : "var(--border)"}`,
                color: diamondFilter === i ? "var(--primary)" : "var(--text-muted)",
              }}>{f.label}</button>
            ))}
          </div>
        </div>

        {/* 선택 툴바 */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button onClick={isAllSelected ? clearSelect : selectAll} style={{
            padding: "4px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer",
            background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)",
          }}>
            {isAllSelected ? "선택 해제" : "전체 선택"}
          </button>
          {selectedCount > 0 && (
            <>
              <span style={{ fontSize: 12, color: "var(--primary)", fontWeight: 700 }}>
                {selectedCount}개 선택됨
              </span>
              <button
                onClick={() => void downloadSelected()}
                disabled={bulkStatus === "loading"}
                style={{
                  padding: "4px 14px", fontSize: 12, fontWeight: 700, borderRadius: 5,
                  cursor: bulkStatus === "loading" ? "not-allowed" : "pointer",
                  background: bulkStatus === "done" ? "rgba(52,211,153,0.15)" : "rgba(0,242,234,0.12)",
                  border: `1px solid ${bulkStatus === "done" ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`,
                  color: bulkStatus === "done" ? "#34D399" : "var(--primary)",
                }}
              >
                {bulkStatus === "loading"
                  ? `⏳ PNG 변환 중… ${bulkProgress}%`
                  : bulkStatus === "done"
                  ? "✓ 다운로드 완료"
                  : `⬇ PNG ZIP 다운로드 (${selectedCount}개)`}
              </button>
              <button onClick={clearSelect} style={{
                padding: "4px 8px", fontSize: 11, borderRadius: 5, cursor: "pointer",
                background: "transparent", border: "1px solid var(--border)", color: "var(--text-muted)",
              }}>✕</button>
            </>
          )}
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
            {filtered.map((gift) => {
              const isSelected = selected.has(gift.id);
              return (
                <div
                  key={gift.id}
                  onClick={() => toggleSelect(gift.id)}
                  style={{
                    background: isSelected ? "rgba(0,242,234,0.06)" : "var(--surface)",
                    border: `1px solid ${isSelected ? "rgba(0,242,234,0.5)" : "var(--border)"}`,
                    borderRadius: 10,
                    padding: "10px 8px 8px",
                    display: "flex", flexDirection: "column", alignItems: "center", gap: 6,
                    cursor: "pointer", position: "relative",
                    transition: "border-color 0.12s, background 0.12s",
                    userSelect: "none",
                  }}
                  onMouseEnter={(e) => { if (!isSelected) e.currentTarget.style.borderColor = "rgba(0,242,234,0.25)"; }}
                  onMouseLeave={(e) => { if (!isSelected) e.currentTarget.style.borderColor = "var(--border)"; }}
                >
                  {/* 선택 체크 */}
                  {isSelected && (
                    <div style={{
                      position: "absolute", top: 5, right: 5,
                      width: 16, height: 16, borderRadius: "50%",
                      background: "var(--primary)", display: "flex",
                      alignItems: "center", justifyContent: "center",
                      fontSize: 9, color: "#000", fontWeight: 900,
                    }}>✓</div>
                  )}

                  {/* 이미지 */}
                  <div style={{
                    width: 56, height: 56, display: "flex", alignItems: "center", justifyContent: "center",
                    borderRadius: 8, background: "var(--surface-2)", overflow: "hidden", flexShrink: 0,
                  }}>
                    <img
                      src={gift.image} alt={gift.name}
                      style={{ width: 48, height: 48, objectFit: "contain" }}
                      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
                    />
                  </div>

                  {/* 이름 */}
                  <div style={{
                    fontSize: 11, fontWeight: 600, color: "var(--text)", textAlign: "center", lineHeight: 1.3,
                    overflow: "hidden", textOverflow: "ellipsis",
                    display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", width: "100%",
                  }}>
                    {gift.name}
                  </div>

                  {/* 다이아 */}
                  <div style={{ fontSize: 11, fontWeight: 700, color: diamondColor(gift.diamondCount) }}>
                    ◈ {gift.diamondCount.toLocaleString()}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
