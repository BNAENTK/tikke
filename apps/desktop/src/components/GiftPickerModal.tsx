// 선물 선택 모달 — 메뉴판과 동일한 검색 + 그리드(이미지·이름·다이아) UI. 공용 컴포넌트.
import React, { useMemo, useState } from "react";
import { TIKTOK_GIFTS_UNIQUE } from "../data/giftDedup";
import { useGiftImageStore } from "../stores/giftImageStore";

function diamondColor(count: number): string {
  if (count >= 500) return "#FF0050";
  if (count >= 100) return "#FBBF24";
  if (count >= 10) return "#A78BFA";
  return "var(--primary)";
}

interface GiftPickerModalProps {
  onSelect: (giftId: number, giftName: string, giftImageUrl: string) => void;
  onClose: () => void;
}

export function GiftPickerModal({ onSelect, onClose }: GiftPickerModalProps): React.ReactElement {
  const runtimeImages = useGiftImageStore((s) => s.images);
  const [search, setSearch] = useState("");

  const gifts = useMemo(() => {
    const q = search.toLowerCase();
    return TIKTOK_GIFTS_UNIQUE.filter((g) => !q || g.name.toLowerCase().includes(q)).slice(0, 100);
  }, [search]);

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 999, background: "rgba(0,0,0,0.7)", display: "flex", alignItems: "center", justifyContent: "center" }} onClick={onClose}>
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: 16, width: 480, maxHeight: "70vh", display: "flex", flexDirection: "column", gap: 10 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 14, fontWeight: 700, flex: 1 }}>선물 선택</span>
          <button onClick={onClose} style={{ background: "transparent", border: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: 16 }}>✕</button>
        </div>
        <input autoFocus type="text" placeholder="이름 검색..." value={search} onChange={(e) => setSearch(e.target.value)}
          style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, padding: "6px 10px", color: "var(--text)", fontSize: 12, outline: "none" }} />
        <div style={{ overflowY: "auto", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(80px, 1fr))", gap: 6 }}>
          {gifts.map((g) => {
            const imgUrl = runtimeImages.get(g.id) ?? g.image;
            return (
              <div key={g.id} onClick={() => onSelect(g.id, g.name, imgUrl)}
                style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, padding: "8px 6px", display: "flex", flexDirection: "column", alignItems: "center", gap: 4, cursor: "pointer" }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = "rgba(0,242,234,0.4)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border)"; }}>
                <img src={imgUrl} alt={g.name} style={{ width: 40, height: 40, objectFit: "contain" }} onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
                <span style={{ fontSize: 10, color: "var(--text)", textAlign: "center", lineHeight: 1.2, overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", width: "100%" }}>{g.name}</span>
                <span style={{ fontSize: 9, color: diamondColor(g.diamondCount), fontWeight: 700 }}>◈{g.diamondCount}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
