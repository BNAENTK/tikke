// 틱피니티식 "선물 → 사운드" 빌더. 한 테이블에서 트리거 선물 + Myinstants/내파일 사운드 + 볼륨 매핑.
import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { t, useLang } from "../i18n";
import { createPortal } from "react-dom";
import { useSoundStore, type SoundFile, type SoundRule } from "../stores/soundStore";
import { useTikfinityGiftStore } from "../stores/tikfinityGiftStore";
import { useGiftImageStore } from "../stores/giftImageStore";
import { TIKTOK_GIFTS_UNIQUE } from "../data/giftDedup";
import { SoundPicker, type PickedSound } from "../components/SoundPicker";

// ── IPC 타입 ────────────────────────────────────────────────────────────────────

type SoundIpc = {
  listFiles: () => Promise<SoundFile[]>;
  addFile: (file: SoundFile) => Promise<{ error?: string }>;
  deleteFile: (id: string) => Promise<void>;
  updateVolume: (id: string, volume: number) => Promise<void>;
  updateRate: (id: string, rate: number) => Promise<void>;
  listRules: () => Promise<SoundRule[]>;
  addRule: (rule: SoundRule) => Promise<{ error?: string }>;
  deleteRule: (id: string) => Promise<void>;
  toggleRule: (id: string, enabled: boolean) => Promise<void>;
  playFile: (id: string) => Promise<void>;
  stopAll: () => Promise<void>;
  newId: () => Promise<string>;
};

type SettingsIpc = {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<unknown>;
};

function getSound(): SoundIpc | null {
  return (window as unknown as { tikke?: { sound?: SoundIpc } }).tikke?.sound ?? null;
}
function getSettings(): SettingsIpc | null {
  return (window as unknown as { tikke?: { settings?: SettingsIpc } }).tikke?.settings ?? null;
}

type GtaIpc = {
  testWebhook: (rule: { url: string; label: string; giftId: number; giftName: string }) => Promise<{ ok: boolean; error?: string }>;
};
function getGta(): GtaIpc | null {
  return (window as unknown as { tikke?: { gta?: GtaIpc } }).tikke?.gta ?? null;
}

// 선물별 웹훅 룰 — gtaGiftWebhooks 설정에 JSON 배열로 저장 (GTA5 브릿지 페이지와 공유)
interface GiftWebhookRule { giftId: number; giftName: string; label: string; url: string }
function parseWebhookRules(v: unknown): GiftWebhookRule[] {
  try { const a = JSON.parse(String(v || "[]")); return Array.isArray(a) ? a : []; } catch { return []; }
}

// ── 선물 데이터 (아이콘+이름+다이아) ──────────────────────────────────────────────

interface GiftEntry { id: number; name: string; diamondCount: number; imageUrl: string; }

function useAllGifts(): GiftEntry[] {
  const tikfinityGifts = useTikfinityGiftStore((s) => s.gifts);
  const runtimeImages = useGiftImageStore((s) => s.images);
  return useMemo(() => {
    const tfMap = new Map(tikfinityGifts.map((g) => [g.id, g]));
    const base: GiftEntry[] = TIKTOK_GIFTS_UNIQUE.map((g) => {
      const tf = tfMap.get(g.id);
      return tf
        ? { id: g.id, name: tf.name, diamondCount: tf.diamondCount, imageUrl: tf.imageUrl }
        : { id: g.id, name: g.name, diamondCount: g.diamondCount, imageUrl: g.image };
    });
    const baseIds = new Set(base.map((g) => g.id));
    for (const tf of tikfinityGifts) {
      if (!baseIds.has(tf.id)) base.push({ id: tf.id, name: tf.name, diamondCount: tf.diamondCount, imageUrl: tf.imageUrl });
    }
    for (const [id, image] of runtimeImages.entries()) {
      const found = base.find((g) => g.id === id);
      if (found) found.imageUrl = image;
    }
    return base.sort((a, b) => a.diamondCount - b.diamondCount);
  }, [tikfinityGifts, runtimeImages]);
}

function basename(filePath: string): string {
  return filePath.replace(/\\/g, "/").split("/").pop() ?? filePath;
}
function isRemoteUrl(p: string): boolean {
  return p.startsWith("https://") || p.startsWith("http://");
}

// ── 선물 선택 드롭다운 (이미지 포함) ──────────────────────────────────────────────

