// 사과게임 플레이 보드 팝업 창 — 드래그로 합 10을 묶어 제거. 창 크기에 맞춰 셀이 자동 확대된다.
import React, { useState, useEffect, useCallback, useRef } from "react";

interface ScoreEntry { nickname: string; count: number }
interface GiftHelp { nickname: string; sec: number; giftName: string }
interface GiftRule { giftId: number; giftName: string; giftImageUrl?: string; sec: number }
interface FruitBoxState {
  running: boolean; cols: number; rows: number; grid: string[];
  endsAt: number; serverNow: number;
  cleared: number; remaining: number;
  leaderboard: ScoreEntry[]; giftHelps: GiftHelp[]; giftRules: GiftRule[];
}
interface FruitBoxIpc {
  getState: () => Promise<FruitBoxState>;
  hostPick: (text: string) => Promise<{ ok: boolean }>;
  start: () => Promise<{ ok: boolean }>;
  stop: () => Promise<{ ok: boolean }>;
  reshuffle: () => Promise<{ ok: boolean }>;
}
type Win = {
  tikke?: {
    fruitBox?: FruitBoxIpc;
    live?: {
      getStatus: () => Promise<{ status?: string }>;
      onStatus: (cb: (p: { status?: string }) => void) => () => void;
    };
  };
};

const COL_LETTERS = "ABCDEFGHIJKLMNOPQ";
const LABEL = 20;   // 좌표 라벨 칸
const GAP = 3;
const PAD = 16;

