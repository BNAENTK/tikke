// 미니게임 보드 렌더 + 입력 — 본 화면과 팝업이 같은 코드를 쓴다 (조작 규칙이 갈리면 둘 중 하나가 반드시 틀어진다)
// 사과는 드래그로 사각형, 컬러는 빈 칸 클릭. 지우는 판단은 서버가 하므로 여기서는 좌표만 올린다.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

export const BOARD_COLORS = {
  boardBg: "#E9F5DC",
  boardGrid: "#D5E8C0",
  apple: "#E8382B",
  dim: "#9CA3AF",
  ok: "#2F9E44",
};
const TILE_COLORS = ["", "#E8382B", "#F2B705", "#3BA3E0", "#5BB85B", "#A46BD8", "#F2793D"];

export interface BoardData { cells: number[]; rows: number; cols: number }

export function GameBoard({ kind, board, playing, cellPx, onMove, emptyText }: {
  kind: "apple" | "tiles";
  board: BoardData | null;
  playing: boolean;
  cellPx: number;
  onMove: (r: number, c: number, r2?: number, c2?: number) => void;
  emptyText: string;
}): React.ReactElement {
  const [drag, setDrag] = useState<{ r: number; c: number; r2: number; c2: number } | null>(null);
  const dragging = useRef(false);

  const cellAt = useCallback((r: number, c: number): number => (
    board ? board.cells[r * board.cols + c] : 0
  ), [board]);

  const dragSum = useMemo(() => {
    if (kind !== "apple" || !drag || !board) return 0;
    let s = 0;
    for (let r = Math.min(drag.r, drag.r2); r <= Math.max(drag.r, drag.r2); r++) {
      for (let c = Math.min(drag.c, drag.c2); c <= Math.max(drag.c, drag.c2); c++) s += cellAt(r, c);
    }
    return s;
  }, [drag, kind, board, cellAt]);

  function onCellDown(r: number, c: number): void {
    if (!playing) return;
    if (kind === "tiles") { onMove(r, c); return; }
    dragging.current = true;
    setDrag({ r, c, r2: r, c2: c });
  }
  function onCellEnter(r: number, c: number): void {
    if (!dragging.current || kind !== "apple") return;
    setDrag((d) => (d ? { ...d, r2: r, c2: c } : d));
  }

  useEffect(() => {
    // 보드 밖에서 손을 떼도 드래그가 끝나야 한다 — 창 전체에서 받는다
    function up(): void {
      if (!dragging.current) return;
      dragging.current = false;
      setDrag((d) => {
        if (d) onMove(Math.min(d.r, d.r2), Math.min(d.c, d.c2), Math.max(d.r, d.r2), Math.max(d.c, d.c2));
        return null;
      });
    }
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, [onMove]);

  const inDrag = (r: number, c: number): boolean => !!drag
    && r >= Math.min(drag.r, drag.r2) && r <= Math.max(drag.r, drag.r2)
    && c >= Math.min(drag.c, drag.c2) && c <= Math.max(drag.c, drag.c2);

  return (
    <div className="mg-board-bg" style={{ borderRadius: 12, padding: 16, alignSelf: "flex-start" }}>
      {board ? (
        <div style={{
          userSelect: "none", display: "grid",
          gridTemplateColumns: `repeat(${board.cols}, ${cellPx}px)`,
          // 사과 꼭지가 칸 위로 튀어나오므로 세로 간격을 더 준다
          columnGap: Math.max(2, Math.round(cellPx * 0.1)),
          rowGap: kind === "apple" ? Math.max(5, Math.round(cellPx * 0.24)) : Math.max(2, Math.round(cellPx * 0.1)),
        }}>
          {Array.from({ length: board.rows * board.cols }, (_, i) => {
            const r = Math.floor(i / board.cols), c = i % board.cols;
            const v = board.cells[i];
            const sel = inDrag(r, c);
            const filled = v > 0;
            return (
              <div key={i}
                className={filled ? (kind === "apple" ? "mg-apple" : "mg-tile") : undefined}
                onMouseDown={() => onCellDown(r, c)}
                onMouseEnter={() => onCellEnter(r, c)}
                style={{
                  width: cellPx, height: cellPx,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: cellPx * 0.5, fontWeight: 800, color: "#fff",
                  cursor: playing ? "pointer" : "default",
                  ...(filled
                    ? (kind === "apple" ? {} : { background: TILE_COLORS[v] ?? "#888" })
                    : { background: sel ? "rgba(232,56,43,0.18)" : "transparent", borderRadius: 6 }),
                  outline: sel ? "2px solid #E8382B" : "none",
                }}>
                {kind === "apple" && filled ? <span>{v}</span> : ""}
              </div>
            );
          })}
        </div>
      ) : (
        <p style={{ fontSize: 13, color: BOARD_COLORS.dim, padding: 30 }}>{emptyText}</p>
      )}
      {kind === "apple" && drag && (
        <div style={{ marginTop: 10, fontSize: 14, fontWeight: 800, color: dragSum === 10 ? BOARD_COLORS.ok : BOARD_COLORS.dim }}>
          합계 {dragSum}{dragSum === 10 ? " ✓" : ""}
        </div>
      )}
    </div>
  );
}