function GiftSelect({ gifts, value, onChange }: {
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

// ── 볼륨 슬라이더 ──────────────────────────────────────────────────────────────────

function VolumeSlider({ value, onCommit, disabled }: { value: number; onCommit: (v: number) => void; disabled?: boolean }): React.ReactElement {
  const [v, setV] = useState(value);
  useEffect(() => { setV(value); }, [value]);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, opacity: disabled ? 0.4 : 1 }}>
      <input type="range" min={0} max={1} step={0.01} value={v} disabled={disabled}
        onChange={(e) => setV(parseFloat(e.target.value))}
        onMouseUp={() => onCommit(v)} onTouchEnd={() => onCommit(v)}
        style={{ flex: 1, accentColor: "var(--primary)", cursor: disabled ? "default" : "pointer" }} />
      <span style={{ fontSize: 11, color: "var(--text-muted)", width: 30, textAlign: "right" }}>{Math.round(v * 100)}%</span>
    </div>
  );
}

// ── 배속 슬라이더 (0.5x~2.0x) ──────────────────────────────────────────────────────

function RateSlider({ value, onCommit, disabled }: { value: number; onCommit: (v: number) => void; disabled?: boolean }): React.ReactElement {
  const [v, setV] = useState(value);
  useEffect(() => { setV(value); }, [value]);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, opacity: disabled ? 0.4 : 1 }} title={t("재생 배속")}>
      <span style={{ fontSize: 10, color: "var(--text-dim)", flexShrink: 0 }}>{t("배속")}</span>
      <input type="range" min={0.5} max={2} step={0.05} value={v} disabled={disabled}
        onChange={(e) => setV(parseFloat(e.target.value))}
        onMouseUp={() => onCommit(v)} onTouchEnd={() => onCommit(v)}
        style={{ flex: 1, accentColor: "#A78BFA", cursor: disabled ? "default" : "pointer" }} />
      <span style={{ fontSize: 11, color: "var(--text-muted)", width: 30, textAlign: "right" }}>{v.toFixed(2)}x</span>
    </div>
  );
}

// ── 테이블 ────────────────────────────────────────────────────────────────────────

const ROW_GRID = "76px 48px minmax(170px, 1.1fr) minmax(190px, 1.4fr) 150px";

interface Draft { tempId: string; giftId: number | null; sound: PickedSound | null; volume: number; }

