// 선물 선택 드롭다운(검색 포함)과 선물 목록 훅 — 선물 사운드·영상 재생이 같이 쓴다
import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { useTikfinityGiftStore } from "../stores/tikfinityGiftStore";
import { useGiftImageStore } from "../stores/giftImageStore";
import { TIKTOK_GIFTS_UNIQUE } from "../data/giftDedup";

export interface GiftEntry { id: number; name: string; diamondCount: number; imageUrl: string; }

export function useAllGifts(): GiftEntry[] {
  const tikfinityGifts = useTikfinityGiftStore((s) => s.gifts);
  const runtimeImages = useGiftImageStore((s) => s.images);
  return useMemo(() => {
    const tfMap = new Map(tikfinityGifts.map((g) => [g.id, g]));
    // 이름은 **한글 카탈로그가 우선**이다. 틱피니티에서 가져온 이름은 영문인 경우가 있어
    // 그대로 쓰면 같은 선물이 화면마다 다른 이름으로 보인다. 이미지·다이아만 보강한다.
    const base: GiftEntry[] = TIKTOK_GIFTS_UNIQUE.map((g) => {
      const tf = tfMap.get(g.id);
      return {
        id: g.id,
        name: g.name,
        diamondCount: g.diamondCount || (tf?.diamondCount ?? 0),
        imageUrl: tf?.imageUrl || g.image,   // 이미지는 예전처럼 틱피니티 쪽이 우선(더 최신)
      };
    });
    const baseIds = new Set(base.map((g) => g.id));
    const seenNames = new Set(base.map((g) => `${g.name}|${g.diamondCount}`));
    for (const tf of tikfinityGifts) {
      if (baseIds.has(tf.id)) continue;
      // 카탈로그에 없는 새 선물만 추가한다(이 경우에만 영문 이름이 남는다).
      // 이름+다이아가 같으면 이미 있는 선물이므로 합친다 — 중복은 하나로.
      const key = `${tf.name}|${tf.diamondCount}`;
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      base.push({ id: tf.id, name: tf.name, diamondCount: tf.diamondCount, imageUrl: tf.imageUrl });
    }
    for (const [id, image] of runtimeImages.entries()) {
      const found = base.find((g) => g.id === id);
      if (found) found.imageUrl = image;
    }
    return base.sort((a, b) => a.diamondCount - b.diamondCount);
  }, [tikfinityGifts, runtimeImages]);
}

// ── 선물 선택 드롭다운 (이미지 포함) ──────────────────────────────────────────────

export function GiftSelect({ gifts, value, onChange }: {
  gifts: GiftEntry[];
  value: number | null;
  onChange: (giftId: number | null) => void;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);

  function openMenu(): void {
    if (btnRef.current) setRect(btnRef.current.getBoundingClientRect());
    setQ("");
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent): void {
      // 지역명이 t 면 번역 함수 t() 를 가린다 — 이름을 바꾼다
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onMove(): void { if (btnRef.current) setRect(btnRef.current.getBoundingClientRect()); } // 스크롤/리사이즈 시 트리거 위치에 다시 붙임
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return (ql ? gifts.filter((g) => g.name.toLowerCase().includes(ql) || String(g.id).includes(ql)) : gifts).slice(0, 100);
  }, [gifts, q]);

  const sel = value != null ? gifts.find((g) => g.id === value) : null;
  function pick(id: number | null): void { onChange(id); setOpen(false); setQ(""); }

  // 포털 메뉴 — fixed 좌표로 테이블 overflow 탈출. 아래 공간 부족하면 위로 펼침.
  const MENU_MAX = 280;
  let menuStyle: React.CSSProperties = {};
  if (rect) {
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < MENU_MAX && rect.top > spaceBelow;
    menuStyle = {
      position: "fixed", left: rect.left, width: rect.width, zIndex: 1000,
      maxHeight: Math.max(140, Math.min(MENU_MAX, openUp ? rect.top - 8 : spaceBelow - 8)),
      ...(openUp ? { bottom: window.innerHeight - rect.top + 2 } : { top: rect.bottom + 2 }),
    };
  }

  return (
    <div style={{ width: "100%" }}>
      <button ref={btnRef} type="button" onClick={() => (open ? setOpen(false) : openMenu())} style={{
        width: "100%", boxSizing: "border-box", display: "flex", alignItems: "center", gap: 8,
        background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6,
        padding: "5px 8px", color: "var(--text)", fontSize: 12, cursor: "pointer", textAlign: "left",
      }}>
        {sel ? (
          <>
            <img src={sel.imageUrl} alt="" style={{ width: 22, height: 22, objectFit: "contain", flexShrink: 0 }} />
            <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sel.name}</span>
            <span style={{ color: "var(--text-muted)", flexShrink: 0 }}>{sel.diamondCount}💎</span>
          </>
        ) : (
          <span style={{ flex: 1, color: "var(--text-muted)" }}>{t("모든 선물")}</span>
        )}
        <span style={{ color: "var(--text-muted)", flexShrink: 0 }}>▾</span>
      </button>
      {open && rect && createPortal(
        <div ref={menuRef} style={{ ...menuStyle, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, boxShadow: "0 6px 24px rgba(0,0,0,0.5)", overflowY: "auto" }}>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("선물 검색...")}
            style={{ width: "100%", boxSizing: "border-box", background: "var(--surface-2)", border: "none", borderBottom: "1px solid var(--border)", padding: "7px 8px", color: "var(--text)", fontSize: 12, outline: "none", position: "sticky", top: 0 }} />
          <div onClick={() => pick(null)} style={{ padding: "6px 8px", fontSize: 12, cursor: "pointer", color: "var(--text-muted)" }}>모든 선물</div>
          {filtered.map((g) => (
            <div key={g.id} onClick={() => pick(g.id)}
              style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", cursor: "pointer", ...(value === g.id ? { background: "rgba(0,242,234,0.1)" } : {}) }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLDivElement).style.background = "var(--surface-2)"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLDivElement).style.background = value === g.id ? "rgba(0,242,234,0.1)" : "transparent"; }}>
              <img src={g.imageUrl} alt="" style={{ width: 20, height: 20, objectFit: "contain", flexShrink: 0 }} />
              <span style={{ flex: 1, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.name}</span>
              <span style={{ fontSize: 11, color: "var(--text-dim)", flexShrink: 0 }}>{g.diamondCount}💎</span>
            </div>
          ))}
          {filtered.length === 0 && <div style={{ padding: "10px", fontSize: 12, color: "var(--text-muted)" }}>{t("검색 결과 없음")}</div>}
        </div>, document.body)}
    </div>
  );
}
