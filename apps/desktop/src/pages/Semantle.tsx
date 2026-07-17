// 시맨틀 라이브 게임 호스트 패널 — 게임 선택/시작/리셋, 호스트 직접 추측, 실시간 리더보드, 오버레이 URL
import React, { useState, useEffect, useCallback, useRef } from "react";
import { useLiveStore } from "../stores/liveStore";

interface LeaderEntry {
  word: string; simPct: number; rank: number | null; by: string; isAnswer: boolean; ts: number;
}
interface SemantleState {
  game: string; gameId: string; gameNumber: string | null;
  running: boolean; solved: boolean; answer: string | null;
  uniqueWords: number; totalGuesses: number;
  top: LeaderEntry[]; latest: LeaderEntry | null; closest: LeaderEntry | null;
}
interface SemantleIpc {
  listGames: () => Promise<Array<{ id: string; name: string }>>;
  getState: () => Promise<SemantleState>;
  start: () => Promise<{ ok: boolean; gameKey?: string; error?: string }>;
  stop: () => Promise<{ ok: boolean }>;
  reset: () => Promise<{ ok: boolean }>;
  reveal: () => Promise<{ ok: boolean; answer?: string; error?: string }>;
  setGame: (id: string) => Promise<{ ok: boolean }>;
  hostGuess: (word: string) => Promise<{ ok: boolean }>;
  setBgOpacity: (v: number) => Promise<{ ok: boolean }>;
}
type Win = {
  tikke?: {
    semantle?: SemantleIpc;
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

const OVERLAY_NAME = "시맨틀 게임";
const RECOMMENDED_SIZE = "560 × 520";

export function Semantle(): React.ReactElement {
  const ipc = (window as unknown as Win).tikke?.semantle ?? null;
  const [games, setGames] = useState<Array<{ id: string; name: string }>>([]);
  const [state, setState] = useState<SemantleState | null>(null);
  const [guess, setGuess] = useState("");
  const [overlayUrl, setOverlayUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [minRole, setMinRole] = useState<MinRole>("all");
  const [bgOpacity, setBgOpacity] = useState(0.82);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ipc?.listGames().then(setGames).catch(() => {});
    const tikke = (window as unknown as Win).tikke;
    tikke?.cloudOverlay?.getUrls().then((u) => setOverlayUrl(u[OVERLAY_NAME] ?? "")).catch(() => {});
    tikke?.settings?.get("semantleMinRole").then((v) => {
      if (v === "follower" || v === "team" || v === "all") setMinRole(v);
    }).catch(() => {});
    tikke?.settings?.get("semantleBgOpacity").then((v) => {
      if (typeof v === "number" && v >= 0 && v <= 1) setBgOpacity(v);
    }).catch(() => {});
  }, [ipc]);

  const handleSetMinRole = useCallback((v: MinRole) => {
    setMinRole(v);
    void (window as unknown as Win).tikke?.settings?.set("semantleMinRole", v);
  }, []);

  const handleSetBgOpacity = useCallback((v: number) => {
    setBgOpacity(v);
    // IPC로 실시간 push — 서비스가 저장 + 즉시 오버레이 브로드캐스트
    void (window as unknown as Win).tikke?.semantle?.setBgOpacity(v);
  }, []);

  // 복사 URL에 배경 투명도 파라미터 반영 (기본값이면 생략)
  const finalUrl = (() => {
    if (!overlayUrl) return "";
    if (Math.abs(bgOpacity - 0.82) < 0.001) return overlayUrl;
    return overlayUrl + (overlayUrl.includes("?") ? "&" : "?") + "opacity=" + bgOpacity;
  })();

  // 상태 폴링 (1s)
  useEffect(() => {
    if (!ipc) return;
    const tick = (): void => { ipc.getState().then(setState).catch(() => {}); };
    tick();
    const h = setInterval(tick, 1000);
    return () => clearInterval(h);
  }, [ipc]);

  const liveConnected = useLiveStore((s) => s.status === "connected");

  const handleStart = useCallback(async () => {
    if (!ipc) return;
    setBusy(true); setError(null);
    const r = await ipc.start();
    if (!r.ok) setError(r.error ?? "시작 실패");
    setBusy(false);
  }, [ipc]);

  const handleStop = useCallback(async () => { await ipc?.stop(); }, [ipc]);
  const handleReset = useCallback(async () => { await ipc?.reset(); }, [ipc]);
  const handleReveal = useCallback(async () => {
    if (!ipc) return;
    if (!confirm("정답을 공개할까요? 공개하면 이 판은 종료됩니다.")) return;
    const r = await ipc.reveal();
    if (!r.ok) setError(r.error ?? "정답 공개 실패");
  }, [ipc]);

  const handleSetGame = useCallback(async (id: string) => {
    await ipc?.setGame(id);
    const tikke = (window as unknown as Win).tikke;
    tikke?.cloudOverlay?.getUrls().then((u) => setOverlayUrl(u[OVERLAY_NAME] ?? "")).catch(() => {});
  }, [ipc]);

  const submitGuess = useCallback(async () => {
    const w = guess.trim();
    if (!w || !ipc) return;
    setGuess("");
    inputRef.current?.focus();
    await ipc.hostGuess(w);
  }, [guess, ipc]);

  const copyUrl = useCallback(() => {
    const tikke = (window as unknown as Win).tikke;
    if (!finalUrl) return;
    void tikke?.clipboard?.write(finalUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  }, [finalUrl]);

  const running = state?.running ?? false;
  const solved = state?.solved ?? false;

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, overflow: "hidden" }}>
      {/* 헤더 */}
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 14, fontWeight: 800, color: "var(--text)" }}>🔤 시맨틀 게임</span>
        <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
          시청자 채팅의 한글 단어를 자동 추측 — 호스트와 함께 진행
        </span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
          <select value={state?.gameId ?? "koomantle"} onChange={(e) => void handleSetGame(e.target.value)} disabled={running}
            style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, padding: "5px 8px", color: "var(--text)", fontSize: 12 }}>
            {games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <select value={minRole} onChange={(e) => handleSetMinRole(e.target.value as MinRole)} title="참가 자격"
            style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, padding: "5px 8px", color: "var(--text)", fontSize: 12 }}>
            {MIN_ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {!running
            ? <button onClick={() => void handleStart()} disabled={busy || !liveConnected}
                title={liveConnected ? undefined : "틱톡 라이브에 연결되어야 시작할 수 있습니다"}
                style={{ padding: "5px 14px", fontSize: 12, fontWeight: 800, borderRadius: 6, cursor: liveConnected ? "pointer" : "default", background: liveConnected ? "var(--primary)" : "var(--surface-2)", border: liveConnected ? "none" : "1px solid var(--border)", color: liveConnected ? "#000" : "var(--text-dim)" }}>
                {busy ? "..." : liveConnected ? "▶ 시작" : "🔒 시작"}
              </button>
            : <button onClick={() => void handleStop()}
                style={{ padding: "5px 14px", fontSize: 12, fontWeight: 800, borderRadius: 6, cursor: "pointer", background: "rgba(255,0,80,0.12)", border: "1px solid rgba(255,0,80,0.3)", color: "#FF0050" }}>
                ■ 중지
              </button>}
          {running && !solved && (
            <button onClick={() => void handleReveal()}
              style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(255,215,94,0.1)", border: "1px solid rgba(255,215,94,0.35)", color: "#FFD75E" }}>
              💡 정답 공개
            </button>
          )}
          <button onClick={() => void handleReset()}
            style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>
            ↺ 리셋
          </button>
        </div>
      </div>

      {error && <div style={{ padding: "8px 16px", fontSize: 12, color: "#FF0050", background: "rgba(255,0,80,0.08)" }}>{error}</div>}

      <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        {/* 상태 요약 */}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <Stat label="게임" value={`${state?.game ?? "-"} ${state?.gameNumber != null ? "#" + state.gameNumber : ""}`} />
          <Stat label="상태" value={solved ? "정답!" : running ? "진행중" : "대기"} accent={solved ? "#FFD75E" : running ? "var(--primary)" : undefined} />
          <Stat label="고유 단어" value={String(state?.uniqueWords ?? 0)} />
          <Stat label="총 추측" value={String(state?.totalGuesses ?? 0)} />
          <Stat label="최고 유사도" value={state?.closest ? state.closest.simPct.toFixed(2) : "-"} />
        </div>

        {/* 정답 배너 */}
        {solved && state?.answer && (
          <div style={{ padding: 14, borderRadius: 12, textAlign: "center", background: "linear-gradient(135deg, rgba(255,215,94,0.15), rgba(255,154,60,0.1))", border: "1px solid #FFD75E" }}>
            <div style={{ fontSize: 12, fontWeight: 900, color: "#FFD75E", letterSpacing: 2 }}>정답</div>
            <div style={{ fontSize: 28, fontWeight: 900, color: "var(--text)", marginTop: 2 }}>{state.answer}</div>
            {state.top.find((g) => g.isAnswer) && (
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>{state.top.find((g) => g.isAnswer)!.by} 님 정답!</div>
            )}
          </div>
        )}

        {/* 호스트 추측 입력 */}
        <div style={{ display: "flex", gap: 8 }}>
          <input ref={inputRef} type="text" value={guess} placeholder={running ? "호스트 추측 단어 입력..." : "게임을 먼저 시작하세요"}
            disabled={!running || solved}
            onChange={(e) => setGuess(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void submitGuess(); }}
            style={{ flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, padding: "8px 12px", color: "var(--text)", fontSize: 14, outline: "none" }} />
          <button onClick={() => void submitGuess()} disabled={!running || solved || !guess.trim()}
            style={{ padding: "8px 18px", fontSize: 13, fontWeight: 800, borderRadius: 8, cursor: "pointer", background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.3)", color: "var(--primary)" }}>
            추측
          </button>
        </div>

        {/* 리더보드 */}
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", marginBottom: 6 }}>리더보드 (유사도 순)</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {(() => {
              const top = state?.top ?? [];
              const latest = state?.latest?.word ? state.latest : null;
              if (top.length === 0 && !latest) {
                return <div style={{ padding: 24, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>아직 추측이 없습니다.</div>;
              }
              const rowEl = (g: LeaderEntry, isLatest: boolean): React.ReactElement => {
                const gold = typeof g.rank === "number" && g.rank <= 10;
                const accent = isLatest ? "#FF3B3B" : gold ? "#FFD75E" : "var(--primary)";
                return (
                  <div key={(isLatest ? "latest-" : "") + g.word} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 12px", borderRadius: 8,
                    background: g.isAnswer ? "rgba(255,215,94,0.1)" : isLatest ? "rgba(255,59,59,0.08)" : "var(--surface-2)",
                    border: `1px solid ${g.isAnswer ? "#FFD75E" : isLatest ? "rgba(255,59,59,0.4)" : "var(--border)"}` }}>
                    <span style={{ fontSize: 11, fontWeight: 900, minWidth: 36, color: isLatest ? "#FF3B3B" : gold ? "#FFD75E" : "var(--text-muted)" }}>
                      {g.isAnswer ? "정답" : typeof g.rank === "number" ? `${g.rank}위` : "—"}
                    </span>
                    <span style={{ flex: 1, fontSize: 15, fontWeight: 800, color: isLatest ? "#FF3B3B" : "var(--text)" }}>{g.word}</span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)", maxWidth: 110, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.by}</span>
                    <span style={{ fontSize: 15, fontWeight: 900, color: accent, minWidth: 60, textAlign: "right" }}>{g.simPct.toFixed(2)}</span>
                  </div>
                );
              };
              return (
                <>
                  {latest && rowEl(latest, true)}
                  {latest && <div style={{ height: 1, background: "var(--border)", margin: "2px 0 4px" }} />}
                  {top.filter((g) => !latest || g.word !== latest.word).map((g) => rowEl(g, false))}
                </>
              );
            })()}
          </div>
        </div>

        {/* 오버레이 URL */}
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
          <div style={{ fontSize: 11, color: "var(--text-muted)", wordBreak: "break-all", fontFamily: "monospace" }}>{finalUrl || "..."}</div>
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