export function SoundLibrary(): React.ReactElement {
  useLang();   // 언어를 구독해야 바꿨을 때 다시 그려진다
  const { files, rules, activeSounds, loading, setFiles, addFile, removeFile, updateFileVolume, updateFileRate,
    setRules, addRule, removeRule, toggleRule, setLoading } = useSoundStore();
  const allGifts = useAllGifts();
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [picker, setPicker] = useState<{ kind: "rule" | "draft"; id: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  // 재생 방식 설정 (선물 브라우저에서 이동)
  const [simultaneous, setSimultaneous] = useState(false);
  const [maxQueue, setMaxQueue] = useState(1000);
  const [emoteDedupeMs, setEmoteDedupeMs] = useState(0);
  // 선물 → 웹훅 (gtaGiftWebhooks 설정 — GTA5 브릿지 페이지와 공유)
  const [webhookRules, setWebhookRules] = useState<GiftWebhookRule[]>([]);
  const [whTest, setWhTest] = useState<Record<number, { ok: boolean; error?: string } | "testing">>({});
  const [gtaEnabled, setGtaEnabled] = useState(true);

  const loadData = useCallback(async () => {
    const sound = getSound();
    if (!sound) return;
    setLoading(true);
    try {
      const [f, r] = await Promise.all([sound.listFiles(), sound.listRules()]);
      setFiles(f);
      setRules(r);
    } catch (err) {
      console.error("[sound-library] load error:", err);
    } finally {
      setLoading(false);
    }
  }, [setFiles, setRules, setLoading]);

  useEffect(() => {
    void loadData();
    void (async () => {
      const s = getSettings();
      if (!s) return;
      const [se, sim, mq, em, wh, ge] = await Promise.all([s.get("soundEnabled"), s.get("soundSimultaneous"), s.get("soundMaxQueue"), s.get("soundEmoteDedupeMs"), s.get("gtaGiftWebhooks"), s.get("gtaEnabled")]);
      setSoundEnabled(se !== false);
      if (sim !== undefined && sim !== null) setSimultaneous(sim === true);
      if (typeof mq === "number") setMaxQueue(mq);
      if (typeof em === "number") setEmoteDedupeMs(em);
      setWebhookRules(parseWebhookRules(wh));
      setGtaEnabled(ge !== false);
    })();
  }, [loadData]);

  // ── 선물 → 웹훅 ──
  function saveWebhookRules(next: GiftWebhookRule[]): void {
    setWebhookRules(next);
    void getSettings()?.set("gtaGiftWebhooks", JSON.stringify(next));
  }
  function patchWebhookRule(idx: number, patch: Partial<GiftWebhookRule>, commit: boolean): void {
    const next = webhookRules.map((r, i) => i === idx ? { ...r, ...patch } : r);
    if (commit) saveWebhookRules(next); else setWebhookRules(next);
  }
  async function testWebhookRule(idx: number): Promise<void> {
    const r = webhookRules[idx];
    setWhTest((p) => ({ ...p, [idx]: "testing" }));
    const res = await getGta()?.testWebhook({ url: r.url, label: r.label, giftId: r.giftId, giftName: r.giftName });
    setWhTest((p) => ({ ...p, [idx]: res ?? { ok: false, error: "API 미연결" } }));
  }

  const giftById = useCallback((id: number | null | undefined) => id != null ? allGifts.find((g) => g.id === id) ?? null : null, [allGifts]);
  const fileOf = useCallback((rule: SoundRule) => files.find((f) => f.id === rule.soundId) ?? null, [files]);

  // ── 전역 토글 ──
  async function toggleSoundEnabled(next: boolean): Promise<void> {
    setSoundEnabled(next);
    await getSettings()?.set("soundEnabled", next);
  }

  // ── 재생 방식 설정 ──
  function saveSoundSetting(key: string, value: unknown): void {
    void getSettings()?.set(key, value);
  }
  function dispatchSoundConfig(sim: boolean, mq: number): void {
    window.dispatchEvent(new CustomEvent("tikke:sound:configChanged", { detail: { simultaneous: sim, maxQueue: mq } }));
  }

  // ── 드래프트 ──
  async function newId(): Promise<string> {
    return (await getSound()?.newId()) ?? crypto.randomUUID();
  }
  function addDraft(): void {
    setDrafts((d) => [{ tempId: crypto.randomUUID(), giftId: null, sound: null, volume: 0.8 }, ...d]);
  }
  function updateDraft(tempId: string, patch: Partial<Draft>): void {
    setDrafts((d) => d.map((x) => x.tempId === tempId ? { ...x, ...patch } : x));
  }
  function removeDraft(tempId: string): void {
    setDrafts((d) => d.filter((x) => x.tempId !== tempId));
  }

  async function saveDraft(d: Draft): Promise<void> {
    if (!d.sound) { setError("사운드를 선택하세요."); return; }
    const sound = getSound();
    if (!sound) return;
    const fileId = await newId();
    const file: SoundFile = { id: fileId, name: d.sound.name, filePath: d.sound.filePath, durationMs: d.sound.durationMs, volume: d.volume, createdAt: Date.now() };
    const fr = await sound.addFile(file);
    if (fr?.error) { setError(fr.error); return; }
    addFile(file);
    const ruleId = await newId();
    const rule: SoundRule = { id: ruleId, eventType: "gift", condition: d.giftId != null ? { giftId: d.giftId } : {}, soundId: fileId, enabled: true, createdAt: Date.now() };
    const rr = await sound.addRule(rule);
    if (rr?.error) { setError(rr.error); return; }
    addRule(rule);
    removeDraft(d.tempId);
    setError(null);
  }

  // ── 기존 행 편집 ──
  async function changeGift(rule: SoundRule, giftId: number | null): Promise<void> {
    const sound = getSound();
    if (!sound) return;
    const updated: SoundRule = { ...rule, condition: giftId != null ? { ...rule.condition, giftId } : (() => { const c = { ...rule.condition }; delete c.giftId; return c; })() };
    await sound.addRule(updated);
    setRules(rules.map((r) => r.id === rule.id ? updated : r));
  }

  async function changeSound(rule: SoundRule, picked: PickedSound): Promise<void> {
    const sound = getSound();
    if (!sound) return;
    const old = fileOf(rule);
    const fileId = await newId();
    const file: SoundFile = { id: fileId, name: picked.name, filePath: picked.filePath, durationMs: picked.durationMs, volume: old?.volume ?? 0.8, createdAt: Date.now() };
    const fr = await sound.addFile(file);
    if (fr?.error) { setError(fr.error); return; }
    addFile(file);
    const updated: SoundRule = { ...rule, soundId: fileId };
    await sound.addRule(updated);
    setRules(rules.map((r) => r.id === rule.id ? updated : r));
    // 고아 파일 정리 (다른 규칙이 안 쓰면 삭제)
    if (old && !rules.some((r) => r.id !== rule.id && r.soundId === old.id)) {
      await sound.deleteFile(old.id);
      removeFile(old.id);
    }
    setError(null);
  }

  async function handleVolume(rule: SoundRule, volume: number): Promise<void> {
    const file = fileOf(rule);
    if (!file) return;
    await getSound()?.updateVolume(file.id, volume);
    updateFileVolume(file.id, volume);
  }

  async function handleRate(rule: SoundRule, rate: number): Promise<void> {
    const file = fileOf(rule);
    if (!file) return;
    await getSound()?.updateRate(file.id, rate);
    updateFileRate(file.id, rate);
  }

  async function handleToggle(rule: SoundRule, enabled: boolean): Promise<void> {
    await getSound()?.toggleRule(rule.id, enabled);
    toggleRule(rule.id, enabled);
  }

  async function handlePlay(rule: SoundRule): Promise<void> {
    const file = fileOf(rule);
    if (file) await getSound()?.playFile(file.id);
  }

  async function handleDelete(rule: SoundRule): Promise<void> {
    const sound = getSound();
    if (!sound) return;
    await sound.deleteRule(rule.id);
    removeRule(rule.id);
    const file = fileOf(rule);
    if (file && !rules.some((r) => r.id !== rule.id && r.soundId === file.id)) {
      await sound.deleteFile(file.id);
      removeFile(file.id);
    }
  }

  async function handleStopAll(): Promise<void> {
    await getSound()?.stopAll();
  }

  // ── 틱피니티 .tfc 가져오기 ──
  async function handleImportTikfinity(): Promise<void> {
    const tf = (window as unknown as { tikke?: { tikfinity?: { import: () => Promise<{ canceled?: boolean; error?: string; diag?: unknown; sounds?: Array<{ giftId: number | null; soundUrl: string; soundName: string; volume: number; enabled: boolean }> }> } } }).tikke?.tikfinity;
    const sound = getSound();
    if (!tf || !sound) { setError("틱피니티 가져오기 사용 불가 — 앱 재시작 필요"); return; }
    setImporting(true);
    setError(null);
    try {
      const res = await tf.import();
      console.log("[tikfinity-import] result:", res);
      if (res.canceled) return;
      if (res.error) { setError(`틱피니티 가져오기 실패: ${res.error}`); return; }
      const list = res.sounds ?? [];
      let ok = 0;
      for (const s of list) {
        const fileId = await newId();
        const file: SoundFile = { id: fileId, name: s.soundName, filePath: s.soundUrl, durationMs: null, volume: s.volume, createdAt: Date.now() };
        if ((await sound.addFile(file))?.error) continue;
        addFile(file);
        const ruleId = await newId();
        const rule: SoundRule = { id: ruleId, eventType: "gift", condition: s.giftId != null ? { giftId: s.giftId } : {}, soundId: fileId, enabled: s.enabled, createdAt: Date.now() };
        if ((await sound.addRule(rule))?.error) continue;
        addRule(rule);
        ok++;
      }
      setError(`✅ 틱피니티에서 ${ok}/${list.length}개 사운드 가져옴.`);
    } catch (e) {
      setError(`틱피니티 가져오기 오류: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setImporting(false);
    }
  }

  // ── 사운드 피커 적용 ──
  function applyPicked(picked: PickedSound): void {
    if (!picker) return;
    if (picker.kind === "draft") {
      updateDraft(picker.id, { sound: picked });
    } else {
      const rule = rules.find((r) => r.id === picker.id);
      if (rule) void changeSound(rule, picked);
    }
  }

  // ── 필터 ──
  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rules;
    return rules.filter((r) => {
      const g = giftById(r.condition.giftId);
      const f = files.find((x) => x.id === r.soundId);
      return (g?.name.toLowerCase().includes(q)) || (f?.name.toLowerCase().includes(q)) || (r.condition.giftName?.toLowerCase().includes(q));
    });
  }, [rules, files, search, giftById]);

  const headerCell = (label: string): React.ReactElement => (
    <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 0.3 }}>{label}</div>
  );

  const iconBtn = (onClick: () => void, title: string, content: string, color: string): React.ReactElement => (
    <button onClick={onClick} title={title} style={{ width: 28, height: 26, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "transparent", border: "1px solid var(--border)", borderRadius: 5, color, cursor: "pointer", fontSize: 12 }}>{content}</button>
  );

  return (
    <div style={{ padding: 24, flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: 14 }}>
      {/* 헤더 */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <button onClick={addDraft} style={{ padding: "8px 16px", background: "var(--primary)", border: "none", borderRadius: 6, color: "#000", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>{t("+ 새 사운드 알림")}</button>
          <button onClick={() => setShowGuide(true)} disabled={importing} title={t("틱피니티 .tfc 설정 파일에서 사운드 가져오기")}
            style={{ padding: "8px 14px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", cursor: importing ? "wait" : "pointer", fontSize: 12, fontWeight: 600 }}>
            {importing ? t("가져오는 중...") : t("📥 틱피니티 가져오기")}
          </button>
          <label style={{ display: "flex", alignItems: "center", gap: 7, cursor: "pointer", fontSize: 13, color: "var(--text)" }}>
            <input type="checkbox" checked={soundEnabled} onChange={(e) => void toggleSoundEnabled(e.target.checked)} style={{ width: 16, height: 16, accentColor: "var(--primary)", cursor: "pointer" }} />
            {t("사운드 활성화")}
          </label>
          {activeSounds.length > 0 && (
            <button onClick={() => void handleStopAll()} style={{ padding: "6px 12px", background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.25)", borderRadius: 6, color: "var(--secondary)", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>■ 전체 중지 ({activeSounds.length})</button>
          )}
        </div>
        <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("🔎 검색...")}
          style={{ padding: "8px 12px", minWidth: 200, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--text)", fontSize: 13, outline: "none" }} />
      </div>

      {error && (
        <div style={{ padding: "8px 12px", background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.25)", borderRadius: 6, fontSize: 12, color: "var(--secondary)" }}>{error}</div>
      )}

      {/* 재생 방식 설정 (선물 브라우저에서 이동) */}
      <div style={{ flexShrink: 0, padding: "10px 14px", border: "1px solid var(--border)", borderRadius: 10, background: "var(--surface-2)", display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{t("동시 재생")}</span>
            <button onClick={() => { const v = !simultaneous; setSimultaneous(v); saveSoundSetting("soundSimultaneous", v); dispatchSoundConfig(v, maxQueue); }}
              style={{ width: 36, height: 20, borderRadius: 10, background: simultaneous ? "var(--primary)" : "var(--border)", border: "none", cursor: "pointer", position: "relative", transition: "background 0.2s" }}>
              <div style={{ position: "absolute", top: 2, left: simultaneous ? 18 : 2, width: 16, height: 16, borderRadius: "50%", background: simultaneous ? "#000" : "var(--text-muted)", transition: "left 0.2s" }} />
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{simultaneous ? t("최대 동시 재생") : t("최대 대기열")}</span>
            <input type="number" min={1} max={1000} value={maxQueue}
              onChange={(e) => { const v = Math.max(1, Math.min(1000, parseInt(e.target.value) || 10)); setMaxQueue(v); saveSoundSetting("soundMaxQueue", v); dispatchSoundConfig(simultaneous, v); }}
              style={{ width: 52, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 4, padding: "2px 5px", color: "var(--text)", fontSize: 11, textAlign: "center" }} />
            <span style={{ fontSize: 10, color: "var(--text-muted)" }}>{t("개")}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{t("이모티콘 중복방지")}</span>
            <input type="number" min={0} max={5000} step={50} value={emoteDedupeMs}
              onChange={(e) => { const v = Math.max(0, parseInt(e.target.value) || 0); setEmoteDedupeMs(v); saveSoundSetting("soundEmoteDedupeMs", v); }}
              style={{ width: 60, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 4, padding: "2px 5px", color: "var(--text)", fontSize: 11, textAlign: "center" }} />
            <span style={{ fontSize: 10, color: "var(--text-muted)" }}>ms</span>
          </div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 16, fontSize: 10, color: "var(--text-dim)", lineHeight: 1.5 }}>
          <span><b style={{ color: "var(--text-muted)" }}>{t("동시 재생 ON")}</b> {t("— 여러 선물 소리가 겹쳐서 동시에 재생. 최대 동시 재생 수 초과 시 드랍.")}</span>
          <span><b style={{ color: "var(--text-muted)" }}>{t("동시 재생 OFF")}</b> {t("— 소리가 끝난 뒤 다음 소리 순서대로 재생. 최대 대기열 초과 시 드랍.")}</span>
          <span><b style={{ color: "var(--text-muted)" }}>{t("이모티콘 중복방지 0")}</b> {t("— 중복 방지 없음. 이모티콘마다 소리 재생.")}&nbsp;<b style={{ color: "var(--text-muted)" }}>100</b> {t("— 100ms 이내 연속 이모티콘은 첫 번째만 재생.")}</span>
        </div>
      </div>

      {/* 테이블 */}
      <div style={{ border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden", flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        {/* 헤더 행 (고정) */}
        <div style={{ flexShrink: 0, display: "grid", gridTemplateColumns: ROW_GRID, gap: 10, alignItems: "center", padding: "10px 14px", background: "var(--surface-2)", borderBottom: "1px solid var(--border)" }}>
          {headerCell("")}
          {headerCell("ON")}
          {headerCell(t("선물 (트리거)"))}
          {headerCell(t("사운드"))}
          {headerCell(t("볼륨"))}
        </div>

        {/* 스크롤 바디 */}
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        {loading && <div style={{ padding: 24, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>{t("로딩 중...")}</div>}

        {/* 드래프트 행 */}
        {drafts.map((d) => (
          <div key={d.tempId} style={{ display: "grid", gridTemplateColumns: ROW_GRID, gap: 10, alignItems: "center", padding: "10px 14px", background: "rgba(0,242,234,0.05)", borderBottom: "1px solid var(--border)" }}>
            <div style={{ display: "flex", gap: 4 }}>
              {iconBtn(() => void saveDraft(d), "저장", "✓", "#34D399")}
              {iconBtn(() => removeDraft(d.tempId), "취소", "✕", "var(--text-muted)")}
            </div>
            <div style={{ fontSize: 11, color: "var(--primary)", fontWeight: 700 }}>NEW</div>
            <GiftSelect gifts={allGifts} value={d.giftId} onChange={(id) => updateDraft(d.tempId, { giftId: id })} />
            <div>
              {d.sound ? (
                <button onClick={() => setPicker({ kind: "draft", id: d.tempId })} style={{ width: "100%", boxSizing: "border-box", textAlign: "left", padding: "6px 10px", background: "rgba(0,242,234,0.08)", border: "1px solid rgba(0,242,234,0.3)", borderRadius: 6, color: "var(--text)", cursor: "pointer", fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{isRemoteUrl(d.sound.filePath) ? "🌐 " : "📁 "}{d.sound.name}</button>
              ) : (
                <button onClick={() => setPicker({ kind: "draft", id: d.tempId })} style={{ width: "100%", padding: "6px 10px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}>{t("사운드 선택...")}</button>
              )}
            </div>
            <VolumeSlider value={d.volume} onCommit={(v) => updateDraft(d.tempId, { volume: v })} />
          </div>
        ))}

        {/* 규칙 행 */}
        {!loading && filteredRules.map((rule) => {
          const file = fileOf(rule);
          const isGift = rule.eventType === "gift" || rule.eventType === "*";
          return (
            <div key={rule.id} style={{ display: "grid", gridTemplateColumns: ROW_GRID, gap: 10, alignItems: "center", padding: "10px 14px", borderBottom: "1px solid var(--border)", opacity: rule.enabled ? 1 : 0.55 }}>
              <div style={{ display: "flex", gap: 4 }}>
                {iconBtn(() => void handlePlay(rule), "테스트 재생", "▷", "var(--primary)")}
                {iconBtn(() => void handleDelete(rule), "삭제", "🗑", "var(--secondary)")}
              </div>
              <input type="checkbox" checked={rule.enabled} onChange={(e) => void handleToggle(rule, e.target.checked)} style={{ width: 16, height: 16, accentColor: "var(--primary)", cursor: "pointer" }} />
              {isGift ? (
                <GiftSelect gifts={allGifts} value={rule.condition.giftId ?? null} onChange={(id) => void changeGift(rule, id)} />
              ) : (
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-muted)" }}>
                  <span style={{ padding: "1px 7px", borderRadius: 99, background: "rgba(0,242,234,0.12)", color: "var(--primary)", fontSize: 10, fontWeight: 700 }}>{rule.eventType.toUpperCase()}</span>
                  {rule.condition.contains ? `"${rule.condition.contains}"` : rule.condition.minDiamonds ? `≥${rule.condition.minDiamonds}💎` : "전체"}
                </div>
              )}
              <button onClick={() => setPicker({ kind: "rule", id: rule.id })} title={t("사운드 변경")} style={{ width: "100%", boxSizing: "border-box", textAlign: "left", padding: "6px 10px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, color: file ? "var(--text)" : "var(--text-muted)", cursor: "pointer", fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {file ? `${isRemoteUrl(file.filePath) ? "🌐 " : "📁 "}${file.name}` : "(사운드 없음 — 선택)"}
              </button>
              <VolumeSlider value={file?.volume ?? 0.8} onCommit={(v) => void handleVolume(rule, v)} disabled={!file} />
              <RateSlider value={file?.playbackRate ?? 1} onCommit={(v) => void handleRate(rule, v)} disabled={!file} />
            </div>
          );
        })}

        {!loading && drafts.length === 0 && filteredRules.length === 0 && (
          <div style={{ padding: "40px 0", textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
            {t("아직 사운드 알림이 없습니다.")}<br />
            <span style={{ fontSize: 12 }}>{t('"+ 새 사운드 알림"으로 선물 → 사운드 매핑을 추가하세요.')}</span>
          </div>
        )}
        </div>
      </div>

      {/* 선물 → 웹훅 (게임 효과) */}
      <div style={{ flexShrink: 0, border: "1px solid var(--border)", borderRadius: 10, background: "var(--surface-2)", padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: "#FF6B35" }}>{t("🌐 선물 → 웹훅 (게임 효과)")}</span>
          <span style={{ fontSize: 11, color: "var(--text-dim)" }}>{t("특정 선물 수신 시 웹훅으로 전송해 게임 내 효과 발동. GTA5 브릿지 페이지와 공유. URL에")} {"{nickname} {username} {giftName} {repeatCount} {diamonds}"} {t("치환 지원 — 예:")} http://127.0.0.1:6721/spawn_attackers:{"{repeatCount}"}</span>
          {!gtaEnabled && (
            <span style={{ fontSize: 11, color: "#FBBF24" }}>{t("⚠ GTA5 브릿지 탭에서 토글을 켜야 발동합니다.")}</span>
          )}
          <button onClick={() => saveWebhookRules([...webhookRules, { giftId: 0, giftName: "", label: "", url: "" }])}
            style={{ marginLeft: "auto", padding: "6px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(255,107,53,0.1)", border: "1px solid rgba(255,107,53,0.3)", color: "#FF6B35" }}>
            {t("+ 웹훅 추가")}
          </button>
        </div>

        {webhookRules.map((r, idx) => {
          const test = whTest[idx];   // t 는 번역 함수라 이름을 피한다
          return (
            <div key={`wh-${idx}`} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div style={{ width: 200, flexShrink: 0 }}>
                <GiftSelect gifts={allGifts} value={r.giftId || null} onChange={(id) => {
                  const g = id != null ? allGifts.find((x) => x.id === id) : null;
                  patchWebhookRule(idx, { giftId: id ?? 0, giftName: g?.name ?? "" }, true);
                }} />
              </div>
              <input value={r.label} placeholder={t("효과 이름 (payload effect)")}
                onChange={(e) => patchWebhookRule(idx, { label: e.target.value }, false)}
                onBlur={(e) => patchWebhookRule(idx, { label: e.target.value }, true)}
                style={{ width: 160, flexShrink: 0, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 5, padding: "6px 10px", color: "var(--text)", fontSize: 12, outline: "none", boxSizing: "border-box" }} />
              <input value={r.url} placeholder="http://localhost:8088/effect"
                onChange={(e) => patchWebhookRule(idx, { url: e.target.value }, false)}
                onBlur={(e) => patchWebhookRule(idx, { url: e.target.value }, true)}
                style={{ flex: 1, minWidth: 160, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 5, padding: "6px 10px", color: "var(--text)", fontSize: 12, outline: "none", boxSizing: "border-box" }} />
              <button onClick={() => void testWebhookRule(idx)} disabled={!r.url || test === "testing"}
                style={{ padding: "5px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: r.url ? "pointer" : "not-allowed", background: "rgba(255,107,53,0.08)", border: "1px solid rgba(255,107,53,0.25)", color: "#FF6B35", flexShrink: 0 }}>
                {test === "testing" ? "..." : `▷ ${t("테스트")}`}
              </button>
              <button onClick={() => { saveWebhookRules(webhookRules.filter((_, i) => i !== idx)); setWhTest((p) => { const n = { ...p }; delete n[idx]; return n; }); }}
                style={{ width: 28, height: 26, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "transparent", border: "1px solid var(--border)", borderRadius: 5, color: "var(--secondary)", cursor: "pointer", fontSize: 12, flexShrink: 0 }}>🗑</button>
              {test && test !== "testing" && (
                <span style={{ fontSize: 11, color: test.ok ? "#34D399" : "var(--secondary)", flexBasis: "100%" }}>
                  {test.ok ? `✓ ${t("전송 성공")}` : `✕ ${test.error ?? t("실패")}`}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {/* 재생 중 */}
      {activeSounds.length > 0 && (
        <div style={{ padding: "8px 14px", background: "rgba(0,242,234,0.05)", border: "1px solid rgba(0,242,234,0.15)", borderRadius: 8, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, color: "var(--primary)", fontWeight: 700 }}>{t("재생 중")}</span>
          {activeSounds.map((s) => (
            <span key={s.id} style={{ fontSize: 11, background: "rgba(0,242,234,0.1)", padding: "2px 8px", borderRadius: 99 }}>{s.name}</span>
          ))}
        </div>
      )}

      {showGuide && (
        <div onClick={() => setShowGuide(false)} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "min(560px, 100%)", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, boxShadow: "0 20px 60px rgba(0,0,0,0.5)", padding: 24 }}>
            <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 4 }}>{t("📥 틱피니티에서 사운드 가져오기")}</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 16 }}>{t("먼저 틱피니티에서 사운드 설정을 파일로 내보내야 합니다.")}</div>
            <ol style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "var(--text)", lineHeight: 1.9 }}>
              <li>{t("아래")} <b>{t("틱피니티 설정 페이지 열기")}</b> {t("클릭 (로그인된 브라우저에서 열림).")}</li>
              <li><b>Import / Export Settings</b> → <b>Export Settings to file</b>.</li>
              <li><b>Sound Alerts</b> {t("체크 →")} <b>Download File</b>.</li>
              <li>{t("다운로드된")} <b>.tfc</b> {t("파일을 아래")} <b>{t(".tfc 파일 선택")}</b>{t("으로 고르기.")}</li>
            </ol>
            <div style={{ marginTop: 12, display: "flex", justifyContent: "center" }}>
              <img src="tlq.png" alt={t("틱피니티 설정 → Import / Export Settings 위치")} style={{ maxWidth: 200, width: "100%", borderRadius: 8, border: "1px solid var(--border)" }} />
            </div>
            <div style={{ marginTop: 16, padding: "10px 12px", background: "var(--surface-2)", borderRadius: 8, fontSize: 11, color: "var(--text-muted)" }}>
              {t("ℹ️ 파일 선택하면 즉시 사운드를 가져옵니다. 틱피니티 로그인·창 없이 오프라인으로 복호화됩니다.")}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 18, justifyContent: "space-between", flexWrap: "wrap" }}>
              <button onClick={() => (window as unknown as { tikke?: { openExternal?: (u: string) => void } }).tikke?.openExternal?.("https://tikfinity.zerody.one/tiktok/setup")}
                style={{ padding: "9px 14px", background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.4)", borderRadius: 7, color: "var(--primary)", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                {t("↗ 틱피니티 설정 페이지 열기")}
              </button>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => setShowGuide(false)} style={{ padding: "9px 14px", background: "transparent", border: "1px solid var(--border)", borderRadius: 7, color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}>{t("취소")}</button>
                <button onClick={() => { setShowGuide(false); void handleImportTikfinity(); }} style={{ padding: "9px 16px", background: "var(--primary)", border: "none", borderRadius: 7, color: "#000", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>{t(".tfc 파일 선택 →")}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      <SoundPicker open={picker !== null} onClose={() => setPicker(null)} onSelect={applyPicked} />
    </div>
  );
}
