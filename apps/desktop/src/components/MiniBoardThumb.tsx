// 리더보드용 보드 미니어처 — 남은 칸 비트마스크를 점 격자로 그린다 (상대 진행 상황을 한눈에)
import React from "react";

/** 서버가 보낸 base64 비트마스크를 0/1 배열로 편다. 비트 순서는 GameRoom.maskOf와 같아야 한다. */
export function decodeMask(mask: string, len: number): Uint8Array {
  const out = new Uint8Array(len);
  if (!mask) return out;
  let bin = "";
  try { bin = atob(mask); } catch { return out; }
  for (let i = 0; i < len; i++) {
    const byte = bin.charCodeAt(i >> 3);
    if (!Number.isNaN(byte)) out[i] = (byte >> (i & 7)) & 1;
  }
  return out;
}

export function MiniBoardThumb({ mask, rows, cols, width = 220, color = "#E8382B" }: {
  mask: string; rows: number; cols: number; width?: number; color?: string;
}): React.ReactElement {
  const bits = decodeMask(mask, rows * cols);
  const gap = cols > 20 ? 1 : 2;
  const dot = Math.max(2, (width - gap * (cols - 1)) / cols);
  return (
    <div style={{
      display: "grid",
      gridTemplateColumns: `repeat(${cols}, ${dot}px)`,
      gap, width, lineHeight: 0,
    }}>
      {Array.from({ length: rows * cols }, (_, i) => (
        <span key={i} style={{
          width: dot, height: dot, borderRadius: "50%",
          background: bits[i] ? color : "transparent",
        }} />
      ))}
    </div>
  );
}