export function FruitBoxPip(): React.ReactElement {
  const ipc = (window as unknown as Win).tikke?.fruitBox ?? null;
  const [state, setState] = useState<FruitBoxState | null>(null);
  const [drag, setDrag] = useState<{ r1: number; c1: number; r2: number; c2: number } | null>(null);
  const dragRef = useRef<typeof drag>(null);
  useEffect(() => { dragRef.current = drag; }, [drag]);

  // 창 크기에 맞춰 셀 크기 계산 — 보드가 항상 창을 가득 채운다
  const [box, setBox] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const onResize = (): void => setBox({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!ipc) return;
    const tick = (): void => { ipc.getState().then(setState).catch(() => {}); };
    tick();
    const h = setInterval(tick, 1000);
    return () => clearInterval(h);
  }, [ipc]);

  // 라이브 연결 상태 — 팝업은 App.tsx 초기화를 안 거치므로 직접 구독한다
  const [liveConnected, setLiveConnected] = useState(false);
  useEffect(() => {
    const live = (window as unknown as Win).tikke?.live;
    if (!live) return;
    live.getStatus().then((s) => setLiveConnected(s?.status === "connected")).catch(() => {});
    return live.onStatus((p) => setLiveConnected(p?.status === "connected"));
  }, []);

  const refresh = useCallback((): void => { void ipc?.getState().then(setState).catch(() => {}); }, [ipc]);

  const cols = state?.cols ?? 17;
  const rows = state?.rows ?? 10;
  const running = state?.running ?? false;
  const leftSec = state ? Math.max(0, Math.ceil((state.endsAt - state.serverNow) / 1000)) : 0;

  // 가로/세로 중 더 빡빡한 쪽에 맞춘다 (헤더 44px + 하단 정보 76px)
  const cell = Math.max(16, Math.floor(Math.min(
    (box.w - PAD * 2 - LABEL - GAP * cols) / cols,
    (box.h - PAD * 2 - LABEL - GAP * rows - 120) / rows,
  )));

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

  // 보드 밖에서 마우스를 떼도 드래그가 끝나야 한다
  useEffect(() => {
    const onUp = (): void => {
      const d = dragRef.current;
      setDrag(null);
      if (!d || !ipc) return;
      const r1 = Math.min(d.r1, d.r2), r2 = Math.max(d.r1, d.r2);
      const c1 = Math.min(d.c1, d.c2), c2 = Math.max(d.c1, d.c2);
      void ipc.hostPick(`${COL_LETTERS[c1]}${r1 + 1} ${COL_LETTERS[c2]}${r2 + 1}`).then((r) => {
        if (r.ok) void ipc.getState().then(setState).catch(() => {});
      });
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, [ipc]);

  const selColor = dragSum === 10 ? "#34D399" : dragSum > 10 ? "#FF0050" : "#00F2EA";
  const gridCols = `${LABEL}px repeat(${cols}, ${cell}px)`;

  return (
    <div style={{ height: "100vh", background: "var(--bg, #0b0b14)", color: "var(--text, #fff)", padding: PAD, display: "flex", flexDirection: "column", gap: 8, userSelect: "none", overflow: "hidden" }}>
      {/* 상태 줄 — 오버레이와 같은 정보 + 게임 제어 */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, fontWeight: 900, color: "#0b0b14", background: "linear-gradient(90deg,#00F2EA,#7cf5ef)", padding: "3px 12px", borderRadius: 999 }}>
          🍎 합 10 만들기
        </span>
        <span style={{ fontSize: 20, fontWeight: 900, minWidth: 78, color: running && leftSec <= 10 ? "#FF4D6D" : "#fff" }}>
          {running ? `${String(Math.floor(leftSec / 60)).padStart(2, "0")}:${String(leftSec % 60).padStart(2, "0")}` : "--:--"}
        </span>
        <span style={{ fontSize: 13, fontWeight: 700, color: "#FFE14D" }}>{state?.cleared ?? 0}개 제거</span>
        <span style={{ fontSize: 12, color: "#94A3B8" }}>남은 {state?.remaining ?? 0}</span>
        {rect && <span style={{ fontSize: 15, fontWeight: 900, color: selColor }}>합 {dragSum}</span>}

        <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
          {!running
            ? <button onClick={() => { if (liveConnected) void ipc?.start().then(refresh); }} disabled={!liveConnected}
                title={liveConnected ? undefined : "틱톡 라이브에 연결되어야 시작할 수 있습니다"}
                style={{ padding: "5px 16px", fontSize: 12, fontWeight: 800, borderRadius: 6,
                  cursor: liveConnected ? "pointer" : "not-allowed", opacity: liveConnected ? 1 : 0.45,
                  background: "rgba(0,242,234,0.14)", border: "1px solid rgba(0,242,234,0.4)", color: "#00F2EA" }}>
                ▶ 시작
              </button>
            : <>
                <button onClick={() => void ipc?.reshuffle().then(refresh)}
                  style={{ padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer",
                    background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.16)", color: "#CBD5E1" }}>
                  새 판
                </button>
                <button onClick={() => void ipc?.stop().then(refresh)}
                  style={{ padding: "5px 14px", fontSize: 12, fontWeight: 800, borderRadius: 6, cursor: "pointer",
                    background: "rgba(255,0,80,0.14)", border: "1px solid rgba(255,0,80,0.4)", color: "#FF0050" }}>
                  정지
                </button>
              </>}
        </div>
      </div>

      {/* 보드 */}
      {state?.grid?.length ? (
        <div style={{ position: "relative", display: "inline-flex", flexDirection: "column", gap: GAP, fontFamily: "monospace" }}>
          <div style={{ display: "grid", gridTemplateColumns: gridCols, gap: GAP }}>
            <span style={{ height: LABEL }} />
            {Array.from({ length: cols }, (_, i) => (
              <span key={i} style={{ fontSize: Math.min(13, cell * 0.42), color: "#00F2EA", textAlign: "center", fontWeight: 700, height: LABEL, lineHeight: `${LABEL}px` }}>{COL_LETTERS[i]}</span>
            ))}
          </div>
          {state.grid.map((line, r) => (
            <div key={r} style={{ display: "grid", gridTemplateColumns: gridCols, gap: GAP }}>
              <span style={{ fontSize: Math.min(13, cell * 0.42), color: "#00F2EA", textAlign: "center", fontWeight: 700, lineHeight: `${cell}px` }}>{r + 1}</span>
              {Array.from({ length: cols }, (_, c) => {
                const v = Number(line[c] ?? "0");
                const sel = inRect(r, c);
                return (
                  <span key={c}
                    className={v > 0 ? "mg-apple" : undefined}
                    onMouseDown={(e) => { if (!running) return; e.preventDefault(); setDrag({ r1: r, c1: c, r2: r, c2: c }); }}
                    onMouseEnter={() => { if (dragRef.current) setDrag((d) => d && { ...d, r2: r, c2: c }); }}
                    style={{
                      height: cell, display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: Math.max(11, Math.floor(cell * 0.5)), fontWeight: 700,
                      cursor: running ? "crosshair" : "default",
                      color: v > 0 ? "#fff" : "transparent",
                      filter: sel ? "brightness(1.3)" : "none",
                      ...(v > 0 ? {} : { borderRadius: Math.max(4, cell * 0.18), background: "rgba(255,255,255,0.05)" }),
                    }}>{v > 0 ? <span>{v}</span> : ""}</span>
                );
              })}
            </div>
          ))}
          {/* 드래그 선택 박스 */}
          {rect && (
            <div style={{
              position: "absolute", pointerEvents: "none", zIndex: 1,
              left: LABEL + GAP + rect.c1 * (cell + GAP) - 2,
              top: LABEL + GAP + rect.r1 * (cell + GAP) - 2,
              width: (rect.c2 - rect.c1 + 1) * (cell + GAP) + 2,
              height: (rect.r2 - rect.r1 + 1) * (cell + GAP) + 2,
              border: `2px solid ${selColor}`, borderRadius: 6,
              background: dragSum === 10 ? "rgba(52,211,153,0.14)" : dragSum > 10 ? "rgba(255,0,80,0.10)" : "rgba(0,242,234,0.08)",
              boxShadow: `0 0 10px ${selColor}80`,
            }} />
          )}
        </div>
      ) : (
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#64748B", fontSize: 13 }}>
          보드를 불러오는 중…
        </div>
      )}

      {/* 하단 — 오버레이와 같은 리더보드 / 선물 효과 / 선물 시간 규칙 */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", flexShrink: 0, marginTop: "auto" }}>
        {(state?.leaderboard ?? []).map((e, i) => (
          <span key={`lb${i}`} style={badge}>
            <span>{["🥇", "🥈", "🥉"][i] ?? ""}</span>
            <span style={nameStyle}>{e.nickname}</span>
            <span style={{ color: "#FFE14D", fontWeight: 900 }}>{e.count}</span>
          </span>
        ))}
        {(state?.giftHelps ?? []).map((g, i) => (
          <span key={`gh${i}`} style={badge}>
            🎁<span style={nameStyle}>{g.nickname}</span>
            <span style={{ color: g.sec < 0 ? "#FF4D6D" : "#FFE14D", fontWeight: 900 }}>{g.sec >= 0 ? `+${g.sec}` : g.sec}초</span>
          </span>
        ))}
        {(state?.giftRules ?? []).map((r) => (
          <span key={`gr${r.giftId}`} style={{ ...badge, opacity: 0.75 }}>
            {r.giftImageUrl
              ? <img src={r.giftImageUrl} alt="" style={{ width: 16, height: 16, objectFit: "contain" }}
                  onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
              : <span>🎁</span>}
            <span style={nameStyle}>{r.giftName || `#${r.giftId}`}</span>
            <span style={{ color: r.sec < 0 ? "#FF4D6D" : "#FFE14D", fontWeight: 900 }}>{r.sec >= 0 ? `+${r.sec}` : r.sec}초</span>
            <span style={{ fontSize: 10, opacity: 0.6 }}>/개</span>
          </span>
        ))}
      </div>
    </div>
  );
}

const badge: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 5,
  padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700,
  background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", color: "#E2E8F0",
};
const nameStyle: React.CSSProperties = {
  maxWidth: 120, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
};
