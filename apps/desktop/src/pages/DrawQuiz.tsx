// 그림 퀴즈(캐치마인드) 호스트 패널 — 캔버스 실시간 드로잉+전송, 랜덤 제시어(호스트만), 시작/스킵/힌트, 리더보드, 오버레이 URL
import React, { useState, useEffect, useCallback, useRef } from "react";
import { useLiveStore } from "../stores/liveStore";

interface ScoreEntry { nickname: string; count: number }
interface DrawState {
  running: boolean; category: string; wordLength: number;
  hint: string | null; solved: boolean; answer: string | null;
  currentWord: string | null; solvedBy: string | null;
  round: number; leaderboard: ScoreEntry[]; bgOpacity: number;
}
interface DrawIpc {
  listCategories: () => Promise<string[]>;
  getState: () => Promise<DrawState>;
  start: () => Promise<{ ok: boolean }>;
  stop: () => Promise<{ ok: boolean }>;
  skip: () => Promise<{ ok: boolean }>;
  hint: () => Promise<{ ok: boolean }>;
  hostGuess: (word: string) => Promise<{ ok: boolean }>;
  setCategory: (cat: string) => Promise<{ ok: boolean }>;
  setBgOpacity: (v: number) => Promise<{ ok: boolean }>;
  stroke: (s: unknown) => Promise<{ ok: boolean }>;
  canvas: (p: unknown) => Promise<{ ok: boolean }>;
  clearCanvas: () => Promise<{ ok: boolean }>;
}
type Win = {
  tikke?: {
    drawquiz?: DrawIpc;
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

const OVERLAY_NAME = "그림 퀴즈";
const RECOMMENDED_SIZE = "560 × 640";
const CW = 480, CH = 360;
const PALETTE = ["#111111", "#e23b3b", "#2b7fff", "#22b573", "#f5a623", "#8e44ad", "#ff6fb5", "#8b5a2b"];

type Tool = "pen" | "eraser" | "line" | "rect" | "ellipse" | "fill";
const TOOLS: Array<{ id: Tool; label: string }> = [
  { id: "pen", label: "✏️" }, { id: "line", label: "／" }, { id: "rect", label: "▭" },
  { id: "ellipse", label: "◯" }, { id: "fill", label: "🪣" }, { id: "eraser", label: "🧽" },
];

function hexToRgb(h: string): [number, number, number] {
  h = String(h || "#000").replace("#", "");
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function DrawQuiz(): React.ReactElement {
  const ipc = (window as unknown as Win).tikke?.drawquiz ?? null;
  const [cats, setCats] = useState<string[]>([]);
  const [state, setState] = useState<DrawState | null>(null);
  const [overlayUrl, setOverlayUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [bgOpacity, setBgOpacity] = useState(0.9);
  const [minRole, setMinRole] = useState<MinRole>("all");
  const [color, setColor] = useState("#111111");
  const [width, setWidth] = useState(5);
  const [tool, setTool] = useState<Tool>("pen");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const batchRef = useRef<Array<{ x: number; y: number }>>([]);
  const lastFlushRef = useRef(0);
  const lastRoundRef = useRef(-1);
  const snapRef = useRef<ImageData | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const isPen = tool === "pen" || tool === "eraser";
  const strokeColor = tool === "eraser" ? "#ffffff" : color;
  const strokeWidth = tool === "eraser" ? width * 3 : width;

  useEffect(() => {
    ipc?.listCategories().then(setCats).catch(() => {});
    const tikke = (window as unknown as Win).tikke;
    tikke?.cloudOverlay?.getUrls().then((u) => setOverlayUrl(u[OVERLAY_NAME] ?? "")).catch(() => {});
    ipc?.getState().then((s) => { if (typeof s.bgOpacity === "number") setBgOpacity(s.bgOpacity); }).catch(() => {});
    tikke?.settings?.get("drawQuizMinRole").then((v) => {
      if (v === "follower" || v === "team" || v === "all") setMinRole(v);
    }).catch(() => {});
  }, [ipc]);

  // 상태 폴링 (700ms) — 라운드 바뀌면 로컬 캔버스도 비움
  useEffect(() => {
    if (!ipc) return;
    const tick = (): void => { ipc.getState().then((s) => {
      setState(s);
      if (s.round !== lastRoundRef.current) { lastRoundRef.current = s.round; clearLocal(); }
    }).catch(() => {}); };
    tick();
    const h = setInterval(tick, 700);
    return () => clearInterval(h);
  }, [ipc]);

  const clearLocal = useCallback(() => {
    const c = canvasRef.current; if (!c) return;
    const ctx = c.getContext("2d"); if (!ctx) return;
    ctx.clearRect(0, 0, CW, CH);
  }, []);

  const norm = (e: React.PointerEvent): { x: number; y: number } => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const drawLocalSeg = useCallback((pts: Array<{ x: number; y: number }>, col: string, w: number) => {
    const ctx = canvasRef.current?.getContext("2d"); if (!ctx || pts.length === 0) return;
    ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(pts[0].x * CW, pts[0].y * CH);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x * CW, pts[i].y * CH);
    if (pts.length === 1) ctx.lineTo(pts[0].x * CW + 0.1, pts[0].y * CH + 0.1);
    ctx.stroke();
  }, []);

  // 도형 로컬 미리보기/확정 그리기 (a,b = 0~1 좌표)
  const drawShapeLocal = useCallback((a: { x: number; y: number }, b: { x: number; y: number }) => {
    const ctx = canvasRef.current?.getContext("2d"); if (!ctx) return;
    const x0 = a.x * CW, y0 = a.y * CH, x1 = b.x * CW, y1 = b.y * CH;
    ctx.strokeStyle = strokeColor; ctx.lineWidth = strokeWidth; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath();
    if (tool === "line") { ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
    else if (tool === "rect") { ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); }
    else if (tool === "ellipse") { ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, 6.2832); }
    ctx.stroke();
  }, [tool, strokeColor, strokeWidth]);

  // 로컬 색 채우기 — 오버레이 floodFill과 동일 알고리즘
  const hostFloodFill = useCallback((nx: number, ny: number, hex: string) => {
    const ctx = canvasRef.current?.getContext("2d"); if (!ctx) return;
    const x = Math.round(nx * CW), y = Math.round(ny * CH);
    if (x < 0 || y < 0 || x >= CW || y >= CH) return;
    const img = ctx.getImageData(0, 0, CW, CH); const d = img.data;
    const at = (px: number, py: number): number => (py * CW + px) * 4;
    const s = at(x, y); const tr = d[s], tg = d[s + 1], tb = d[s + 2], ta = d[s + 3];
    const [fr, fg, fb] = hexToRgb(hex);
    if (tr === fr && tg === fg && tb === fb && ta === 255) return;
    const tol = 32;
    const match = (i: number): boolean => Math.abs(d[i] - tr) <= tol && Math.abs(d[i + 1] - tg) <= tol && Math.abs(d[i + 2] - tb) <= tol && Math.abs(d[i + 3] - ta) <= tol;
    const stack: Array<[number, number]> = [[x, y]];
    while (stack.length) {
      const c = stack.pop()!; const cx = c[0], cy = c[1];
      if (cx < 0 || cy < 0 || cx >= CW || cy >= CH) continue;
      const i = at(cx, cy);
      if (!match(i)) continue;
      d[i] = fr; d[i + 1] = fg; d[i + 2] = fb; d[i + 3] = 255;
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
    ctx.putImageData(img, 0, 0);
  }, []);

  const flush = useCallback((force: boolean) => {
    const b = batchRef.current;
    if (b.length < 2 && !force) return;
    if (b.length === 0) return;
    void ipc?.stroke({ points: b.slice(), color: strokeColor, width: strokeWidth });
    batchRef.current = [b[b.length - 1]]; // 다음 배치는 마지막 점부터 이어지게
    lastFlushRef.current = performance.now();
  }, [ipc, strokeColor, strokeWidth]);

  const onDown = useCallback((e: React.PointerEvent) => {
    if (!state?.running) return;
    const p = norm(e);
    canvasRef.current?.setPointerCapture(e.pointerId);
    if (tool === "fill") {
      hostFloodFill(p.x, p.y, color);
      void ipc?.canvas({ action: "fill", x: p.x, y: p.y, color });
      return;
    }
    drawingRef.current = true;
    if (isPen) {
      batchRef.current = [p];
      drawLocalSeg([p], strokeColor, strokeWidth);
      lastFlushRef.current = performance.now();
    } else { // 도형: 시작점 + 스냅샷(미리보기 복원용)
      startRef.current = p;
      const ctx = canvasRef.current?.getContext("2d");
      snapRef.current = ctx?.getImageData(0, 0, CW, CH) ?? null;
    }
  }, [state, tool, color, isPen, strokeColor, strokeWidth, drawLocalSeg, hostFloodFill, ipc]);

  const onMove = useCallback((e: React.PointerEvent) => {
    if (!drawingRef.current) return;
    const p = norm(e);
    if (isPen) {
      const b = batchRef.current;
      const prev = b[b.length - 1];
      b.push(p);
      if (prev) drawLocalSeg([prev, p], strokeColor, strokeWidth);
      if (performance.now() - lastFlushRef.current > 55) flush(false); // ~18fps throttle
    } else if (startRef.current) { // 도형 미리보기: 스냅샷 복원 후 다시 그림
      const ctx = canvasRef.current?.getContext("2d");
      if (ctx && snapRef.current) ctx.putImageData(snapRef.current, 0, 0);
      drawShapeLocal(startRef.current, p);
    }
  }, [isPen, strokeColor, strokeWidth, drawLocalSeg, flush, drawShapeLocal]);

  const onUp = useCallback((e: React.PointerEvent) => {
    if (!drawingRef.current) return;
    if (isPen) { flush(true); }
    else if (startRef.current) { // 도형 확정 + 오버레이 전송
      const p = norm(e);
      const ctx = canvasRef.current?.getContext("2d");
      if (ctx && snapRef.current) ctx.putImageData(snapRef.current, 0, 0);
      drawShapeLocal(startRef.current, p);
      void ipc?.canvas({ action: "shape", shape: { shapeType: tool, x0: startRef.current.x, y0: startRef.current.y, x1: p.x, y1: p.y, color: strokeColor, width: strokeWidth } });
      snapRef.current = null; startRef.current = null;
    }
    drawingRef.current = false;
    batchRef.current = [];
  }, [isPen, tool, strokeColor, strokeWidth, flush, drawShapeLocal, ipc]);

  const handleClearAll = useCallback(() => { clearLocal(); void ipc?.clearCanvas(); }, [ipc, clearLocal]);
  const handleSetBgOpacity = useCallback((v: number) => { setBgOpacity(v); void ipc?.setBgOpacity(v); }, [ipc]);
  const handleSetMinRole = useCallback((v: MinRole) => {
    setMinRole(v);
    void (window as unknown as Win).tikke?.settings?.set("drawQuizMinRole", v);
  }, []);
  const copyUrl = useCallback(() => {
    if (!overlayUrl) return;
    void (window as unknown as Win).tikke?.clipboard?.write(overlayUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  }, [overlayUrl]);

  const liveConnected = useLiveStore((s) => s.status === "connected");
  const running = state?.running ?? false;
  const solved = state?.solved ?? false;

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, overflow: "hidden" }}>
      {/* 헤더 */}
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 14, fontWeight: 800, color: "var(--text)" }}>🎨 그림 퀴즈</span>
        <span style={{ fontSize: 11, color: "var(--text-muted)" }}>제시어를 그림으로 그리면 시청자가 채팅으로 맞히기 (캐치마인드)</span>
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
            : <button onClick={() => void ipc?.stop()} style={{ padding: "5px 14px", fontSize: 12, fontWeight: 800, borderRadius: 6, cursor: "pointer", background: "rgba(255,0,80,0.12)", border: "1px solid rgba(255,0,80,0.3)", color: "#FF0050" }}>■ 중지</button>}
          <button onClick={() => void ipc?.skip()} disabled={!running || solved}
            style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: running && !solved ? "pointer" : "default", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", opacity: running && !solved ? 1 : 0.5 }}>⏭ 스킵</button>
          <button onClick={() => void ipc?.hint()} disabled={!running || solved || !!state?.hint}
            style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: running && !solved && !state?.hint ? "pointer" : "default", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", opacity: running && !solved && !state?.hint ? 1 : 0.5 }}>💡 힌트</button>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 12, alignItems: "center" }}>
        {/* 제시어 (호스트 전용) */}
        <div style={{ width: "100%", maxWidth: 520, padding: "10px 16px", borderRadius: 10, textAlign: "center",
          background: solved ? "rgba(52,211,153,0.1)" : "rgba(255,215,94,0.08)", border: `1px solid ${solved ? "rgba(52,211,153,0.4)" : "rgba(255,215,94,0.35)"}` }}>
          <span style={{ fontSize: 11, fontWeight: 800, color: "var(--text-muted)", letterSpacing: 1 }}>제시어 (나만 보임) </span>
          <span style={{ fontSize: 22, fontWeight: 900, color: solved ? "#34D399" : "#FFD75E" }}>
            {running ? (state?.currentWord ?? "…") : "시작을 눌러 출제"}
          </span>
          {solved && state?.solvedBy && <span style={{ fontSize: 12, color: "var(--text-muted)", marginLeft: 8 }}>→ {state.solvedBy} 정답</span>}
        </div>

        {/* 도구 */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
          {/* 색 팔레트 */}
          {PALETTE.map((c) => (
            <button key={c} onClick={() => { setColor(c); if (tool === "eraser") setTool("pen"); }}
              style={{ width: 24, height: 24, borderRadius: "50%", background: c, cursor: "pointer",
                border: tool !== "eraser" && color === c ? "3px solid var(--primary)" : "2px solid var(--border)" }} />
          ))}
          <span style={{ width: 1, height: 22, background: "var(--border)" }} />
          {/* 도구 선택 */}
          {TOOLS.map((t) => (
            <button key={t.id} onClick={() => setTool(t.id)} title={t.id}
              style={{ minWidth: 30, height: 28, padding: "0 6px", fontSize: 14, fontWeight: 700, borderRadius: 6, cursor: "pointer",
                background: tool === t.id ? "var(--primary)" : "var(--surface-2)", border: "1px solid var(--border)", color: tool === t.id ? "#000" : "var(--text-muted)" }}>{t.label}</button>
          ))}
          <input type="range" min={2} max={24} step={1} value={width} onChange={(e) => setWidth(Number(e.target.value))} style={{ width: 80 }} title="굵기" />
          <button onClick={handleClearAll}
            style={{ padding: "4px 10px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.3)", color: "#FF0050" }}>🗑 전체</button>
        </div>

        {/* 캔버스 */}
        <canvas ref={canvasRef} width={CW} height={CH}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}
          style={{ width: "100%", maxWidth: 520, aspectRatio: `${CW}/${CH}`, background: "#fff", borderRadius: 12, border: "1px solid var(--border)",
            cursor: running ? "crosshair" : "not-allowed", touchAction: "none", opacity: running ? 1 : 0.6 }} />

        {/* 리더보드 */}
        <div style={{ width: "100%", maxWidth: 520 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", marginBottom: 6 }}>리더보드 (맞힌 개수)</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {(state?.leaderboard ?? []).length === 0
              ? <div style={{ padding: 16, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>아직 정답자가 없습니다.</div>
              : (state?.leaderboard ?? []).map((e, i) => (
                  <div key={e.nickname + i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 12px", borderRadius: 8, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
                    <span style={{ fontSize: 15, minWidth: 26 }}>{["🥇", "🥈", "🥉"][i] ?? `${i + 1}`}</span>
                    <span style={{ flex: 1, fontSize: 14, fontWeight: 800, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.nickname}</span>
                    <span style={{ fontSize: 15, fontWeight: 900, color: "#FFD75E" }}>{e.count}</span>
                  </div>
                ))}
          </div>
        </div>

        {/* 오버레이 URL + 투명도 */}
        <div style={{ width: "100%", maxWidth: 520, padding: 12, borderRadius: 10, background: "rgba(0,242,234,0.04)", border: "1px solid rgba(0,242,234,0.15)" }}>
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
            <input type="range" min={0} max={1} step={0.01} value={bgOpacity} onChange={(e) => handleSetBgOpacity(parseFloat(e.target.value))} style={{ flex: 1, accentColor: "var(--primary)" }} />
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", minWidth: 38, textAlign: "right" }}>{Math.round(bgOpacity * 100)}%</span>
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", wordBreak: "break-all", fontFamily: "monospace" }}>{overlayUrl || "..."}</div>
        </div>
      </div>
    </div>
  );
}
