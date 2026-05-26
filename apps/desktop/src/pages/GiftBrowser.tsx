// 틱톡 선물 브라우저 — 선물 탐색/다운로드 + 메뉴판 설정
import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import JSZip from "jszip";
import { buildGoogleFontsUrl } from "../config/fonts";
import { FontSelect } from "../components/FontSelect";
import { TIKTOK_GIFTS } from "../data/tiktokGifts";
import { useGiftImageStore } from "../stores/giftImageStore";
import { useMenuBoardStore, type MenuCell, DEFAULT_CELL_STYLE, FONT_OPTIONS } from "../stores/menuBoardStore";
import { useEventStore } from "../stores/eventStore";
import { useTikfinityGiftStore } from "../stores/tikfinityGiftStore";
import type { GiftEvent } from "@tikke/shared";

interface GiftSoundFile {
  id: string; name: string; filePath: string; volume: number;
}
interface GiftSoundCondition {
  giftId?: number; giftName?: string; minDiamonds?: number;
}
interface GiftSoundRule {
  id: string; eventType: string; condition: GiftSoundCondition;
  soundId: string; enabled: boolean; createdAt: number;
}

type TikkeWindow = {
  tikke?: {
    overlay?: {
      getUrls: () => Promise<Record<string, string>>;
      send: (msg: unknown) => Promise<unknown>;
    };
    cloudOverlay?: {
      getUrls: () => Promise<Record<string, string>>;
    };
    clipboard?: { write: (text: string) => Promise<void> };
    translate?: (text: string, source: string, target: string) => Promise<{ text?: string; error?: string }>;
    savePng?: (base64: string, defaultName: string) => Promise<{ canceled: boolean; filePath?: string }>;
    image?: {
      openDialog: () => Promise<string | null>;
    };
    tikfinityGifts?: {
      fetch: () => Promise<{ gifts?: { id: number; name: string; diamondCount: number; imageUrl: string }[]; error?: string }>;
      startPolling: (intervalMs?: number) => Promise<{ ok: boolean }>;
      stopPolling: () => Promise<{ ok: boolean }>;
      isPolling: () => Promise<boolean>;
      onUpdated: (cb: (gifts: { id: number; name: string; diamondCount: number; imageUrl: string }[]) => void) => () => void;
    };
    gallery?: {
      getLast: () => Promise<{ ok: boolean; count: number; gifts: unknown[]; error?: string; fetchedAt: number } | null>;
      refetch: () => Promise<{ ok: boolean; count: number; gifts: unknown[]; error?: string; fetchedAt: number }>;
    };
    settings?: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    sound?: {
      listFiles: () => Promise<GiftSoundFile[]>;
      listRules: () => Promise<GiftSoundRule[]>;
      addRule: (rule: GiftSoundRule) => Promise<{ error?: string }>;
      deleteRule: (id: string) => Promise<void>;
      toggleRule: (id: string, enabled: boolean) => Promise<void>;
      newId: () => Promise<string>;
      playFile: (id: string) => Promise<void>;
      addFile: (file: GiftSoundFile & { durationMs: null; createdAt: number }) => Promise<{ error?: string }>;
      resolveUrl: (url: string) => Promise<string | null>;
      openDialog: () => Promise<{ canceled: boolean; paths: string[] }>;
      updateVolume: (id: string, volume: number) => Promise<void>;
    };
  };
};

// ── 공통 ──────────────────────────────────────────────────────────────────────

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
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("toBlob 실패")), "image/png");
    };
    img.onerror = () => reject(new Error("이미지 로드 실패"));
    img.src = url;
  });
}

function safeName(name: string): string {
  return name.replace(/[^\w가-힣]/g, "_").slice(0, 60);
}

// ── 선물 목록 탭 ──────────────────────────────────────────────────────────────

