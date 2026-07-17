// 초성퀴즈 라이브 게임 호스트 패널 — 카테고리 선택/시작/스킵/힌트, 호스트 정답 입력, 실시간 문제·리더보드, 오버레이 URL
import React, { useState, useEffect, useCallback, useRef } from "react";
import { useLiveStore } from "../stores/liveStore";

interface ScoreEntry { nickname: string; count: number }
interface ChoseongState {
  running: boolean; category: string;
  choseong: string | null; wordLength: number;
  hint: string | null; solved: boolean;
  answer: string | null; solvedBy: string | null;
  round: number; leaderboard: ScoreEntry[]; bgOpacity: number;
}
interface ChoseongIpc {
  listCategories: () => Promise<string[]>;
  getState: () => Promise<ChoseongState>;
  start: () => Promise<{ ok: boolean }>;
  stop: () => Promise<{ ok: boolean }>;
  skip: () => Promise<{ ok: boolean }>;
  hint: () => Promise<{ ok: boolean }>;
  hostGuess: (word: string) => Promise<{ ok: boolean }>;
  setCategory: (cat: string) => Promise<{ ok: boolean }>;
  setBgOpacity: (v: number) => Promise<{ ok: boolean }>;
}
type Win = {
  tikke?: {
    choseong?: ChoseongIpc;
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

const OVERLAY_NAME = "초성퀴즈";
const RECOMMENDED_SIZE = "560 × 520";

export function ChoseongQuiz(): React.ReactElement {
  const ipc = (window as unknown as Win).tikke?.choseong ?? null;
  const [cats, setCats] = useState<string[]>([]);
  const [state, setState] = useState<ChoseongState | null>(null);
  const [overlayUrl, setOverlayUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [bgOpacity, setBgOpacity] = useState(0.9);
  const [minRole, setMinRole] = useState<MinRole>("all");
  const [guess, setGuess] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ipc?.listCategories().then(setCats).catch(() => {});
    const tikke = (window as unknown as Win).tikke;
    tikke?.cloudOverlay?.getUrls().then((u) => setOverlayUrl(u[OVERLAY_NAME] ?? "")).catch(() => {});
    ipc?.getState().then((s) => { if (typeof s.bgOpacity === "number") setBgOpacity(s.bgOpacity); }).catch(() => {});
    tikke?.settings?.get("choseongMinRole").then((v) => {
      if (v === "follower" || v === "team" || v === "all") setMinRole(v);
    }).catch(() => {});
  }, [ipc]);

  const handleSetMinRole = useCallback((v: MinRole) => {
    setMinRole(v);
    void (window as unknown as Win).tikke?.settings?.set("choseongMinRole", v);
  }, []);

  // 상태 폴링 (1s) — semantle 동일 패턴
  useEffect(() => {
    if (!ipc) return;
    const tick = (): void => { ipc.getState().then(setState).catch(() => {}); };
    tick();
    const h = setInterval(tick, 1000);
    return () => clearInterval(h);
  }, [ipc]);

  const handleSetBgOpacity = useCallback((v: number) => {
    setBgOpacity(v);
    void (window as unknown as Win).tikke?.choseong?.setBgOpacity(v);
  }, []);

  const submitGuess = useCallback(async () => {
    const w = guess.trim();
    if (!w || !ipc) return;
    setGuess("");
    inputRef.current?.focus();
    await ipc.hostGuess(w);
  }, [guess, ipc]);

  const copyUrl = useCallback(() => {
    const tikke = (window as unknown as Win).tikke;
    if (!overlayUrl) return;
    void tikke?.clipboard?.write(overlayUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  }, [overlayUrl]);

  const liveConnected = useLiveStore((s) => s.status === "connected");
  const running = state?.running ?? false;
  const solved = state?.solved ?? false;

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, overflow: "hidden" }}>
      {/* 헤더 */}
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 14, fontWeight: 800, color: "var(--text)" }}>🅲 초성퀴즈</span>
        <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
          초성만 보고 시청자가 채팅으로 정답 맞히기 — 정답/스킵 후 4초 뒤 자동 다음 문제
        </span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
          <select value={state?.category ?? "동물"} onChange={(e) => void ipc?.setCategory(e.target.value)}
            style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, padding: "5px 8px", color: "var(--text)", fontSize: 12 }}>
            {cats.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={minRole} onChange={(e) => handleSetMinRole(e.target.value as MinRole)} title="참가 자격"
            style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, padding: "5px 8px", color: "var(--text)", fontSize: 12 }}>
            {MIN_ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {!running
            ? <button onClick={() => { if (liveConnected) void ipc?.start(); }} disabled={!liveConnected}
                title={liveConnected ? undefined : "틱톡 라이브에 연결되어야 시작할 수 있습니다"}
                style={{ padding: "5px 14px", fontSize: 12, fontWeight: 800, borderRadius: 6, cursor: liveConnected ? "pointer" : "default", background: liveConnected ? "var(--primary)" : "var(--surface-2)", border: liveConnected ? "none" : "1px solid var(--border)", color: liveConnected ? "#000" : "var(--text-dim)" }}>
                {liveConnected ? "▶ 시작" : "🔒 시작"}
              </button>
            : <button onClick={() => void ipc?.stop()}
                style={{ padding: "5px 14px", fontSize: 12, fontWeight: 800, borderRadius: 6, cursor: "pointer", background: "rgba(255,0,80,0.12)", border: "1px solid rgba(255,0,80,0.3)", color: "#FF0050" }}>
                ■ 중지
              </button>}
          <button onClick={() => void ipc?.skip()} disabled={!running || solved}
            style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: running && !solved ? "pointer" : "default", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", opacity: running && !solved ? 1 : 0.5 }}>
            ⏭ 스킵
          </button>
          <button onClick={() => void ipc?.hint()} disabled={!running || solved || !!state?.hint}
            style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: running && !solved && !state?.hint ? "pointer" : "default", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", opacity: running && !solved && !state?.hint ? 1 : 0.5 }}>
            💡 힌트
          </button>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        {/* 상태 요약 */}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <Stat label="카테고리" value={state?.category ?? "-"} />
          <Stat label="라운드" value={String(state?.round ?? 0)} />
          <Stat label="상태" value={solved ? "정답 공개" : running ? "진행중" : "대기"} accent={solved ? "#FFD75E" : running ? "var(--primary)" : undefined} />
          <Stat label="현재 초성" value={running && state?.choseong ? state.choseong : "-"} accent="var(--primary)" />
          <Stat label="힌트" value={state?.hint ? `첫 글자 ${state.hint}` : "-"} />
        </div>

        {/* 정답 배너 (정답 공개 구간에만) */}
        {solved && state?.answer && (
          <div style={{ padding: 14, borderRadius: 12, textAlign: "center", background: "linear-gradient(135deg, rgba(255,215,94,0.15), rgba(255,154,60,0.1))", border: "1px solid #FFD75E" }}>
            <div style={{ fontSize: 12, fontWeight: 900, color: "#FFD75E", letterSpacing: 2 }}>정답</div>
            <div style={{ fontSize: 28, fontWeight: 900, color: "var(--text)", marginTop: 2 }}>{state.answer}</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
              {state.solvedBy ? `${state.solvedBy} 님 정답!` : "스킵됨 (정답자 없음)"}
            </div>
          </div>
        )}

        {/* 호스트 정답 입력 */}
        <div style={{ display: "flex", gap: 8 }}>
          <input ref={inputRef} type="text" value={guess} placeholder={running ? "호스트 정답 입력... (맞으면 '호스트'로 발표, 점수 미누적)" : "게임을 먼저 시작하세요"}
            disabled={!running || solved}
            onChange={(e) => setGuess(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void submitGuess(); }}
            style={{ flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, padding: "8px 12px", color: "var(--text)", fontSize: 14, outline: "none" }} />
          <button onClick={() => void submitGuess()} disabled={!running || solved || !guess.trim()}
            style={{ padding: "8px 18px", fontSize: 13, fontWeight: 800, borderRadius: 8, cursor: "pointer", background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.3)", color: "var(--primary)" }}>
            정답
          </button>
        </div>

        {/* 리더보드 */}
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", marginBottom: 6 }}>리더보드 (맞힌 개수)</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {(state?.leaderboard ?? []).length === 0
              ? <div style={{ padding: 24, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>아직 정답자가 없습니다.</div>
              : (state?.leaderboard ?? []).map((e, i) => (
                  <div key={e.nickname + i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 12px", borderRadius: 8, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
                    <span style={{ fontSize: 15, minWidth: 26 }}>{["🥇", "🥈", "🥉"][i] ?? `${i + 1}`}</span>
                    <span style={{ flex: 1, fontSize: 14, fontWeight: 800, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.nickname}</span>
                    <span style={{ fontSize: 15, fontWeight: 900, color: "#FFD75E" }}>{e.count}</span>
                  </div>
                ))}
          </div>
        </div>

        {/* 오버레이 URL + 배경 투명도 */}
        <div style={{ marginTop: 4, padding: 12, borderRadius: 10, background: "rgba(0,242,234,0.04)", border: "1px solid rgba(0,242,234,0.15)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)" }}>오버레이 URL</span>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>권장 크기 {RECOMMENDED_SIZE}</span>
            <button onClick={copyUrl} disabled={!overlayUrl}
              style={{ marginLeft: "auto", padding: "4px 12px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer",
                background: copied ? "rgba(52,211,153,0.15)" : "rgba(0,242,234,0.1)", border: `1px solid ${copied ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`, color: copied ? "#34D399" : "var(--primary)" }}>
              {copied ? "✓ 복사됨" : "URL 복사"}
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 70 }}>배경 투명도</span>
            <input type="range" min={0} max={1} step={0.01} value={bgOpacity}
              onChange={(e) => handleSetBgOpacity(parseFloat(e.target.value))}
              style={{ flex: 1, accentColor: "var(--primary)" }} />
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", minWidth: 38, textAlign: "right" }}>{Math.round(bgOpacity * 100)}%</span>
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", wordBreak: "break-all", fontFamily: "monospace" }}>{overlayUrl || "..."}</div>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: string }): React.ReactElement {
  return (
    <div style={{ flex: "1 1 90px", minWidth: 90, padding: "8px 12px", borderRadius: 8, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
      <div style={{ fontSize: 10, color: "var(--text-muted)" }}>{label}</div>
      <div style={{ fontSize: 15, fontWeight: 800, color: accent ?? "var(--text)", marginTop: 2 }}>{value}</div>
    </div>
  );
}
