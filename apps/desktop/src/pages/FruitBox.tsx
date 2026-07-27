// 사과게임 라이브 호스트 패널 — 시작/정지/새 판, 제한시간·선물 추가시간·참가자격 설정, 실시간 보드와 리더보드, 오버레이 URL
import React, { useState, useEffect, useCallback } from "react";
import { useLiveStore } from "../stores/liveStore";

interface ScoreEntry { nickname: string; count: number }
interface GiftHelp { nickname: string; sec: number }
interface LastClear { by: string; cells: number[]; gained: number; at: number }
interface FruitBoxState {
  running: boolean; cols: number; rows: number; grid: string[];
  endsAt: number; serverNow: number; round: number;
  cleared: number; remaining: number;
  lastClear: LastClear | null;
  leaderboard: ScoreEntry[]; giftHelps: GiftHelp[]; bgOpacity: number;
}
interface FruitBoxIpc {
  getState: () => Promise<FruitBoxState>;
  start: () => Promise<{ ok: boolean }>;
  stop: () => Promise<{ ok: boolean }>;
  reshuffle: () => Promise<{ ok: boolean }>;
  hostPick: (text: string) => Promise<{ ok: boolean }>;
  setBgOpacity: (v: number) => Promise<{ ok: boolean }>;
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
  const [minRole, setMinRole] = useState<MinRole>("all");
  const [duration, setDuration] = useState(120);
  const [giftAdd, setGiftAdd] = useState(5);
  const [pick, setPick] = useState("");
  const [pickResult, setPickResult] = useState<string | null>(null);

  useEffect(() => {
    const tikke = (window as unknown as Win).tikke;
    tikke?.cloudOverlay?.getUrls().then((u) => setOverlayUrl(u[OVERLAY_NAME] ?? "")).catch(() => {});
    ipc?.getState().then((s) => { if (typeof s.bgOpacity === "number") setBgOpacity(s.bgOpacity); }).catch(() => {});
    tikke?.settings?.get("fruitBoxMinRole").then((v) => {
      if (v === "follower" || v === "team" || v === "all") setMinRole(v);
    }).catch(() => {});
    tikke?.settings?.get("fruitBoxDurationSec").then((v) => { if (typeof v === "number") setDuration(v); }).catch(() => {});
    tikke?.settings?.get("fruitBoxGiftAddSec").then((v) => { if (typeof v === "number") setGiftAdd(v); }).catch(() => {});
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

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, overflow: "hidden" }}>
      {/* 헤더 */}
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 14, fontWeight: 800, color: "var(--text)" }}>🍎 사과게임</span>
        <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
          시청자가 채팅에 좌표 두 개(예: A1 C3)를 치면 그 사각형 안 사과 합이 10일 때 제거 — 선물 1회당 시간 추가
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
            선물당 추가(초)
            <input type="number" min={0} max={60} value={giftAdd} style={{ ...inp, width: 70 }}
              onChange={(e) => { const v = Number(e.target.value); setGiftAdd(v); saveSetting("fruitBoxGiftAddSec", v); }} />
          </label>
          <label style={{ fontSize: 12, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 6 }}>
            배경 투명도
            <input type="range" min={0} max={1} step={0.02} value={bgOpacity}
              onChange={(e) => { const v = Number(e.target.value); setBgOpacity(v); void ipc?.setBgOpacity(v); }} />
            <span style={{ width: 34 }}>{Math.round(bgOpacity * 100)}%</span>
          </label>
        </div>

        {/* 진행 상태 */}
        <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, fontWeight: 800, color: running ? "var(--primary)" : "var(--text-muted)" }}>
            {running ? `⏱ ${Math.floor(leftSec / 60)}:${String(leftSec % 60).padStart(2, "0")} 남음` : "정지됨"}
          </span>
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>제거 {state?.cleared ?? 0}개 · 남은 사과 {state?.remaining ?? 0}개</span>
        </div>

        {/* 보드 미리보기 */}
        {state?.grid?.length ? (
          <div style={{ display: "inline-flex", flexDirection: "column", gap: 2, fontFamily: "monospace" }}>
            <div style={{ display: "grid", gridTemplateColumns: `18px repeat(${cols}, 20px)`, gap: 2 }}>
              <span />
              {Array.from({ length: cols }, (_, i) => (
                <span key={i} style={{ fontSize: 10, color: "var(--primary)", textAlign: "center", fontWeight: 700 }}>{COL_LETTERS[i]}</span>
              ))}
            </div>
            {state.grid.map((line, r) => (
              <div key={r} style={{ display: "grid", gridTemplateColumns: `18px repeat(${cols}, 20px)`, gap: 2 }}>
                <span style={{ fontSize: 10, color: "var(--primary)", textAlign: "center", fontWeight: 700 }}>{r + 1}</span>
                {Array.from({ length: cols }, (_, c) => {
                  const v = Number(line[c] ?? "0");
                  return (
                    <span key={c} style={{
                      height: 20, display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: 11, fontWeight: 700, borderRadius: 4,
                      background: v > 0 ? "rgba(232,50,63,0.85)" : "var(--surface-2)",
                      color: v > 0 ? "#fff" : "transparent",
                    }}>{v > 0 ? v : ""}</span>
                  );
                })}
              </div>
            ))}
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
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>🎁 시간 후원</div>
            {(state?.giftHelps ?? []).length === 0
              ? <div style={{ fontSize: 12, color: "var(--text-muted)" }}>아직 없음</div>
              : (state?.giftHelps ?? []).map((g, i) => (
                  <div key={i} style={{ fontSize: 12, color: "var(--text)" }}>{g.nickname} — +{g.sec}초</div>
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