function GiftListTab(): React.ReactElement {
  const runtimeImages = useGiftImageStore((s) => s.images);
  const tikfinityGifts = useTikfinityGiftStore((s) => s.gifts);
  const tikfinityWatching = useTikfinityGiftStore((s) => s.watching);
  const setTikfinityGifts = useTikfinityGiftStore((s) => s.setGifts);
  const setTikfinityWatching = useTikfinityGiftStore((s) => s.setWatching);
  const [tikfinityStatus, setTikfinityStatus] = useState<"idle" | "loading" | "error">("idle");
  const [search, setSearch] = useState("");
  const [diamondFilter, setDiamondFilter] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkStatus, setBulkStatus] = useState<"idle" | "loading" | "done">("idle");
  const [bulkProgress, setBulkProgress] = useState(0);
  const [galleryState, setGalleryState] = useState<{ count: number; fetchedAt: number; error?: string } | null>(null);
  const [galleryLoading, setGalleryLoading] = useState(false);

  // 폴링 상태 복원 + 업데이트 구독
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.tikfinityGifts) return;
    tikke.tikfinityGifts.isPolling().then((v) => setTikfinityWatching(v)).catch(() => {});
    const unsub = tikke.tikfinityGifts.onUpdated((gifts) => {
      setTikfinityGifts(gifts);
    });
    return unsub;
  }, [setTikfinityGifts, setTikfinityWatching]);

  // 라이브 갤러리 상태 조회 (10s 폴링)
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.gallery) return;
    const tick = (): void => {
      tikke.gallery!.getLast().then((r) => {
        if (r) setGalleryState({ count: r.count, fetchedAt: r.fetchedAt, error: r.error });
      }).catch(() => {});
    };
    tick();
    const h = setInterval(tick, 10_000);
    return () => clearInterval(h);
  }, []);

  async function handleGalleryRefetch(): Promise<void> {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.gallery) return;
    setGalleryLoading(true);
    try {
      const r = await tikke.gallery.refetch();
      setGalleryState({ count: r.count, fetchedAt: r.fetchedAt, error: r.error });
    } finally {
      setGalleryLoading(false);
    }
  }

  async function handleFetch(): Promise<void> {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.tikfinityGifts) return;
    setTikfinityStatus("loading");
    const result = await tikke.tikfinityGifts.fetch();
    if (result.gifts) { setTikfinityGifts(result.gifts); setTikfinityStatus("idle"); }
    else setTikfinityStatus("error");
  }

  async function handleTogglePolling(): Promise<void> {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.tikfinityGifts) return;
    if (tikfinityWatching) {
      await tikke.tikfinityGifts.stopPolling();
      setTikfinityWatching(false);
    } else {
      await tikke.tikfinityGifts.startPolling(10 * 60 * 1000); // 10분 간격
      setTikfinityWatching(true);
    }
  }

  const allGifts = useMemo(() => {
    // TikFinity 파싱 선물을 정적 데이터에 병합 (id 일치 시 이름/이미지 덮어씀)
    const tikfinityMap = new Map(tikfinityGifts.map((g) => [g.id, g]));
    const base: { id: number; name: string; diamondCount: number; image: string }[] = TIKTOK_GIFTS.map((g) => {
      const tf = tikfinityMap.get(g.id);
      return tf ? { ...g, name: tf.name, image: tf.imageUrl } : g;
    });
    // TikFinity에만 있는 신규 선물 추가
    const baseIds = new Set(base.map((g) => g.id));
    for (const tf of tikfinityGifts) {
      if (!baseIds.has(tf.id)) base.push({ id: tf.id, name: tf.name, diamondCount: tf.diamondCount, image: tf.imageUrl });
    }
    const runtime = Array.from(runtimeImages.entries()).map(([id, image]) => {
      const existing = base.find((g) => g.id === id);
      return existing ? { ...existing, image } : { id, name: `Gift #${id}`, diamondCount: 0, image };
    });
    const runtimeIds = new Set(runtime.map((g) => g.id));
    const staticOnly = base.filter((g) => !runtimeIds.has(g.id));
    return [...runtime, ...staticOnly].sort((a, b) => a.diamondCount - b.diamondCount || a.name.localeCompare(b.name));
  }, [runtimeImages, tikfinityGifts]);

  const filter = DIAMOND_FILTERS[diamondFilter];
  const filtered = useMemo(() =>
    allGifts.filter((g) => {
      if (g.diamondCount < filter.min || g.diamondCount > filter.max) return false;
      if (search.trim()) return g.name.toLowerCase().includes(search.toLowerCase());
      return true;
    }), [allGifts, filter, search]);

  const toggleSelect = useCallback((id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const isAllSelected = filtered.length > 0 && filtered.every((g) => selected.has(g.id));

  async function downloadSelected(): Promise<void> {
    const targets = filtered.filter((g) => selected.has(g.id));
    if (!targets.length) return;
    setBulkStatus("loading"); setBulkProgress(0);
    const zip = new JSZip();
    const folder = zip.folder("tikke_gifts") ?? zip;
    for (let i = 0; i < targets.length; i++) {
      try { folder.file(`${safeName(targets[i].name)}_${targets[i].id}.png`, await imageUrlToPngBlob(targets[i].image)); }
      catch { /* skip */ }
      setBulkProgress(Math.round(((i + 1) / targets.length) * 100));
    }
    const blob = await zip.generateAsync({ type: "blob" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `tikke_gifts_${targets.length}개.zip`;
    a.click();
    URL.revokeObjectURL(a.href);
    setBulkStatus("done");
    setTimeout(() => { setBulkStatus("idle"); setBulkProgress(0); }, 2000);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, overflow: "hidden" }}>
      <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {/* 라이브 갤러리 (AP2) */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, background: "rgba(0,242,234,0.06)", border: "1px solid rgba(0,242,234,0.2)", borderRadius: 7, padding: "6px 10px" }}>
          <span style={{ fontSize: 11, color: "#00F2EA", fontWeight: 700, flexShrink: 0 }}>🎁 라이브 갤러리</span>
          <span style={{ fontSize: 10, color: "var(--text-muted)", flex: 1 }}>
            {galleryState?.error
              ? `오류: ${galleryState.error}`
              : galleryState && galleryState.count > 0
                ? `${galleryState.count}개 선물 사전 로드됨 (${new Date(galleryState.fetchedAt).toLocaleTimeString("ko-KR")})`
                : "라이브 연결 시 현재 룸의 전체 선물 카탈로그 자동 로드"}
          </span>
          <button onClick={() => void handleGalleryRefetch()} disabled={galleryLoading}
            style={{ padding: "3px 8px", fontSize: 10, fontWeight: 700, borderRadius: 4, cursor: galleryLoading ? "not-allowed" : "pointer", flexShrink: 0,
              background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)", color: "#00F2EA",
              opacity: galleryLoading ? 0.5 : 1 }}>
            {galleryLoading ? "가져오는 중..." : "다시 가져오기"}
          </button>
        </div>

        {/* 새로운 선물 가져오기 */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.2)", borderRadius: 7, padding: "6px 10px" }}>
          <span style={{ fontSize: 11, color: "#FBBF24", fontWeight: 700, flexShrink: 0 }}>새로운 선물 가져오기</span>
          <span style={{ fontSize: 10, color: "var(--text-muted)", flex: 1 }}>
            {tikfinityStatus === "loading" ? "불러오는 중..." : tikfinityStatus === "error" ? "오류 발생" : tikfinityGifts.length > 0 ? `${tikfinityGifts.length}개 선물 로드됨` : "최신 선물 목록을 자동으로 가져옵니다"}
          </span>
          <button onClick={() => void handleTogglePolling()}
            style={{ padding: "3px 8px", fontSize: 10, fontWeight: 700, borderRadius: 4, cursor: "pointer", flexShrink: 0,
              background: tikfinityWatching ? "rgba(52,211,153,0.12)" : "rgba(255,255,255,0.05)",
              border: `1px solid ${tikfinityWatching ? "rgba(52,211,153,0.3)" : "var(--border)"}`,
              color: tikfinityWatching ? "#34D399" : "var(--text-muted)" }}>
            {tikfinityWatching ? "자동갱신 ON" : "자동갱신 OFF"}
          </button>
          <button onClick={() => void handleFetch()} disabled={tikfinityStatus === "loading"}
            style={{ padding: "3px 8px", fontSize: 10, fontWeight: 700, borderRadius: 4, cursor: tikfinityStatus === "loading" ? "not-allowed" : "pointer", flexShrink: 0,
              background: "rgba(251,191,36,0.1)", border: "1px solid rgba(251,191,36,0.3)", color: "#FBBF24",
              opacity: tikfinityStatus === "loading" ? 0.5 : 1 }}>
            지금 가져오기
          </button>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input type="text" placeholder="선물 이름 검색..." value={search} onChange={(e) => setSearch(e.target.value)}
            style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, padding: "5px 10px", color: "var(--text)", fontSize: 12, outline: "none", flex: 1, minWidth: 140 }} />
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
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button onClick={() => isAllSelected ? setSelected(new Set()) : setSelected(new Set(filtered.map((g) => g.id)))}
            style={{ padding: "4px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>
            {isAllSelected ? "선택 해제" : "전체 선택"}
          </button>
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{filtered.length}/{allGifts.length}개</span>
          {selected.size > 0 && (
            <>
              <span style={{ fontSize: 12, color: "var(--primary)", fontWeight: 700 }}>{selected.size}개 선택</span>
              <button onClick={() => void downloadSelected()} disabled={bulkStatus === "loading"} style={{
                padding: "4px 14px", fontSize: 12, fontWeight: 700, borderRadius: 5,
                cursor: bulkStatus === "loading" ? "not-allowed" : "pointer",
                background: bulkStatus === "done" ? "rgba(52,211,153,0.15)" : "rgba(0,242,234,0.12)",
                border: `1px solid ${bulkStatus === "done" ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`,
                color: bulkStatus === "done" ? "#34D399" : "var(--primary)",
              }}>
                {bulkStatus === "loading" ? `⏳ ${bulkProgress}%` : bulkStatus === "done" ? "✓ 완료" : `⬇ PNG ZIP (${selected.size}개)`}
              </button>
              <button onClick={() => setSelected(new Set())} style={{ padding: "4px 8px", fontSize: 11, borderRadius: 5, cursor: "pointer", background: "transparent", border: "1px solid var(--border)", color: "var(--text-muted)" }}>✕</button>
            </>
          )}
        </div>
      </div>
      <div style={{ flex: 1, overflowY: "auto", padding: 12 }}>
        {filtered.length === 0 ? (
          <div style={{ padding: 40, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>검색 결과 없음</div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(100px, 1fr))", gap: 8 }}>
            {filtered.map((gift) => {
              const isSel = selected.has(gift.id);
              return (
                <div key={gift.id} onClick={() => toggleSelect(gift.id)}
                  style={{
                    background: isSel ? "rgba(0,242,234,0.06)" : "var(--surface)",
                    border: `1px solid ${isSel ? "rgba(0,242,234,0.5)" : "var(--border)"}`,
                    borderRadius: 10, padding: "10px 8px 8px",
                    display: "flex", flexDirection: "column", alignItems: "center", gap: 6,
                    cursor: "pointer", position: "relative", userSelect: "none",
                    transition: "border-color 0.12s, background 0.12s",
                  }}>
                  {isSel && (
                    <div style={{ position: "absolute", top: 5, right: 5, width: 16, height: 16, borderRadius: "50%", background: "var(--primary)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 9, color: "#000", fontWeight: 900 }}>✓</div>
                  )}
                  <div style={{ width: 56, height: 56, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 8, background: "var(--surface-2)", overflow: "hidden" }}>
                    <img src={gift.image} alt={gift.name} style={{ width: 48, height: 48, objectFit: "contain" }} onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: "var(--text)", textAlign: "center", lineHeight: 1.3, overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", width: "100%" }}>
                    {gift.name}
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: diamondColor(gift.diamondCount) }}>◈ {gift.diamondCount.toLocaleString()}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ── 메뉴판 탭 ─────────────────────────────────────────────────────────────────

interface GiftPickerProps {
  onSelect: (giftId: number, giftName: string, giftImageUrl: string) => void;
  onClose: () => void;
}

function GiftPicker({ onSelect, onClose }: GiftPickerProps): React.ReactElement {
  const runtimeImages = useGiftImageStore((s) => s.images);
  const [search, setSearch] = useState("");

  const gifts = useMemo(() => {
    const q = search.toLowerCase();
    return TIKTOK_GIFTS.filter((g) => !q || g.name.toLowerCase().includes(q)).slice(0, 100);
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

// ── 선물 사운드 탭 ────────────────────────────────────────────────────────────

function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

export function GiftSoundTab(): React.ReactElement {
  const runtimeImages = useGiftImageStore((s) => s.images);
  const [soundFiles, setSoundFiles] = useState<GiftSoundFile[]>([]);
  const [rules, setRules] = useState<GiftSoundRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selGift, setSelGift] = useState<{ id: number; name: string; image: string } | null>(null);
  const [selSoundId, setSelSoundId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 재생 방식 설정
  const [simultaneous, setSimultaneous] = useState(false);
  const [maxQueue, setMaxQueue] = useState(1000);
  const [emoteDedupeMs, setEmoteDedupeMs] = useState(0);

  useEffect(() => {
    const s = (window as unknown as TikkeWindow).tikke?.settings;
    if (!s) return;
    void Promise.all([s.get("soundSimultaneous"), s.get("soundMaxQueue"), s.get("soundEmoteDedupeMs")])
      .then(([sim, mq, em]) => {
        if (sim !== undefined && sim !== null) setSimultaneous(sim === true);
        if (typeof mq === "number") setMaxQueue(mq);
        if (typeof em === "number") setEmoteDedupeMs(em);
      });
  }, []);

  function saveSetting(key: string, value: unknown): void {
    void (window as unknown as TikkeWindow).tikke?.settings?.set(key, value);
  }

  function dispatchSoundConfig(sim: boolean, mq: number): void {
    window.dispatchEvent(new CustomEvent("tikke:sound:configChanged", { detail: { simultaneous: sim, maxQueue: mq } }));
  }

  useEffect(() => {
    const sound = (window as unknown as TikkeWindow).tikke?.sound;
    if (!sound) { setLoading(false); return; }
    Promise.all([sound.listFiles(), sound.listRules()])
      .then(([files, allRules]) => {
        setSoundFiles(files);
        setRules(allRules.filter((r) => r.eventType === "gift"));
        if (files[0]) setSelSoundId(files[0].id);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  function getGiftInfo(giftId?: number) {
    if (giftId == null) return null;
    const g = TIKTOK_GIFTS.find((x) => x.id === giftId);
    const img = runtimeImages.get(giftId) ?? g?.image ?? "";
    return g ? { name: g.name, image: img, diamonds: g.diamondCount } : null;
  }

  async function handleAdd(): Promise<void> {
    if (!selGift || !selSoundId) return;
    const sound = (window as unknown as TikkeWindow).tikke?.sound;
    if (!sound) return;
    setSaving(true);
    setError(null);
    const id = await sound.newId();
    const rule: GiftSoundRule = {
      id,
      eventType: "gift",
      condition: { giftId: selGift.id, giftName: selGift.name },
      soundId: selSoundId,
      enabled: true,
      createdAt: Date.now(),
    };
    const res = await sound.addRule(rule);
    if (res?.error) { setError(res.error); setSaving(false); return; }
    setRules((prev) => [...prev, rule]);
    setSelGift(null);
    setSelSoundId(soundFiles[0]?.id ?? "");
    setShowForm(false);
    setSaving(false);
  }

  async function handleAddFiles(): Promise<void> {
    const sound = (window as unknown as TikkeWindow).tikke?.sound;
    if (!sound) return;
    const result = await sound.openDialog();
    if (result.canceled || result.paths.length === 0) return;
    for (const filePath of result.paths) {
      const name = basename(filePath).replace(/\.[^.]+$/, "");
      const id = await sound.newId();
      const file: GiftSoundFile = { id, name, filePath, volume: 0.8 };
      const res = await sound.addFile({ ...file, durationMs: null, createdAt: Date.now() });
      if (res?.error) { setError(res.error); return; }
      setSoundFiles((prev) => [...prev, file]);
      if (!selSoundId) setSelSoundId(id);
    }
  }

  async function handleDelete(id: string): Promise<void> {
    await (window as unknown as TikkeWindow).tikke?.sound?.deleteRule(id);
    setRules((prev) => prev.filter((r) => r.id !== id));
  }

  async function handleToggle(id: string, enabled: boolean): Promise<void> {
    await (window as unknown as TikkeWindow).tikke?.sound?.toggleRule(id, enabled);
    setRules((prev) => prev.map((r) => r.id === id ? { ...r, enabled } : r));
  }

  const rowStyle: React.CSSProperties = {
    display: "flex", alignItems: "center", gap: 10,
    padding: "10px 14px", background: "var(--surface-2)",
    border: "1px solid var(--border)", borderRadius: 8,
  };

  const inpStyle: React.CSSProperties = {
    background: "var(--surface)", border: "1px solid var(--border)",
    borderRadius: 5, padding: "6px 10px", color: "var(--text)", fontSize: 12, outline: "none",
  };

  if (loading) return <div style={{ padding: 40, textAlign: "center", color: "var(--text-muted)" }}>로딩 중...</div>;

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, overflow: "hidden" }}>
      {/* 재생 방식 설정 */}
      <div style={{ padding: "8px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", flexDirection: "column", gap: 8, background: "rgba(0,0,0,0.15)" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>동시 재생</span>
            <button onClick={() => { const v = !simultaneous; setSimultaneous(v); saveSetting("soundSimultaneous", v); dispatchSoundConfig(v, maxQueue); }}
              style={{ width: 36, height: 20, borderRadius: 10, background: simultaneous ? "var(--primary)" : "var(--border)", border: "none", cursor: "pointer", position: "relative", transition: "background 0.2s" }}>
              <div style={{ position: "absolute", top: 2, left: simultaneous ? 18 : 2, width: 16, height: 16, borderRadius: "50%", background: simultaneous ? "#000" : "var(--text-muted)", transition: "left 0.2s" }} />
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{simultaneous ? "최대 동시 재생" : "최대 대기열"}</span>
            <input type="number" min={1} max={1000} value={maxQueue}
              onChange={(e) => { const v = Math.max(1, Math.min(1000, parseInt(e.target.value) || 10)); setMaxQueue(v); saveSetting("soundMaxQueue", v); dispatchSoundConfig(simultaneous, v); }}
              style={{ width: 52, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 4, padding: "2px 5px", color: "var(--text)", fontSize: 11, textAlign: "center" }} />
            <span style={{ fontSize: 10, color: "var(--text-muted)" }}>개</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>이모티콘 중복방지</span>
            <input type="number" min={0} max={5000} step={50} value={emoteDedupeMs}
              onChange={(e) => { const v = Math.max(0, parseInt(e.target.value) || 0); setEmoteDedupeMs(v); saveSetting("soundEmoteDedupeMs", v); }}
              style={{ width: 60, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 4, padding: "2px 5px", color: "var(--text)", fontSize: 11, textAlign: "center" }} />
            <span style={{ fontSize: 10, color: "var(--text-muted)" }}>ms</span>
          </div>
        </div>
        {/* 설명 */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 16, fontSize: 10, color: "var(--text-dim)", lineHeight: 1.5 }}>
          <span>
            <b style={{ color: "var(--text-muted)" }}>동시 재생 ON</b> — 여러 선물 소리가 겹쳐서 동시에 재생. 최대 동시 재생 수 초과 시 드랍.
          </span>
          <span>
            <b style={{ color: "var(--text-muted)" }}>동시 재생 OFF</b> — 소리가 끝난 뒤 다음 소리 순서대로 재생. 최대 대기열 초과 시 드랍.
          </span>
          <span>
            <b style={{ color: "var(--text-muted)" }}>이모티콘 중복방지 0</b> — 중복 방지 없음. 이모티콘마다 소리 재생.
            &nbsp;<b style={{ color: "var(--text-muted)" }}>100</b> — 100ms 이내 연속 이모티콘은 첫 번째만 재생.
          </span>
        </div>
      </div>
      {/* 헤더 */}
      <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
          선물 수신 시 지정한 사운드를 자동 재생합니다.
        </span>
        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
          <button
            onClick={() => void (window as unknown as { tikke?: { openExternal?: (url: string) => Promise<void> } }).tikke?.openExternal?.("https://tikke.kr/guide/gift-sound.html")}
            style={{ padding: "6px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(255,255,255,0.05)", border: "1px solid var(--border)", color: "var(--text-muted)" }}
          >📖 가이드</button>
          <button
            onClick={() => void handleAddFiles()}
            style={{ padding: "6px 12px", background: "var(--primary)", border: "none", borderRadius: 6, color: "#000", cursor: "pointer", fontSize: 12, fontWeight: 700 }}
          >+ 파일 추가</button>
          <button
            onClick={() => { setShowForm((v) => !v); setError(null); }}
            style={{ padding: "6px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)", color: "var(--primary)" }}
          >+ 선물 추가</button>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
        {/* 선물 추가 폼 */}
        {showForm && (
          <div style={{ padding: 14, background: "rgba(0,242,234,0.04)", border: "1px solid rgba(0,242,234,0.2)", borderRadius: 8, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)" }}>선물 → 사운드 추가</div>

            {error && <div style={{ fontSize: 11, color: "var(--secondary)", padding: "4px 8px", background: "rgba(255,0,80,0.08)", borderRadius: 5 }}>{error}</div>}

            {soundFiles.length === 0 && (
              <div style={{ fontSize: 12, color: "var(--secondary)" }}>먼저 사운드 라이브러리에서 사운드를 추가하세요.</div>
            )}

            {soundFiles.length > 0 && (
              <>
                {/* 선물 선택 */}
                <div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>1. 선물 선택</div>
                  {selGift ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", background: "var(--surface)", border: "1px solid rgba(0,242,234,0.3)", borderRadius: 7 }}>
                      <img src={selGift.image} alt={selGift.name} style={{ width: 36, height: 36, objectFit: "contain" }} />
                      <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>{selGift.name}</span>
                      <button onClick={() => setPickerOpen(true)} style={{ padding: "3px 10px", fontSize: 11, borderRadius: 5, cursor: "pointer", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>변경</button>
                    </div>
                  ) : (
                    <button onClick={() => setPickerOpen(true)} style={{ padding: "8px 16px", width: "100%", fontSize: 12, fontWeight: 700, borderRadius: 7, cursor: "pointer", background: "rgba(255,0,80,0.08)", border: "1px dashed rgba(255,0,80,0.3)", color: "#FF0050" }}>
                      🎁 선물 선택...
                    </button>
                  )}
                </div>

                {/* 사운드 선택 */}
                <div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>2. 사운드 선택</div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <select value={selSoundId} onChange={(e) => setSelSoundId(e.target.value)} style={{ ...inpStyle, flex: 1 }}>
                      {soundFiles.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                    </select>
                    <button onClick={() => { const sound = (window as unknown as TikkeWindow).tikke?.sound; if (selSoundId) void sound?.playFile(selSoundId); }}
                      title="미리 듣기"
                      style={{ padding: "6px 10px", fontSize: 12, borderRadius: 5, cursor: "pointer", background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.25)", color: "var(--primary)" }}>▷</button>
                  </div>
                </div>

                {/* 버튼 */}
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                  <button onClick={() => { setShowForm(false); setSelGift(null); setError(null); }}
                    style={{ padding: "6px 14px", background: "transparent", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}>취소</button>
                  <button onClick={() => void handleAdd()} disabled={!selGift || !selSoundId || saving}
                    style={{ padding: "6px 14px", background: selGift && selSoundId ? "var(--primary)" : "rgba(0,242,234,0.15)", color: selGift && selSoundId ? "#000" : "rgba(0,242,234,0.4)", border: "none", borderRadius: 5, cursor: selGift && selSoundId ? "pointer" : "not-allowed", fontSize: 12, fontWeight: 700 }}>
                    {saving ? "저장 중..." : "추가"}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* 기존 매핑 목록 */}
        {rules.length === 0 && !showForm ? (
          <div style={{ padding: "40px 0", textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
            아직 선물 사운드가 없습니다.<br />
            <span style={{ fontSize: 12 }}>위의 + 추가 버튼으로 선물마다 사운드를 지정하세요.</span>
          </div>
        ) : (
          rules.map((rule) => {
            const giftInfo = getGiftInfo(rule.condition.giftId);
            const soundFile = soundFiles.find((f) => f.id === rule.soundId);
            return (
              <div key={rule.id} style={{ ...rowStyle, opacity: rule.enabled ? 1 : 0.45 }}>
                {/* 선물 */}
                {giftInfo ? (
                  <>
                    <img src={giftInfo.image} alt={giftInfo.name} style={{ width: 36, height: 36, objectFit: "contain", flexShrink: 0 }} onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
                    <div style={{ minWidth: 0, flexShrink: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 120 }}>{giftInfo.name}</div>
                      <div style={{ fontSize: 10, color: diamondColor(giftInfo.diamonds), fontWeight: 700 }}>◈ {giftInfo.diamonds.toLocaleString()}</div>
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: 12, color: "var(--text-muted)", flexShrink: 0 }}>
                    {rule.condition.giftName ?? `giftId=${rule.condition.giftId ?? "?"}`}
                  </div>
                )}

                {/* 화살표 */}
                <span style={{ fontSize: 16, color: "var(--text-dim)", flexShrink: 0 }}>→</span>

                {/* 사운드 */}
                <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 6 }}>
                  <div style={{ fontSize: 12, color: soundFile ? "var(--text)" : "var(--secondary)", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                    🔊 {soundFile?.name ?? "(삭제된 파일)"}
                  </div>
                  {soundFile && (
                    <>
                      <input
                        type="range" min={0} max={1} step={0.01}
                        value={soundFile.volume}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          setSoundFiles((prev) => prev.map((f) => f.id === soundFile.id ? { ...f, volume: v } : f));
                          void (window as unknown as TikkeWindow).tikke?.sound?.updateVolume(soundFile.id, v);
                        }}
                        style={{ width: 72, accentColor: "#FBBF24", flexShrink: 0 }}
                      />
                      <span style={{ fontSize: 11, color: "var(--text-muted)", flexShrink: 0, minWidth: 30, textAlign: "right" }}>
                        {Math.round(soundFile.volume * 100)}%
                      </span>
                      <button
                        onClick={() => void (window as unknown as TikkeWindow).tikke?.sound?.playFile(rule.soundId)}
                        title="미리 듣기"
                        style={{ padding: "3px 7px", fontSize: 13, background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.25)", borderRadius: 5, cursor: "pointer", flexShrink: 0, lineHeight: 1 }}
                      >🔊</button>
                    </>
                  )}
                </div>

                {/* 토글 */}
                <button onClick={() => void handleToggle(rule.id, !rule.enabled)}
                  style={{ padding: "4px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer", flexShrink: 0,
                    background: rule.enabled ? "rgba(52,211,153,0.12)" : "rgba(255,255,255,0.05)",
                    border: `1px solid ${rule.enabled ? "rgba(52,211,153,0.3)" : "var(--border)"}`,
                    color: rule.enabled ? "#34D399" : "var(--text-muted)" }}>
                  {rule.enabled ? "ON" : "OFF"}
                </button>

                {/* 삭제 */}
                <button onClick={() => void handleDelete(rule.id)}
                  style={{ padding: "4px 10px", fontSize: 12, borderRadius: 5, cursor: "pointer", flexShrink: 0, background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.2)", color: "var(--secondary)" }}>
                  ✕
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* 선물 선택 모달 */}
      {pickerOpen && (
        <GiftPicker
          onSelect={(id, name, image) => { setSelGift({ id, name, image }); setPickerOpen(false); }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}

function MenuBoardTab(): React.ReactElement {
  const { boards, activeId, activatedCells, addBoard, updateBoard, removeBoard, setActive, getActive, upsertCell, removeCell, applyColorToAll, applyFontSizeToAll, applyFontWeightToAll, swapCells, grayscale, setGrayscale } = useMenuBoardStore();
  const [dragSrc, setDragSrc] = useState<{ row: number; col: number } | null>(null);
  const [pickerCell, setPickerCell] = useState<{ row: number; col: number } | null>(null);
  const [typePickerCell, setTypePickerCell] = useState<{ row: number; col: number } | null>(null);
  const [bulkBgColor, setBulkBgColor] = useState("#1E293B");
  const [bulkTextColor, setBulkTextColor] = useState("#FFFFFF");
  const [bulkFontSize, setBulkFontSize] = useState(14);
  const [bulkFontWeight, setBulkFontWeight] = useState(700);
  const [bulkThickness, setBulkThickness] = useState(7);
  const [editCell, setEditCell] = useState<MenuCell | null>(null);
  const [isTranslating, setIsTranslating] = useState(false);
  const titleEnManualRef = React.useRef(false);
  const translateTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [overlayUrl, setOverlayUrl] = useState("");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied">("idle");
  const [syncStatus, setSyncStatus] = useState<"idle" | "syncing" | "synced">("idle");
  const [flipLang, setFlipLang] = useState<"ko" | "en">("ko");
  const [flipFading, setFlipFading] = useState(false);
  const [importStatus, setImportStatus] = useState<"idle" | "ok" | "err">("idle");
  const [downloading, setDownloading] = useState(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const runtimeImages = useGiftImageStore((s) => s.images);
  const events = useEventStore((s) => s.events);
  const activateGift = useMenuBoardStore((s) => s.activateGift);

  // 오버레이 URL 로드
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.cloudOverlay?.getUrls().then((urls) => setOverlayUrl(urls["메뉴판"] ?? "")).catch(() => {});
  }, []);

  // SQLite에서 메뉴판 데이터 로드 (최초 1회)
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.settings) return;
    tikke.settings.get("menuBoardData").then((raw) => {
      if (typeof raw !== "string" || !raw) return;
      try {
        const { boards: b, activeId: a } = JSON.parse(raw) as { boards: import("../stores/menuBoardStore").MenuBoard[]; activeId: string | null };
        if (Array.isArray(b) && b.length > 0) {
          useMenuBoardStore.setState({ boards: b, activeId: a ?? b[0]?.id ?? null });
        }
      } catch {}
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // boards 변경 시 오버레이 자동 동기화 (300ms debounce → 슬라이더 드래그 중 과부하 방지)
  useEffect(() => {
    const board = getActive();
    if (!board) return;
    const tikke = (window as unknown as TikkeWindow).tikke;
    setSyncStatus("syncing");
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      void tikke?.overlay?.send({ type: "menu_board_sync", payload: board });
      setSyncStatus("synced");
      setTimeout(() => setSyncStatus("idle"), 1500);
    }, 300);
    return () => { if (syncTimerRef.current) clearTimeout(syncTimerRef.current); };
  }, [boards, activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // boards 변경 시 SQLite 자동 저장 (1000ms debounce)
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.settings) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      const { boards: b, activeId: a } = useMenuBoardStore.getState();
      void tikke?.settings?.set("menuBoardData", JSON.stringify({ boards: b, activeId: a }));
    }, 1000);
    return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current); };
  }, [boards, activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // JSON 내보내기
  function handleExport(): void {
    const { boards: b } = useMenuBoardStore.getState();
    const json = JSON.stringify({ version: 1, boards: b }, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `tikke-menuboard-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // JSON 불러오기
  function handleImport(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(reader.result as string) as { boards?: import("../stores/menuBoardStore").MenuBoard[] };
          if (!Array.isArray(data.boards)) throw new Error("invalid");
          useMenuBoardStore.setState({ boards: data.boards, activeId: data.boards[0]?.id ?? null });
          setImportStatus("ok");
          setTimeout(() => setImportStatus("idle"), 2000);
        } catch {
          setImportStatus("err");
          setTimeout(() => setImportStatus("idle"), 2000);
        }
      };
      reader.readAsText(file);
    };
    input.click();
  }

  function handleCopy(): void {
    const tikke = (window as unknown as TikkeWindow).tikke;
    const scale = board?.overlayScale ?? 1;
    const url = scale !== 1
      ? overlayUrl + (overlayUrl.includes("?") ? "&" : "?") + `scale=${scale}`
      : overlayUrl;
    void tikke?.clipboard?.write(url).then(() => {
      setCopyStatus("copied");
      setTimeout(() => setCopyStatus("idle"), 2000);
    });
  }



  // gridZoom 동적 계산 제거 — 무한 루프 위험. 컨테이너 overflow로 처리.

  // 선물 이벤트 수신 시 셀 활성화
  useEffect(() => {
    const giftEvents = events.filter((e): e is GiftEvent => e.type === "gift");
    if (!giftEvents.length) return;
    const latest = giftEvents[giftEvents.length - 1];
    if (latest.giftId != null) activateGift(latest.giftId);
  }, [events, activateGift]);

  const board = getActive();

  // Del 키 → 셀 삭제 단축키
  useEffect(() => {
    if (!editCell || !board) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Delete") return;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return; // 입력창 포커스 중엔 무시
      removeCell(board.id, editCell.id);
      setEditCell(null);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [editCell, board, removeCell]); // eslint-disable-line react-hooks/exhaustive-deps

  // 한/영 뒤집기 미리보기 루프
  useEffect(() => {
    setFlipLang("ko");
    setFlipFading(false);
    if (!board?.flipEnabled || !board.flipIntervalMs) return;
    if (!board.cells.some((c) => c.titleEn)) return;
    const interval = board.flipIntervalMs;
    let timer: ReturnType<typeof setTimeout>;
    function cycle() {
      setFlipFading(true);
      timer = setTimeout(() => {
        setFlipLang((prev) => prev === "ko" ? "en" : "ko");
        setFlipFading(false);
        timer = setTimeout(cycle, interval);
      }, 500);
    }
    timer = setTimeout(cycle, interval);
    return () => clearTimeout(timer);
  }, [board?.flipEnabled, board?.flipIntervalMs, board?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function exportBoardAsPng(): Promise<void> {
    if (!board) return;
    setDownloading(true);
    try {
      const gap = { x: board.gapX ?? 8, y: board.gapY ?? 8 };
      const cellSize = board.cellSize;
      const cols = board.cols;
      const rows = board.rows;
      const canvasW = cols * cellSize + (cols - 1) * gap.x;
      const canvasH = rows * cellSize + (rows - 1) * gap.y;

      const canvas = document.createElement("canvas");
      canvas.width = canvasW;
      canvas.height = canvasH;
      const ctx = canvas.getContext("2d")!;

      // 이미지 프리로드
      const imgCache = new Map<string, HTMLImageElement>();
      const imgUrls = board.cells
        .filter((c) => c.giftImageUrl)
        .map((c) => ({ id: c.giftId!, url: runtimeImages.get(c.giftId!) ?? c.giftImageUrl! }));
      await Promise.all(imgUrls.map(({ id, url }) =>
        new Promise<void>((resolve) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => { imgCache.set(String(id), img); resolve(); };
          img.onerror = () => resolve();
          img.src = url;
        })
      ));

      const radius = board.cellBorderRadius ?? 12;
      const imgSize = board.imgSize ?? 62;
      const textGap = board.textImgGap ?? 4;

      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const cell = board.cells.find((c) => c.row === row && c.col === col);
          if (!cell) continue;

          const x = col * (cellSize + gap.x);
          const y = row * (cellSize + gap.y);

          // 둥근 배경
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(x, y, cellSize, cellSize, radius);
          ctx.clip();
          if (cell.backgroundColor && cell.backgroundColor !== "transparent") {
            ctx.fillStyle = cell.backgroundColor;
            ctx.fillRect(x, y, cellSize, cellSize);
          }

          // 이미지
          const img = imgCache.get(String(cell.giftId));
          if (img) {
            const drawSize = Math.min(imgSize, cellSize * 0.92);
            const ix = x + (cellSize - drawSize) / 2;
            const iy = y + (cellSize - drawSize) / 2 - (cell.title ? textGap : 0);
            ctx.drawImage(img, ix, iy, drawSize, drawSize);
          }
          ctx.restore();

          // 텍스트 (clip 밖에서 그려야 글자가 잘리지 않음)
          if (cell.title) {
            ctx.save();
            ctx.font = `${cell.fontWeight} ${cell.fontSize}px ${board.fontFamily ?? "sans-serif"}`;
            ctx.fillStyle = cell.textColor ?? "#FFFFFF";
            ctx.textAlign = "center";
            ctx.textBaseline = "bottom";
            if (board.strokeWidth) {
              ctx.strokeStyle = board.shadowColor ?? "#000000";
              ctx.lineWidth = board.strokeWidth * 2;
              ctx.strokeText(cell.title, x + cellSize / 2, y + cellSize - textGap, cellSize - 8);
            }
            if (board.shadowBlur) {
              ctx.shadowColor = board.shadowColor ?? "#000000";
              ctx.shadowBlur = board.shadowBlur;
            }
            ctx.fillText(cell.title, x + cellSize / 2, y + cellSize - textGap, cellSize - 8);
            ctx.restore();
          }
        }
      }

      const base64 = canvas.toDataURL("image/png");
      const tikke = (window as unknown as TikkeWindow).tikke;
      await tikke?.savePng?.(base64, `${board.name ?? "메뉴판"}.png`);
    } finally {
      setDownloading(false);
    }
  }

  function handleAddBoard(): void {
    addBoard();
  }

  function handleCellClick(row: number, col: number): void {
    if (!board) return;
    const existing = board.cells.find((c) => c.row === row && c.col === col);
    if (existing) {
      titleEnManualRef.current = !!(existing.titleEn);
      setEditCell(existing);
      // titleEn 없으면 즉시 자동 번역
      if (!existing.titleEn && existing.title) {
        void (async () => {
          try {
            const tikke = (window as unknown as TikkeWindow).tikke;
            const result = await tikke?.translate?.(existing.title, "ko", "en");
            if (result?.text && !titleEnManualRef.current) {
              setEditCell((prev) => prev ? { ...prev, titleEn: result.text } : prev);
            }
          } catch { /* 실패 시 무시 */ }
        })();
      }
    } else {
      setTypePickerCell({ row, col });
    }
  }

  async function handleLocalImagePick(row: number, col: number): Promise<void> {
    setTypePickerCell(null);
    const tikke = (window as unknown as TikkeWindow).tikke;
    const dataUrl = await tikke?.image?.openDialog?.();
    if (!dataUrl || !board) return;
    const cellId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const cell: MenuCell = {
      id: cellId,
      row,
      col,
      title: "",
      giftImageUrl: dataUrl,
      ...DEFAULT_CELL_STYLE,
    };
    upsertCell(board.id, cell);
    // 편집 모달 바로 열기 (제목 입력 유도)
    setEditCell(cell);
  }

  function handleGiftPick(giftId: number, giftName: string, giftImageUrl: string): void {
    if (!board || !pickerCell) return;
    const cellId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const boardId = board.id;
    const cell: MenuCell = {
      id: cellId,
      row: pickerCell.row,
      col: pickerCell.col,
      title: giftName,
      giftId,
      giftName,
      giftImageUrl,
      ...DEFAULT_CELL_STYLE,
    };
    // 즉시 추가 → 비동기로 titleEn 업데이트
    upsertCell(boardId, cell);
    setPickerCell(null);
    void (async () => {
      try {
        const tikke = (window as unknown as TikkeWindow).tikke;
        const result = await tikke?.translate?.(giftName, "ko", "en");
        if (result?.text) upsertCell(boardId, { ...cell, titleEn: result.text });
      } catch { /* 번역 실패 시 무시 */ }
    })();
  }

  const inputStyle: React.CSSProperties = {
    background: "var(--surface-2)", border: "1px solid var(--border)",
    borderRadius: 5, padding: "4px 8px", color: "var(--text)", fontSize: 12, outline: "none",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, overflow: "hidden" }}>
      {/* 상단 툴바 — URL + 저장 + 동기화 */}
      <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {/* URL 행 */}
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input readOnly value={(() => {
            if (!overlayUrl) return "오버레이 URL 로딩 중...";
            const s = board?.overlayScale ?? 1;
            return s !== 1 ? overlayUrl + (overlayUrl.includes("?") ? "&" : "?") + `scale=${s}` : overlayUrl;
          })()} style={{ flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, padding: "5px 10px", color: overlayUrl ? "var(--text-muted)" : "var(--text-dim)", fontSize: 11, fontFamily: "monospace", outline: "none" }} />
          <button onClick={handleCopy} disabled={!overlayUrl} style={{
            padding: "5px 12px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: overlayUrl ? "pointer" : "not-allowed", whiteSpace: "nowrap",
            background: copyStatus === "copied" ? "rgba(52,211,153,0.12)" : "rgba(0,242,234,0.1)",
            border: `1px solid ${copyStatus === "copied" ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`,
            color: copyStatus === "copied" ? "#34D399" : "var(--primary)",
          }}>{copyStatus === "copied" ? "✓ 복사됨" : "URL 복사"}</button>
        </div>
        {/* 버튼 행 */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <button onClick={handleExport} style={{ padding: "5px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer", background: "rgba(251,191,36,0.1)", border: "1px solid rgba(251,191,36,0.3)", color: "#FBBF24" }}>⬇ 내보내기</button>
          <button onClick={handleImport} style={{
            padding: "5px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer",
            background: importStatus === "ok" ? "rgba(52,211,153,0.1)" : importStatus === "err" ? "rgba(255,0,80,0.1)" : "rgba(167,139,250,0.1)",
            border: `1px solid ${importStatus === "ok" ? "rgba(52,211,153,0.4)" : importStatus === "err" ? "rgba(255,0,80,0.3)" : "rgba(167,139,250,0.3)"}`,
            color: importStatus === "ok" ? "#34D399" : importStatus === "err" ? "var(--secondary)" : "#A78BFA",
          }}>{importStatus === "ok" ? "✓ 불러옴" : importStatus === "err" ? "✕ 오류" : "⬆ 불러오기"}</button>
          <button
            onClick={() => void (window as unknown as { tikke?: { openExternal?: (url: string) => Promise<void> } }).tikke?.openExternal?.("https://tikke.kr/guide/menu-board.html")}
            style={{ padding: "5px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer", background: "rgba(255,255,255,0.05)", border: "1px solid var(--border)", color: "var(--text-muted)" }}
          >📖 가이드</button>
          {/* 자동 동기화 상태 */}
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 5 }}>
            <div style={{
              width: 7, height: 7, borderRadius: "50%", flexShrink: 0, transition: "all 0.3s",
              background: syncStatus === "syncing" ? "#FBBF24" : syncStatus === "synced" ? "#34D399" : "rgba(52,211,153,0.35)",
              boxShadow: syncStatus !== "idle" ? `0 0 6px ${syncStatus === "syncing" ? "#FBBF24" : "#34D399"}` : "none",
            }} />
            <span style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
              {syncStatus === "syncing" ? "동기화 중..." : syncStatus === "synced" ? "동기화됨" : "자동 동기화"}
            </span>
          </div>
        </div>
      </div>

      {/* 메뉴판 세트 선택 바 */}
      <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 4, flex: 1, flexWrap: "wrap" }}>
          {boards.map((b) => (
            <button key={b.id} onClick={() => setActive(b.id)} style={{
              padding: "4px 12px", fontSize: 12, fontWeight: 600, borderRadius: 5, cursor: "pointer",
              background: activeId === b.id ? "rgba(0,242,234,0.12)" : "var(--surface-2)",
              border: `1px solid ${activeId === b.id ? "rgba(0,242,234,0.4)" : "var(--border)"}`,
              color: activeId === b.id ? "var(--primary)" : "var(--text-muted)",
            }}>{b.name}</button>
          ))}
        </div>
        <button onClick={handleAddBoard} style={{ padding: "4px 12px", fontSize: 12, fontWeight: 700, borderRadius: 5, cursor: "pointer", background: "rgba(167,139,250,0.12)", border: "1px solid rgba(167,139,250,0.3)", color: "#A78BFA" }}>+ 추가</button>
      </div>

      {!board ? (
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 12, color: "var(--text-muted)" }}>
          <div style={{ fontSize: 32 }}>🎛</div>
          <div style={{ fontSize: 13 }}>메뉴판 세트를 추가하세요</div>
          <button onClick={handleAddBoard} style={{ padding: "8px 20px", background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)", borderRadius: 7, color: "var(--primary)", cursor: "pointer", fontSize: 13, fontWeight: 700 }}>+ 메뉴판 추가</button>
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: 16 }}>
          {/* 메뉴판 이름 + 삭제 */}
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input value={board.name} onChange={(e) => updateBoard({ ...board, name: e.target.value })}
              style={{ ...inputStyle, flex: 1, fontSize: 14, fontWeight: 700 }} />
            <button onClick={() => removeBoard(board.id)} style={{ padding: "4px 10px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.25)", borderRadius: 5, color: "var(--secondary)", cursor: "pointer", fontSize: 11 }}>삭제</button>
          </div>

          {/* 그리드 설정 */}
          <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
            {([
              { label: "행", key: "rows" as const, min: 1, max: 20, step: 1 },
              { label: "열", key: "cols" as const, min: 1, max: 9, step: 1 },
              { label: "셀 크기", key: "cellSize" as const, min: 40, max: 200, step: 2 },
              { label: "가로 간격", key: "gapX" as const, min: -40, max: 20, step: 1 },
            { label: "세로 간격", key: "gapY" as const, min: -40, max: 20, step: 1 },
            ] as { label: string; key: "rows" | "cols" | "cellSize" | "gapX" | "gapY"; min: number; max: number; step: number }[]).map(({ label, key, min, max, step }) => (
              <div key={key} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 36 }}>{label}</span>
                <input type="range" min={min} max={max} step={step} value={board[key]}
                  onChange={(e) => updateBoard({ ...board, [key]: Number(e.target.value) })}
                  style={{ width: 80, accentColor: "var(--primary)" }} />
                <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 24 }}>{board[key]}</span>
              </div>
            ))}
            {/* 이미지 크기 (절댓값 px, 셀 크기 독립) */}
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 36 }}>이미지</span>
              <input type="range" min={10} max={200} step={2}
                value={board.imgSize ?? 62}
                onChange={(e) => updateBoard({ ...board, imgSize: Number(e.target.value) })}
                style={{ width: 80, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 30 }}>{board.imgSize ?? 62}px</span>
            </div>
            {/* 폰트↔이미지 간격 */}
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 36 }}>텍스트 높이</span>
              <input type="range" min={-20} max={40} step={1}
                value={board.textImgGap ?? 4}
                onChange={(e) => updateBoard({ ...board, textImgGap: Number(e.target.value) })}
                style={{ width: 80, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 30 }}>{board.textImgGap ?? 4}px</span>
            </div>
            {/* 셀 모서리 반경 */}
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 36 }}>모서리</span>
              <input type="range" min={0} max={40} step={1}
                value={board.cellBorderRadius ?? 12}
                onChange={(e) => updateBoard({ ...board, cellBorderRadius: Number(e.target.value) })}
                style={{ width: 80, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 30 }}>{board.cellBorderRadius ?? 12}px</span>
            </div>
            {/* OBS 오버레이 화면 배율 — URL에 ?scale=N 자동 추가 */}
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 36 }}>화면 배율</span>
              <input type="range" min={0.5} max={3.0} step={0.1}
                value={board.overlayScale ?? 1}
                onChange={(e) => updateBoard({ ...board, overlayScale: Number(e.target.value) })}
                style={{ width: 80, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 30 }}>{(board.overlayScale ?? 1).toFixed(1)}x</span>
            </div>
          </div>

          {/* 폰트 선택 */}
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 36 }}>폰트</span>
            <FontSelect
              value={board.fontFamily ?? FONT_OPTIONS[0].value}
              entries={FONT_OPTIONS as { label: string; value: string }[]}
              valueIsFontFamily
              onChange={(v) => updateBoard({ ...board, fontFamily: v })}
            />
          </div>

          {/* 전체 색상·폰트 일괄 변경 */}
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "8px 10px", background: "rgba(255,255,255,0.03)", borderRadius: 8, border: "1px solid var(--border)" }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", minWidth: 60 }}>전체 일괄</span>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>배경</span>
              <input type="color" value={bulkBgColor === "transparent" ? "#000000" : bulkBgColor}
                onChange={(e) => { setBulkBgColor(e.target.value); applyColorToAll(board.id, "backgroundColor", e.target.value); }}
                style={{ width: 30, height: 24, borderRadius: 4, border: "1px solid var(--border)", cursor: "pointer", background: "transparent" }} />
              <button onClick={() => { setBulkBgColor("transparent"); applyColorToAll(board.id, "backgroundColor", "transparent"); }}
                style={{ padding: "3px 9px", fontSize: 11, fontWeight: 700, borderRadius: 4, cursor: "pointer", background: bulkBgColor === "transparent" ? "rgba(167,139,250,0.2)" : "rgba(167,139,250,0.08)", border: `1px solid ${bulkBgColor === "transparent" ? "rgba(167,139,250,0.6)" : "rgba(167,139,250,0.3)"}`, color: "#A78BFA" }}>투명</button>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>글자색</span>
              <input type="color" value={bulkTextColor}
                onChange={(e) => { setBulkTextColor(e.target.value); applyColorToAll(board.id, "textColor", e.target.value); }}
                style={{ width: 30, height: 24, borderRadius: 4, border: "1px solid var(--border)", cursor: "pointer", background: "transparent" }} />
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>폰트 크기</span>
              <input type="range" min={4} max={60} value={bulkFontSize}
                onChange={(e) => { setBulkFontSize(Number(e.target.value)); applyFontSizeToAll(board.id, Number(e.target.value)); }}
                style={{ width: 70, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 28 }}>{bulkFontSize}px</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>두께</span>
              <input type="range" min={1} max={20} step={1} value={bulkThickness}
                onChange={(e) => {
                  const lv = Number(e.target.value);
                  setBulkThickness(lv);
                  const fw = Math.min(900, lv * 100);
                  const sw = Math.max(0, lv - 9);
                  applyFontWeightToAll(board.id, fw);
                  updateBoard({ ...board, strokeWidth: sw });
                }}
                style={{ width: 70, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 28 }}>{bulkThickness}</span>
            </div>
          </div>

          {/* 텍스트 스타일 — 외곽선·그림자 */}
          <div style={{ padding: "8px 10px", background: "rgba(255,255,255,0.03)", borderRadius: 8, border: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" as const, letterSpacing: "0.06em" }}>텍스트 스타일</span>
            {([
              { key: "strokeWidth" as const, label: "외곽선", min: 0, max: 8,  suffix: "px" },
              { key: "shadowBlur"  as const, label: "그림자", min: 0, max: 24, suffix: "px" },
            ] as { key: "strokeWidth" | "shadowBlur"; label: string; min: number; max: number; suffix: string }[]).map(({ key, label, min, max, suffix }) => (
              <div key={key} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)", width: 44, flexShrink: 0 }}>{label}</span>
                <input type="range" min={min} max={max} value={(board[key] as number) ?? 0}
                  onChange={(e) => updateBoard({ ...board, [key]: Number(e.target.value) })}
                  style={{ flex: 1, accentColor: "var(--primary)", height: 3 }} />
                <span style={{ fontSize: 11, color: "var(--text-dim)", width: 36 }}>{(board[key] as number) ?? 0}{suffix}</span>
              </div>
            ))}
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)", width: 44, flexShrink: 0 }}>색상</span>
              <input type="color" value={board.shadowColor ?? "#000000"}
                onChange={(e) => updateBoard({ ...board, shadowColor: e.target.value })}
                style={{ width: 36, height: 24, borderRadius: 4, border: "1px solid var(--border)", cursor: "pointer", background: "transparent" }} />
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>외곽선·그림자 공통 색상</span>
            </div>
          </div>

          {/* 한/영 뒤집기 설정 */}
          <div style={{ padding: "8px 10px", background: "rgba(255,255,255,0.03)", borderRadius: 8, border: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", flex: 1 }}>🔄 한/영 뒤집기</span>
              <button
                onClick={() => updateBoard({ ...board, flipEnabled: !board.flipEnabled })}
                style={{
                  padding: "3px 12px", fontSize: 11, fontWeight: 700, borderRadius: 4, cursor: "pointer",
                  background: board.flipEnabled ? "rgba(0,229,255,0.15)" : "rgba(255,255,255,0.05)",
                  border: `1px solid ${board.flipEnabled ? "rgba(0,229,255,0.4)" : "rgba(255,255,255,0.12)"}`,
                  color: board.flipEnabled ? "var(--primary)" : "var(--text-muted)",
                }}
              >{board.flipEnabled ? "ON" : "OFF"}</button>
              <button
                onClick={() => {
                  const next = !grayscale;
                  setGrayscale(next);
                  const tikke = (window as unknown as TikkeWindow).tikke;
                  void tikke?.overlay?.send({ type: "menu_board_grayscale", grayscale: next });
                }}
                style={{
                  padding: "3px 10px", fontSize: 11, fontWeight: 700, borderRadius: 4, cursor: "pointer",
                  background: grayscale ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.05)",
                  border: `1px solid ${grayscale ? "rgba(255,255,255,0.35)" : "rgba(255,255,255,0.12)"}`,
                  color: grayscale ? "#fff" : "var(--text-muted)",
                  whiteSpace: "nowrap" as const,
                }}
              >{grayscale ? "🎨 컬러" : "⬛ 흑백"}</button>
            </div>
            {board.flipEnabled && (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 60 }}>표시 시간</span>
                <input type="range" min={1000} max={30000} step={500}
                  value={board.flipIntervalMs ?? 5000}
                  onChange={(e) => updateBoard({ ...board, flipIntervalMs: Number(e.target.value) })}
                  style={{ flex: 1, accentColor: "var(--primary)", height: 3 }} />
                <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 40 }}>
                  {((board.flipIntervalMs ?? 5000) / 1000).toFixed(1)}s
                </span>
              </div>
            )}
            {board.flipEnabled && (
              <span style={{ fontSize: 10, color: "var(--text-dim)" }}>
                셀 편집에서 영어 제목(EN) 입력 → 오버레이가 한/영을 페이드로 전환
              </span>
            )}
          </div>

          {/* 오버레이 미리보기 */}
          <div ref={previewRef} style={{
            width: "100%", overflowX: "auto",
            background: "rgba(0,0,0,0.45)", borderRadius: 10,
            border: "1px solid var(--border)", padding: "16px",
            minHeight: 220,
            display: "flex", alignItems: "center", justifyContent: "center",
            filter: grayscale ? "grayscale(1)" : undefined,
            opacity: flipFading ? 0 : 1,
            transition: "filter 0.3s ease, opacity 0.5s ease",
          }}>
          <div style={{
            display: "flex",
            flexWrap: "wrap",
            alignContent: "flex-start",
            width: board.cols * (board.cellSize + (board.gapX ?? 8)),
          }}>
            {Array.from({ length: board.rows }, (_, row) =>
              Array.from({ length: board.cols }, (_, col) => {
                const cell = board.cells.find((c) => c.row === row && c.col === col);
                const isActive = cell?.giftId != null && activatedCells.has(cell.giftId);
                const imgUrl = cell?.giftId != null ? (runtimeImages.get(cell.giftId) ?? cell.giftImageUrl) : cell?.giftImageUrl;

                const isSrcCell = dragSrc?.row === row && dragSrc?.col === col;
                const isDragOver = dragSrc && !isSrcCell && dragSrc.row === row && dragSrc.col === col;
                const borderColor = isDragOver ? "#FBBF24" : isActive ? "var(--primary)" : cell ? "rgba(255,255,255,0.1)" : "rgba(255,255,255,0.06)";
                return (
                  // outer: position:relative 만 — zIndex 없음 → stacking context 미생성
                  // 덕분에 내부 텍스트 zIndex가 flex 컨테이너 기준 전역 비교 → 모든 셀 위
                  <div
                    key={`${row}-${col}`}
                    onClick={() => handleCellClick(row, col)}
                    draggable={!!cell}
                    onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; setDragSrc({ row, col }); }}
                    onDragEnd={() => setDragSrc(null)}
                    onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }}
                    onDrop={(e) => { e.preventDefault(); if (dragSrc && board && !isSrcCell) { swapCells(board.id, dragSrc, { row, col }); } setDragSrc(null); }}
                    style={{
                      position: "relative",
                      width: board.cellSize,
                      height: board.cellSize,
                      flexShrink: 0,
                      marginLeft: (board.gapX ?? 8) / 2,
                      marginRight: (board.gapX ?? 8) / 2,
                      marginTop: (board.gapY ?? 8) / 2,
                      marginBottom: (board.gapY ?? 8) / 2,
                      cursor: cell ? "grab" : "pointer",
                    }}
                  >
                    {/* 비주얼 레이어: 이미지 + 배경 */}
                    <div
                      onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.borderColor = "rgba(0,242,234,0.3)"; }}
                      onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.borderColor = borderColor; }}
                      style={{
                        position: "absolute", inset: 0,
                        borderRadius: board.cellBorderRadius ?? 12,
                        border: `2px solid ${cell ? borderColor : "transparent"}`,
                        background: isActive ? "rgba(0,242,234,0.2)" : cell ? cell.backgroundColor : "transparent",
                        overflow: "hidden",
                        boxShadow: isActive ? "0 0 16px rgba(0,242,234,0.4)" : "none",
                        transition: "border-color 0.15s, background 0.15s, box-shadow 0.15s",
                        opacity: isSrcCell ? 0.4 : 1,
                        display: "flex", alignItems: "center", justifyContent: "center",
                      }}
                    >
                      {cell && imgUrl && (
                        <img src={imgUrl} alt={cell.giftName ?? ""} style={{ width: Math.min(board.imgSize ?? 62, board.cellSize * 0.92), height: Math.min(board.imgSize ?? 62, board.cellSize * 0.92), objectFit: "contain" }}
                          onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
                      )}
                      {!cell && null}
                    </div>

                    {/* 텍스트 레이어: 이미지 위 */}
                    {cell && (
                      <div style={{
                        position: "absolute", inset: 0,
                        zIndex: 2,
                        display: "flex", alignItems: "flex-end", justifyContent: "center",
                        paddingBottom: board.textImgGap ?? 4,
                        pointerEvents: "none",
                      }}>
                        <span style={{
                          fontSize: cell.fontSize,
                          fontWeight: cell.fontWeight,
                          color: cell.textColor,
                          fontFamily: board.fontFamily,
                          textAlign: "center", lineHeight: cell.lineHeight ?? 1.2, padding: "0 4px",
                          overflow: "hidden", wordBreak: "break-all",
                          whiteSpace: "pre-line",
                          display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
                          ...(board.strokeWidth ? { WebkitTextStroke: `${board.strokeWidth}px ${board.shadowColor ?? "#000000"}` } : {}),
                          ...(board.shadowBlur ? { textShadow: `0 0 ${board.shadowBlur}px ${board.shadowColor ?? "#000000"}` } : {}),
                        }}>
                          {flipLang === "en" && cell.titleEn ? cell.titleEn : cell.title}
                        </span>
                      </div>
                    )}

                    {/* 다이아 라벨 */}
                    {cell?.giftId != null && (
                      <span style={{ position: "absolute", bottom: 3, right: 5, zIndex: 2, fontSize: 9, color: "rgba(255,255,255,0.4)", pointerEvents: "none" }}>
                        ◈{TIKTOK_GIFTS.find((g) => g.id === cell.giftId)?.diamondCount ?? "?"}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              셀 클릭 → 선물 할당 / 다시 클릭 → 편집. 선물 수신 시 해당 셀 자동 하이라이트.
            </div>
            <button
              onClick={() => void exportBoardAsPng()}
              disabled={downloading || !board}
              style={{
                padding: "7px 16px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: downloading ? "not-allowed" : "pointer", flexShrink: 0,
                background: downloading ? "rgba(0,242,234,0.05)" : "rgba(0,242,234,0.12)",
                border: "1px solid rgba(0,242,234,0.3)", color: "var(--primary)",
                opacity: downloading ? 0.6 : 1,
              }}
            >
              {downloading ? "저장 중..." : "⬇ PNG 저장"}
            </button>
          </div>
        </div>
        </div>
      )}

      {/* 셀 타입 선택 모달 */}
      {typePickerCell && (
        <div
          style={{ position: "fixed", inset: 0, zIndex: 999, background: "rgba(0,0,0,0.65)", display: "flex", alignItems: "center", justifyContent: "center" }}
          onClick={() => setTypePickerCell(null)}
        >
          <div
            style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 14, padding: 24, width: 280, display: "flex", flexDirection: "column", gap: 12 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>셀에 추가할 항목 선택</div>
            <button
              onClick={() => { setPickerCell(typePickerCell); setTypePickerCell(null); }}
              style={{ padding: "12px 16px", background: "rgba(0,242,234,0.08)", border: "1px solid rgba(0,242,234,0.25)", borderRadius: 10, color: "var(--primary)", cursor: "pointer", fontSize: 13, fontWeight: 700, textAlign: "left", display: "flex", alignItems: "center", gap: 10 }}
            >
              <span style={{ fontSize: 20 }}>🎁</span>
              <div>
                <div>선물 선택</div>
                <div style={{ fontSize: 11, color: "var(--text-dim)", fontWeight: 400 }}>TikTok 선물 목록에서 선택</div>
              </div>
            </button>
            <button
              onClick={() => void handleLocalImagePick(typePickerCell.row, typePickerCell.col)}
              style={{ padding: "12px 16px", background: "rgba(167,139,250,0.08)", border: "1px solid rgba(167,139,250,0.25)", borderRadius: 10, color: "#A78BFA", cursor: "pointer", fontSize: 13, fontWeight: 700, textAlign: "left", display: "flex", alignItems: "center", gap: 10 }}
            >
              <span style={{ fontSize: 20 }}>📁</span>
              <div>
                <div>로컬 이미지</div>
                <div style={{ fontSize: 11, color: "var(--text-dim)", fontWeight: 400 }}>내 컴퓨터에서 이미지 파일 선택</div>
              </div>
            </button>
            <button
              onClick={() => setTypePickerCell(null)}
              style={{ padding: "7px 0", background: "transparent", border: "1px solid var(--border)", borderRadius: 8, color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}
            >취소</button>
          </div>
        </div>
      )}

      {/* 선물 선택 모달 */}
      {pickerCell && <GiftPicker onSelect={handleGiftPick} onClose={() => setPickerCell(null)} />}

      {/* 셀 편집 모달 */}
      {editCell && board && (
        <div style={{ position: "fixed", inset: 0, zIndex: 999, background: "rgba(0,0,0,0.7)", display: "flex", alignItems: "center", justifyContent: "center" }} onClick={() => setEditCell(null)}>
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: 20, width: 320, display: "flex", flexDirection: "column", gap: 12 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 700, flex: 1 }}>셀 편집</span>
              <button onClick={() => setEditCell(null)} style={{ background: "transparent", border: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: 16 }}>✕</button>
            </div>

            <div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>제목 KO (Enter로 줄바꿈)</div>
              <textarea
                value={editCell.title}
                onChange={(e) => {
                  const val = e.target.value;
                  setEditCell((prev) => prev ? { ...prev, title: val } : prev);
                  // KO 수정 시 항상 debounce 번역 (EN 수동 입력과 무관)
                  titleEnManualRef.current = false;
                  if (translateTimerRef.current) clearTimeout(translateTimerRef.current);
                  if (!val.trim()) return;
                  translateTimerRef.current = setTimeout(async () => {
                    try {
                      setIsTranslating(true);
                      const tikke = (window as unknown as TikkeWindow).tikke;
                      const result = await tikke?.translate?.(val.trim(), "ko", "en");
                      if (result?.text) {
                        setEditCell((prev) => prev ? { ...prev, titleEn: result.text } : prev);
                      }
                    } catch { /* 번역 실패 시 무시 */ }
                    finally { setIsTranslating(false); }
                  }, 700);
                }}
                rows={2}
                style={{ ...inputStyle, width: "100%", resize: "none", lineHeight: 1.5 }}
              />
            </div>
            <div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4, display: "flex", alignItems: "center", gap: 6 }}>
                제목 EN <span style={{ color: "var(--text-dim)" }}>(뒤집기 영어 버전)</span>
                {isTranslating && <span style={{ fontSize: 10, color: "var(--primary)", opacity: 0.7 }}>번역 중...</span>}
              </div>
              <textarea
                value={editCell.titleEn ?? ""}
                onChange={(e) => {
                  titleEnManualRef.current = true;
                  setEditCell((prev) => prev ? { ...prev, titleEn: e.target.value } : prev);
                }}
                rows={2}
                placeholder="자동 번역 또는 직접 입력"
                style={{ ...inputStyle, width: "100%", resize: "none", lineHeight: 1.5 }}
              />
            </div>

            <div style={{ display: "flex", gap: 12 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>배경색</div>
                <div style={{ display: "flex", gap: 4 }}>
                  <input type="color" value={editCell.backgroundColor === "transparent" ? "#000000" : editCell.backgroundColor}
                    onChange={(e) => setEditCell({ ...editCell, backgroundColor: e.target.value })}
                    style={{ flex: 1, height: 32, borderRadius: 5, border: "1px solid var(--border)", cursor: "pointer", background: "transparent" }} />
                  <button onClick={() => setEditCell({ ...editCell, backgroundColor: "transparent" })}
                    style={{ padding: "0 8px", height: 32, fontSize: 10, fontWeight: 700, borderRadius: 5, cursor: "pointer", background: editCell.backgroundColor === "transparent" ? "rgba(167,139,250,0.2)" : "rgba(167,139,250,0.08)", border: `1px solid ${editCell.backgroundColor === "transparent" ? "rgba(167,139,250,0.6)" : "rgba(167,139,250,0.3)"}`, color: "#A78BFA", whiteSpace: "nowrap" }}>투명</button>
                </div>
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>글자색</div>
                <input type="color" value={editCell.textColor} onChange={(e) => setEditCell({ ...editCell, textColor: e.target.value })}
                  style={{ width: "100%", height: 32, borderRadius: 5, border: "1px solid var(--border)", cursor: "pointer", background: "transparent" }} />
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 48 }}>글자 크기</span>
              <input type="range" min={4} max={60} value={editCell.fontSize} onChange={(e) => setEditCell({ ...editCell, fontSize: Number(e.target.value) })}
                style={{ flex: 1, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 28 }}>{editCell.fontSize}px</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 48 }}>줄 간격</span>
              <input type="range" min={0.8} max={3} step={0.1} value={editCell.lineHeight ?? 1.2}
                onChange={(e) => setEditCell({ ...editCell, lineHeight: Number(e.target.value) })}
                style={{ flex: 1, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 28 }}>{(editCell.lineHeight ?? 1.2).toFixed(1)}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 48 }}>두께</span>
              <input type="range" min={1} max={20} step={1}
                value={Math.min(20, editCell.fontWeight > 900 ? 20 : Math.round(editCell.fontWeight / 100) + Math.max(0, board.strokeWidth ?? 0))}
                onChange={(e) => {
                  const lv = Number(e.target.value);
                  const fw = Math.min(900, lv * 100);
                  const sw = Math.max(0, lv - 9);
                  setEditCell({ ...editCell, fontWeight: fw });
                  updateBoard({ ...board, strokeWidth: sw });
                }}
                style={{ flex: 1, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 28 }}>
                {Math.min(20, Math.round(editCell.fontWeight / 100) + Math.max(0, board.strokeWidth ?? 0))}
              </span>
            </div>

            {/* 로컬 이미지 */}
            <div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>이미지</div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                {editCell.giftImageUrl && (
                  <img
                    src={editCell.giftImageUrl}
                    style={{ width: 40, height: 40, objectFit: "contain", borderRadius: 6, border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", flexShrink: 0 }}
                  />
                )}
                <button
                  onClick={async () => {
                    const tikke = (window as unknown as TikkeWindow).tikke;
                    const dataUrl = await tikke?.image?.openDialog?.();
                    if (dataUrl) setEditCell((prev) => prev ? { ...prev, giftImageUrl: dataUrl } : prev);
                  }}
                  style={{ flex: 1, padding: "6px 10px", background: "rgba(167,139,250,0.1)", border: "1px solid rgba(167,139,250,0.3)", borderRadius: 6, color: "#A78BFA", cursor: "pointer", fontSize: 11, fontWeight: 700 }}>
                  📁 {editCell.giftImageUrl ? "이미지 변경" : "로컬 이미지 선택"}
                </button>
                {editCell.giftImageUrl && (
                  <button
                    onClick={() => setEditCell((prev) => prev ? { ...prev, giftImageUrl: undefined } : prev)}
                    style={{ padding: "6px 10px", background: "rgba(255,0,80,0.06)", border: "1px solid rgba(255,0,80,0.2)", borderRadius: 6, color: "var(--secondary)", cursor: "pointer", fontSize: 11 }}>
                    제거
                  </button>
                )}
              </div>
            </div>

            <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
              <button
                onClick={() => { upsertCell(board.id, editCell); setEditCell(null); }}
                style={{ flex: 1, padding: "8px 0", background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)", borderRadius: 6, color: "var(--primary)", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                저장
              </button>
              <button
                onClick={() => { if (editCell) { removeCell(board.id, editCell.id); setEditCell(null); } }}
                style={{ padding: "8px 14px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.25)", borderRadius: 6, color: "var(--secondary)", cursor: "pointer", fontSize: 12 }}>
                삭제 <span style={{ fontSize: 10, opacity: 0.6 }}>Del</span>
              </button>
              <button
                onClick={() => { setTypePickerCell({ row: editCell.row, col: editCell.col }); removeCell(board.id, editCell.id); setEditCell(null); }}
                style={{ padding: "8px 14px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text-muted)", cursor: "pointer", fontSize: 11 }}>
                교체
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 메인 컴포넌트 ─────────────────────────────────────────────────────────────

export function MenuBoard(): React.ReactElement {
  return <MenuBoardTab />;
}

export function GiftBrowser(): React.ReactElement {
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, overflow: "hidden" }}>
      <div style={{ padding: "10px 16px 0", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
        <h1 style={{ fontSize: 15, fontWeight: 700 }}>선물 브라우저</h1>
      </div>
      <GiftListTab />
    </div>
  );
}

function FontPreviewText({ fontFamily }: { fontFamily: string }): React.ReactElement {
  useEffect(() => {
    const matches = fontFamily.match(/"([^"]+)"/g);
    if (!matches) return;
    const families = matches.map(m => m.replace(/"/g, "").trim()).filter(Boolean);
    if (!families.length) return;
    const gUrl = `https://fonts.googleapis.com/css2?family=${families.map(f => f.replace(/ /g, "+")).join("&family=")}&display=swap`;
    const id = "gf-mb-" + families.join("-").slice(0, 40);
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id; link.rel = "stylesheet"; link.href = gUrl;
    document.head.appendChild(link);
  }, [fontFamily]);
  return (
    <span style={{ fontSize: 12, color: "var(--text-muted)", fontFamily }}>
      미리보기 Hello Aa 가나다 1234
    </span>
  );
}
