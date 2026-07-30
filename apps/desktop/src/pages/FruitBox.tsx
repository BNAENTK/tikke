// 사과게임 라이브 호스트 패널 — 시작/정지/새 판, 제한시간·선물별 시간 규칙·참가자격 설정, 드래그 플레이 보드, 리더보드, 오버레이 URL
import React, { useState, useEffect, useCallback, useRef } from "react";
import { useLiveStore } from "../stores/liveStore";
import { GiftPickerModal } from "../components/GiftPickerModal";
import { TIKTOK_GIFTS } from "../data/tiktokGifts";
import { useGiftImageStore } from "../stores/giftImageStore";

interface ScoreEntry { nickname: string; count: number }
interface GiftHelp { nickname: string; sec: number; giftName: string }
interface GiftRule { giftId: number; giftName: string; giftImageUrl?: string; sec: number }
interface LastClear { by: string; cells: number[]; gained: number; at: number }
interface FruitBoxState {
  running: boolean; cols: number; rows: number; grid: string[];
  endsAt: number; serverNow: number; round: number;
  cleared: number; remaining: number;
  lastClear: LastClear | null;
  leaderboard: ScoreEntry[]; giftHelps: GiftHelp[]; bgOpacity: number; scale: number;
}
interface FruitBoxIpc {
  getState: () => Promise<FruitBoxState>;
  start: () => Promise<{ ok: boolean }>;
  stop: () => Promise<{ ok: boolean }>;
  reshuffle: () => Promise<{ ok: boolean }>;
  hostPick: (text: string) => Promise<{ ok: boolean }>;
  setBgOpacity: (v: number) => Promise<{ ok: boolean }>;
  setScale: (v: number) => Promise<{ ok: boolean }>;
  openPip: () => Promise<{ ok: boolean }>;
}
type Win = {
  tikke?: {
    fruitBox?: FruitBoxIpc;
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
    clipboard?: { write: (t: string) => Promise<void> };
    settings?: { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
  };
};

type MinRole = "all" | "follower" | "team";
const MIN_ROLE_OPTIONS: Array<{ value: MinRole; label: string }> = [
  { value: "all", label: "👥 전체 참가" },
  { value: "follower", label: "❤️ 팔로워 이상" },
  { value: "team", label: "⭐ 팀 멤버만" },
];

const OVERLAY_NAME = "사과게임";
const RECOMMENDED_SIZE = "780 × 620";
const COL_LETTERS = "ABCDEFGHIJKLMNOPQ";

// 입력 중 허용 문자 — 빈 값, 마이너스 하나, 숫자
const SEC_TYPING = /^-?\d*$/;

// 완성된 값만 숫자로. "" 나 "-" 처럼 입력 중인 상태와 0은 규칙으로 인정하지 않는다.
function parseSec(text: string): number | null {
  if (!/^-?\d+$/.test(text)) return null;
  const n = Math.round(Number(text));
  if (!Number.isFinite(n) || n === 0) return null;
  return Math.max(-300, Math.min(300, n));
}

// 선물 이미지 — 라이브에서 수집한 런타임 이미지가 있으면 그걸, 없으면 카탈로그 기본값
function giftImageById(giftId: number): string | undefined {
  const runtime = useGiftImageStore.getState().images.get(giftId);
  if (runtime) return runtime;
  return TIKTOK_GIFTS.find((g) => g.id === giftId)?.image;
}

const inp: React.CSSProperties = {
  background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6,
  padding: "5px 8px", color: "var(--text)", fontSize: 12,
};

export function FruitBox(): React.ReactElement {
  const ipc = (window as unknown as Win).tikke?.fruitBox ?? null;
  const [state, setState] = useState<FruitBoxState | null>(null);
  const [overlayUrl, setOverlayUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [bgOpacity, setBgOpacity] = useState(0.9);
  const [scale, setScale] = useState(100);
  const [minRole, setMinRole] = useState<MinRole>("all");
  const [duration, setDuration] = useState(120);
  const [giftRules, setGiftRules] = useState<GiftRule[]>([]);
  const [newGift, setNewGift] = useState<{ giftId: number; giftName: string; giftImageUrl?: string } | null>(null);
  const [giftPickerOpen, setGiftPickerOpen] = useState(false);
  // 초는 문자열로 들고 있는다. type="number"는 "-"만 친 순간 빈 문자열을 돌려줘
  // 음수를 입력하는 도중에 값이 0으로 튄다.
  const [newSecText, setNewSecText] = useState("10");
  // 목록 행을 편집하는 동안의 원본 입력 (giftId → 입력 중 문자열)
  const [secText, setSecText] = useState<Record<number, string>>({});
  const [pick, setPick] = useState("");
  const [pickResult, setPickResult] = useState<string | null>(null);

  useEffect(() => {
    const tikke = (window as unknown as Win).tikke;
    tikke?.cloudOverlay?.getUrls().then((u) => setOverlayUrl(u[OVERLAY_NAME] ?? "")).catch(() => {});
    ipc?.getState().then((s) => {
      if (typeof s.bgOpacity === "number") setBgOpacity(s.bgOpacity);
      if (typeof s.scale === "number") setScale(s.scale);
    }).catch(() => {});
    tikke?.settings?.get("fruitBoxMinRole").then((v) => {
      if (v === "follower" || v === "team" || v === "all") setMinRole(v);
    }).catch(() => {});
    tikke?.settings?.get("fruitBoxDurationSec").then((v) => { if (typeof v === "number") setDuration(v); }).catch(() => {});
    tikke?.settings?.get("fruitBoxGiftRules").then((v) => {
      try {
        const parsed = JSON.parse(String(v ?? "[]")) as GiftRule[];
        if (!Array.isArray(parsed)) return;
        // 이미지 없이 저장된 구버전 규칙은 카탈로그에서 채워 넣는다 (오버레이가 선물 이미지를 띄우려면 필요)
        const filled = parsed.map((r) => r.giftImageUrl
          ? r
          : { ...r, giftImageUrl: giftImageById(r.giftId) });
        setGiftRules(filled);
        if (filled.some((r, i) => r.giftImageUrl !== parsed[i]?.giftImageUrl)) {
          void tikke?.settings?.set("fruitBoxGiftRules", JSON.stringify(filled));
        }
      } catch { /* 손상된 값은 빈 목록으로 */ }
    }).catch(() => {});
  }, [ipc]);

  // 상태 폴링 (1s) — 초성퀴즈 동일 패턴
  useEffect(() => {
    if (!ipc) return;
    const tick = (): void => { ipc.getState().then(setState).catch(() => {}); };
    tick();
    const h = setInterval(tick, 1000);
    return () => clearInterval(h);
  }, [ipc]);

  const saveSetting = useCallback((key: string, value: unknown) => {
    void (window as unknown as Win).tikke?.settings?.set(key, value);
  }, []);

  const saveRules = useCallback((rules: GiftRule[]) => {
    setGiftRules(rules);
    saveSetting("fruitBoxGiftRules", JSON.stringify(rules));
  }, [saveSetting]);

  const newSec = parseSec(newSecText);

  // 같은 선물을 다시 넣으면 기존 규칙을 덮어쓴다 (선물 1개당 1규칙)
  const addRule = useCallback(() => {
    if (!newGift?.giftId || newSec === null) return;
    const next = giftRules.filter((r) => r.giftId !== newGift.giftId);
    next.push({ giftId: newGift.giftId, giftName: newGift.giftName, giftImageUrl: newGift.giftImageUrl, sec: newSec });
    saveRules(next);
    setNewGift(null);
  }, [newGift, newSec, giftRules, saveRules]);

  const submitPick = useCallback(async () => {
    const t = pick.trim();
    if (!t || !ipc) return;
    const r = await ipc.hostPick(t);
    setPickResult(r.ok ? `✓ ${t} — 제거됨` : `✗ ${t} — 합이 10이 아님`);
    setPick("");
    setTimeout(() => setPickResult(null), 2500);
  }, [pick, ipc]);

  const copyUrl = useCallback(() => {
    if (!overlayUrl) return;
    void (window as unknown as Win).tikke?.clipboard?.write(overlayUrl)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  }, [overlayUrl]);

  const liveConnected = useLiveStore((s) => s.status === "connected");
  const running = state?.running ?? false;
  const cols = state?.cols ?? 17;
  const leftSec = state ? Math.max(0, Math.ceil((state.endsAt - state.serverNow) / 1000)) : 0;

  // ── 호스트 마우스 드래그 플레이 ──
  // 드래그 중 합계는 폴링으로 받은 grid로 화면에서만 계산하고, 실제 판정은 놓는 순간
  // hostPick으로 서비스가 다시 한다 (1초 폴링이라 화면 보드가 살짝 오래됐을 수 있음).
  const [drag, setDrag] = useState<{ r1: number; c1: number; r2: number; c2: number } | null>(null);
  const dragRef = useRef<typeof drag>(null);
  useEffect(() => { dragRef.current = drag; }, [drag]);

  const rect = drag && {
    r1: Math.min(drag.r1, drag.r2), r2: Math.max(drag.r1, drag.r2),
    c1: Math.min(drag.c1, drag.c2), c2: Math.max(drag.c1, drag.c2),
  };

  const dragSum = (() => {
    if (!rect || !state?.grid) return 0;
    let s = 0;
    for (let r = rect.r1; r <= rect.r2; r++) {
      const line = state.grid[r] ?? "";
      for (let c = rect.c1; c <= rect.c2; c++) s += Number(line[c] ?? "0");
    }
    return s;
  })();

  const inRect = useCallback((r: number, c: number): boolean =>
    !!rect && r >= rect.r1 && r <= rect.r2 && c >= rect.c1 && c <= rect.c2,
  [rect]);

  // 마우스를 보드 밖에서 떼도 드래그가 끝나야 하므로 window에서 받는다
  useEffect(() => {
    const onUp = (): void => {
      const d = dragRef.current;
      setDrag(null);
      if (!d || !ipc) return;
      const r1 = Math.min(d.r1, d.r2), r2 = Math.max(d.r1, d.r2);
      const c1 = Math.min(d.c1, d.c2), c2 = Math.max(d.c1, d.c2);
      const text = `${COL_LETTERS[c1]}${r1 + 1} ${COL_LETTERS[c2]}${r2 + 1}`;
      void ipc.hostPick(text).then((r) => {
        setPickResult(r.ok ? `✓ ${text} — 제거됨` : `✗ ${text} — 합이 10이 아님`);
        setTimeout(() => setPickResult(null), 2000);
        // 폴링(1s)을 기다리면 제거된 사과가 남아 보인다 — 바로 한 번 더 읽는다
        if (r.ok) void ipc.getState().then(setState).catch(() => {});
      });
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, [ipc]);

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, overflow: "hidden" }}>
      {/* 헤더 */}
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 14, fontWeight: 800, color: "var(--text)" }}>🍎 사과게임</span>
        <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
          시청자는 채팅 좌표(예: A1 C3), 방송인은 아래 보드를 마우스로 드래그해서 참여 — 합이 10이면 제거, 지정한 선물로 시간 증감
        </span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
          <select value={minRole} onChange={(e) => { const v = e.target.value as MinRole; setMinRole(v); saveSetting("fruitBoxMinRole", v); }}
            title="참가 자격" style={inp}>
            {MIN_ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {!running
            ? <button onClick={() => { if (liveConnected) void ipc?.start(); }} disabled={!liveConnected}
                title={liveConnected ? undefined : "틱톡 라이브에 연결되어야 시작할 수 있습니다"}
                style={{ padding: "5px 14px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: liveConnected ? "pointer" : "not-allowed",
                  background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.35)", color: "var(--primary)", opacity: liveConnected ? 1 : 0.5 }}>
                시작
              </button>
            : <>
                <button onClick={() => void ipc?.reshuffle()}
                  style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer",
                    background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>
                  새 판
                </button>
                <button onClick={() => void ipc?.stop()}
                  style={{ padding: "5px 14px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer",
                    background: "rgba(255,0,80,0.12)", border: "1px solid rgba(255,0,80,0.35)", color: "#FF0050" }}>
                  정지
                </button>
              </>}
        </div>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        {/* 설정 */}
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
          <label style={{ fontSize: 12, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 6 }}>
            제한시간(초)
            <input type="number" min={30} max={600} value={duration} style={{ ...inp, width: 78 }}
              onChange={(e) => { const v = Number(e.target.value); setDuration(v); saveSetting("fruitBoxDurationSec", v); }} />
          </label>
          <label style={{ fontSize: 12, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 6 }}>
            배경 투명도
            <input type="range" min={0} max={1} step={0.02} value={bgOpacity}
              onChange={(e) => { const v = Number(e.target.value); setBgOpacity(v); void ipc?.setBgOpacity(v); }} />
            <span style={{ width: 34 }}>{Math.round(bgOpacity * 100)}%</span>
          </label>
          <label style={{ fontSize: 12, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 6 }}
            title="오버레이 보드 크기. 시청자가 사과 숫자를 읽기 어려우면 키우세요.">
            보드 크기
            <input type="range" min={50} max={250} step={5} value={scale}
              onChange={(e) => { const v = Number(e.target.value); setScale(v); void ipc?.setScale(v); }} />
            <span style={{ width: 34 }}>{scale}%</span>
          </label>
        </div>

        {/* 진행 상태 */}
        <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, fontWeight: 800, color: running ? "var(--primary)" : "var(--text-muted)" }}>
            {running ? `⏱ ${Math.floor(leftSec / 60)}:${String(leftSec % 60).padStart(2, "0")} 남음` : "정지됨"}
          </span>
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>제거 {state?.cleared ?? 0}개 · 남은 사과 {state?.remaining ?? 0}개</span>
        </div>

        {/* 선물 규칙 — 지정한 선물만 시간에 영향, 초는 음수 가능 */}
        <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text)" }}>🎁 선물 시간 규칙</div>
          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
            여기 등록한 선물만 시간에 영향을 줍니다. 초는 선물 1개 기준이라 묶음으로 보내면 개수만큼 배로 적용됩니다 (예: +10초 규칙에 장미 x10 → +100초). 초를 음수로 넣으면 시간이 깎입니다. 등록하지 않은 선물은 아무 일도 없습니다.
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" onClick={() => setGiftPickerOpen(true)}
              style={{ ...inp, width: 220, cursor: "pointer", textAlign: "left",
                display: "flex", justifyContent: "space-between", alignItems: "center",
                color: newGift ? "var(--text)" : "var(--text-muted)" }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {newGift?.giftName ?? "선물 선택"}
              </span>
              <span style={{ color: "var(--text-muted)", flexShrink: 0 }}>▾</span>
            </button>
            <input type="text" inputMode="numeric" placeholder="-30" value={newSecText} style={{ ...inp, width: 84 }}
              onChange={(e) => { if (SEC_TYPING.test(e.target.value)) setNewSecText(e.target.value); }}
              onKeyDown={(e) => { if (e.key === "Enter") addRule(); }} />
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>초 / 개당 (음수 = 깎기)</span>
            <button onClick={addRule} disabled={!newGift?.giftId || newSec === null}
              style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6,
                cursor: newGift?.giftId && newSec !== null ? "pointer" : "not-allowed",
                background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.3)",
                color: "var(--primary)", opacity: newGift?.giftId && newSec !== null ? 1 : 0.5 }}>
              추가
            </button>
          </div>
          {giftRules.length === 0
            ? <div style={{ fontSize: 12, color: "var(--text-muted)" }}>등록된 선물 없음 — 지금은 어떤 선물도 시간에 영향을 주지 않습니다.</div>
            : (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {giftRules.map((r) => (
                  <div key={r.giftId} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                    {r.giftImageUrl
                      ? <img src={r.giftImageUrl} alt="" style={{ width: 22, height: 22, objectFit: "contain", flexShrink: 0 }}
                          onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
                      : <span style={{ width: 22, textAlign: "center", flexShrink: 0 }}>🎁</span>}
                    <span style={{ minWidth: 138, color: "var(--text)" }}>{r.giftName || `#${r.giftId}`}</span>
                    <input type="text" inputMode="numeric" style={{ ...inp, width: 84 }}
                      value={secText[r.giftId] ?? String(r.sec)}
                      onChange={(e) => {
                        const t = e.target.value;
                        if (!SEC_TYPING.test(t)) return;
                        setSecText((m) => ({ ...m, [r.giftId]: t }));
                        // 완성된 값일 때만 저장 — "-"만 친 중간 상태에서 0으로 덮어쓰지 않는다
                        const n = parseSec(t);
                        if (n !== null) saveRules(giftRules.map((x) => x.giftId === r.giftId ? { ...x, sec: n } : x));
                      }}
                      onBlur={() => setSecText((m) => { const { [r.giftId]: _drop, ...rest } = m; return rest; })} />
                    <span style={{ fontWeight: 700, color: r.sec >= 0 ? "#34D399" : "#FF0050" }}>
                      {r.sec >= 0 ? `+${r.sec}초` : `${r.sec}초`}
                    </span>
                    <button onClick={() => saveRules(giftRules.filter((x) => x.giftId !== r.giftId))}
                      style={{ padding: "3px 8px", fontSize: 11, borderRadius: 5, cursor: "pointer",
                        background: "transparent", border: "1px solid var(--border)", color: "var(--text-muted)" }}>
                      삭제
                    </button>
                  </div>
                ))}
              </div>
            )}
        </div>

        {giftPickerOpen && (
          <GiftPickerModal
            onSelect={(giftId, giftName, giftImageUrl) => { setNewGift({ giftId, giftName, giftImageUrl }); setGiftPickerOpen(false); }}
            onClose={() => setGiftPickerOpen(false)}
          />
        )}

        {/* 보드 — 드래그해서 직접 플레이 */}
        {state?.grid?.length ? (
          <div>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span>{running ? "사과를 드래그해서 감싸면 합 10일 때 제거됩니다." : "시작하면 직접 드래그해서 플레이할 수 있습니다."}</span>
              {rect && <span style={{ fontWeight: 800, color: dragSum === 10 ? "#34D399" : dragSum > 10 ? "#FF0050" : "var(--primary)" }}>합 {dragSum}</span>}
              <button onClick={() => void ipc?.openPip()}
                title="보드를 별도 창으로 띄웁니다. 창을 키우면 사과도 같이 커집니다."
                style={{ marginLeft: "auto", padding: "4px 10px", fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: "pointer",
                  background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.35)", color: "var(--primary)" }}>
                🗗 큰 화면으로 플레이
              </button>
            </div>
            <div style={{ position: "relative", display: "inline-flex", flexDirection: "column", gap: 2, fontFamily: "monospace", userSelect: "none" }}>
              <div style={{ display: "grid", gridTemplateColumns: `18px repeat(${cols}, 24px)`, gap: 2 }}>
                <span style={{ height: 16 }} />
                {Array.from({ length: cols }, (_, i) => (
                  <span key={i} style={{ fontSize: 10, color: "var(--primary)", textAlign: "center", fontWeight: 700, height: 16, lineHeight: "16px" }}>{COL_LETTERS[i]}</span>
                ))}
              </div>
              {state.grid.map((line, r) => (
                <div key={r} style={{ display: "grid", gridTemplateColumns: `18px repeat(${cols}, 24px)`, gap: 2 }}>
                  <span style={{ fontSize: 10, color: "var(--primary)", textAlign: "center", fontWeight: 700 }}>{r + 1}</span>
                  {Array.from({ length: cols }, (_, c) => {
                    const v = Number(line[c] ?? "0");
                    const sel = inRect(r, c);
                    return (
                      <span key={c}
                        onMouseDown={(e) => { if (!running) return; e.preventDefault(); setDrag({ r1: r, c1: c, r2: r, c2: c }); }}
                        onMouseEnter={() => { if (dragRef.current) setDrag((d) => d && { ...d, r2: r, c2: c }); }}
                        className={v > 0 ? "mg-apple" : undefined}
                        style={{
                          height: 24, display: "flex", alignItems: "center", justifyContent: "center",
                          fontSize: 12, fontWeight: 700,
                          cursor: running ? "crosshair" : "default",
                          color: v > 0 ? "#fff" : "transparent",
                          filter: sel ? "brightness(1.3)" : "none",
                          ...(v > 0 ? {} : { borderRadius: 4, background: "var(--surface-2)" }),
                        }}>{v > 0 ? <span>{v}</span> : ""}</span>
                    );
                  })}
                </div>
              ))}
              {/* 드래그 선택 박스 — 실제 사과게임처럼 영역 전체를 하나의 사각형으로 표시 */}
              {rect && (
                <div style={{
                  position: "absolute", pointerEvents: "none", zIndex: 1,
                  left: 20 + rect.c1 * 26 - 2, top: 18 + rect.r1 * 26 - 2,
                  width: (rect.c2 - rect.c1 + 1) * 26 + 2, height: (rect.r2 - rect.r1 + 1) * 26 + 2,
                  border: `2px solid ${dragSum === 10 ? "#34D399" : dragSum > 10 ? "#FF0050" : "#00F2EA"}`,
                  borderRadius: 6,
                  background: dragSum === 10 ? "rgba(52,211,153,0.14)" : dragSum > 10 ? "rgba(255,0,80,0.10)" : "rgba(0,242,234,0.08)",
                  boxShadow: `0 0 10px ${dragSum === 10 ? "rgba(52,211,153,0.5)" : dragSum > 10 ? "rgba(255,0,80,0.4)" : "rgba(0,242,234,0.35)"}`,
                }} />
              )}
            </div>
          </div>
        ) : null}

        {/* 호스트 좌표 입력 — 시연/테스트용 */}
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input type="text" placeholder="좌표 직접 입력 (예: A1 C3)" value={pick}
            onChange={(e) => setPick(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void submitPick(); }}
            style={{ ...inp, width: 200 }} />
          <button onClick={() => void submitPick()} disabled={!running}
            style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: running ? "pointer" : "not-allowed",
              background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", opacity: running ? 1 : 0.5 }}>
            시도
          </button>
          {pickResult && <span style={{ fontSize: 12, color: pickResult.startsWith("✓") ? "#34D399" : "#FF0050" }}>{pickResult}</span>}
        </div>

        {/* 리더보드 + 선물 도움 */}
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>🏆 리더보드</div>
            {(state?.leaderboard ?? []).length === 0
              ? <div style={{ fontSize: 12, color: "var(--text-muted)" }}>아직 없음</div>
              : (state?.leaderboard ?? []).map((e, i) => (
                  <div key={i} style={{ fontSize: 12, color: "var(--text)" }}>{["🥇", "🥈", "🥉"][i] ?? ""} {e.nickname} — {e.count}개</div>
                ))}
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>🎁 선물 효과</div>
            {(state?.giftHelps ?? []).length === 0
              ? <div style={{ fontSize: 12, color: "var(--text-muted)" }}>아직 없음</div>
              : (state?.giftHelps ?? []).map((g, i) => (
                  <div key={i} style={{ fontSize: 12, color: g.sec >= 0 ? "#34D399" : "#FF0050" }}>
                    {g.nickname} — {g.sec >= 0 ? `+${g.sec}` : g.sec}초{g.giftName ? ` (${g.giftName})` : ""}
                  </div>
                ))}
          </div>
        </div>

        {/* 오버레이 URL */}
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 12 }}>
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>오버레이 URL (권장 {RECOMMENDED_SIZE})</span>
          <input type="text" readOnly value={overlayUrl} style={{ ...inp, flex: 1, minWidth: 220 }} />
          <button onClick={copyUrl} disabled={!overlayUrl}
            style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: overlayUrl ? "pointer" : "not-allowed",
              background: copied ? "rgba(52,211,153,0.15)" : "rgba(0,242,234,0.12)",
              border: `1px solid ${copied ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`,
              color: copied ? "#34D399" : "var(--primary)" }}>
            {copied ? "✓ 복사됨" : "복사"}
          </button>
        </div>
      </div>
    </div>
  );
}
