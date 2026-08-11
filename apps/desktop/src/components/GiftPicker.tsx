// 선물 선택 — 검색 가능한 드롭다운 (다이아 오름차순). 트리거 설정용 공용 컴포넌트.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { TIKTOK_GIFTS } from "../data/tiktokGifts";
import { TIKTOK_GIFTS_UNIQUE } from "../data/giftDedup";

export interface GiftRef { giftId: number; giftName: string; }

// 표시는 중복 제거 목록(대표만). 다이아 오름차순(낮은→높은). 모듈 1회 정렬.
const GIFT_OPTIONS = [...TIKTOK_GIFTS_UNIQUE].sort((a, b) => a.diamondCount - b.diamondCount || a.name.localeCompare(b.name));
// id→이름 조회는 원본 전체(숨은 중복 id 도 이름 해석돼야 함).
const NAME_BY_ID = new Map<number, string>(TIKTOK_GIFTS.map((g) => [g.id, g.name]));

export function GiftPicker({ label, value, onChange, placeholder = "선물 없음" }: {
  label?: string;
  value?: { giftId: number } | null;
  onChange: (g?: GiftRef) => void;
  placeholder?: string;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const filtered = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const list = ql ? GIFT_OPTIONS.filter((g) => g.name.toLowerCase().includes(ql) || String(g.id).includes(ql)) : GIFT_OPTIONS;
    return list.slice(0, 200);
  }, [q]);

  const selectedName = value?.giftId ? (NAME_BY_ID.get(value.giftId) ?? `#${value.giftId}`) : "";

  const fieldStyle: React.CSSProperties = {
    flex: 1, width: "100%", boxSizing: "border-box", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6,
    padding: "5px 8px", color: "var(--text)", fontSize: 12, cursor: "pointer", textAlign: "left",
    display: "flex", justifyContent: "space-between", alignItems: "center",
  };
  const optStyle: React.CSSProperties = { padding: "6px 8px", fontSize: 12, cursor: "pointer", color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };

  function pick(g?: GiftRef): void { onChange(g); setOpen(false); setQ(""); }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      {label && <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 52 }}>{label}</span>}
      <div ref={ref} style={{ flex: 1, position: "relative" }}>
        <button type="button" onClick={() => setOpen((o) => !o)} style={fieldStyle}>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: selectedName ? "var(--text)" : "var(--text-muted)" }}>
            {selectedName || placeholder}
          </span>
          <span style={{ color: "var(--text-muted)", flexShrink: 0 }}>▾</span>
        </button>
        {open && (
          <div style={{
            position: "absolute", zIndex: 20, top: "calc(100% + 2px)", left: 0, right: 0,
            background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6,
            boxShadow: "0 6px 20px rgba(0,0,0,0.4)", maxHeight: 260, overflowY: "auto",
          }}>
            <input
              autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="선물 검색..."
              style={{ width: "100%", boxSizing: "border-box", background: "var(--surface-2)", border: "none", borderBottom: "1px solid var(--border)", padding: "7px 8px", color: "var(--text)", fontSize: 12, outline: "none", position: "sticky", top: 0 }}
            />
            <div onClick={() => pick(undefined)} style={{ ...optStyle, color: "var(--text-muted)" }}>{placeholder}</div>
            {filtered.map((g) => (
              <div key={g.id} onClick={() => pick({ giftId: g.id, giftName: g.name })}
                style={{ ...optStyle, ...(value?.giftId === g.id ? { background: "rgba(0,242,234,0.1)", color: "var(--primary)" } : {}) }}
                onMouseEnter={(e) => { (e.currentTarget as HTMLDivElement).style.background = "var(--surface-2)"; }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLDivElement).style.background = value?.giftId === g.id ? "rgba(0,242,234,0.1)" : "transparent"; }}>
                {g.name} <span style={{ color: "var(--text-dim)", fontSize: 11 }}>({g.diamondCount}💎)</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
