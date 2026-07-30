// 미니게임(합10 사과 / 컬러 매치) 공용 규칙 — 보드 생성·이동 검증·좌표 파싱
// 데스크탑 main, 렌더러, worker Durable Object가 모두 이 파일을 쓴다.
// 한 곳이라도 다르게 구현하면 "내 화면에선 지워졌는데 서버는 아니라고 함"이 되므로
// 반드시 순수 함수만 둔다 (DOM·Node API 금지 — worker에서 깨진다).

export type MiniGameKind = "apple" | "tiles";

/** 보드는 평면 배열이다 — WS로 자주 보내므로 중첩 배열보다 가볍다. 0 = 빈 칸. */
export interface MiniBoard {
  kind: MiniGameKind;
  rows: number;
  cols: number;
  cells: number[]; // apple: 1~9 숫자 / tiles: 1~N 색 인덱스
  seed: number;
}

export interface MoveResult {
  ok: boolean;
  removed: number[]; // 제거된 칸의 평면 인덱스
  gained: number;    // 획득 점수 (= 제거 개수)
  reason?: "out_of_range" | "not_empty" | "empty_cell" | "no_match" | "bad_sum";
}

// ── 보드 규격 ────────────────────────────────────────────────────────────────
// 채팅 모드는 시청자가 좌표를 타이핑하므로 열이 A~Q(17)를 넘지 않아야 한다.
// 앱에서 마우스로 하는 모드는 원본 크기를 그대로 쓴다.

export const APPLE_ROWS = 10;
export const APPLE_COLS = 17;

export const TILES_FULL = { rows: 20, cols: 30, tiles: 200 } as const;  // 앱 직접 플레이·룸 대전
export const TILES_CHAT = { rows: 10, cols: 17, tiles: 60 } as const;   // 채팅 좌표 모드
export const TILES_COLORS = 6;

// ── 시드 RNG ────────────────────────────────────────────────────────────────
// mulberry32 — 같은 시드는 항상 같은 보드를 만든다. 룸 대전에서 모든 참가자가
// 같은 보드를 받으려면 이 재현성이 전제다. Math.random을 쓰면 안 되는 이유.

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── 합10 사과 ───────────────────────────────────────────────────────────────

export function createAppleBoard(seed: number): MiniBoard {
  const rnd = mulberry32(seed);
  const cells = new Array<number>(APPLE_ROWS * APPLE_COLS);
  for (let i = 0; i < cells.length; i++) cells[i] = 1 + Math.floor(rnd() * 9);
  return { kind: "apple", rows: APPLE_ROWS, cols: APPLE_COLS, cells, seed };
}

/** 직사각형 안 숫자의 합. 제거된 칸(0)은 그대로 0으로 더해진다. */
export function appleRectSum(b: MiniBoard, r1: number, c1: number, r2: number, c2: number): number {
  let sum = 0;
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) sum += b.cells[r * b.cols + c];
  }
  return sum;
}

/** 합이 정확히 10이면 그 직사각형 안의 사과를 전부 제거한다. 보드를 직접 수정한다. */
export function applyAppleMove(b: MiniBoard, ar: number, ac: number, br: number, bc: number): MoveResult {
  const r1 = Math.min(ar, br), r2 = Math.max(ar, br);
  const c1 = Math.min(ac, bc), c2 = Math.max(ac, bc);
  if (r1 < 0 || c1 < 0 || r2 >= b.rows || c2 >= b.cols) {
    return { ok: false, removed: [], gained: 0, reason: "out_of_range" };
  }
  if (appleRectSum(b, r1, c1, r2, c2) !== 10) {
    return { ok: false, removed: [], gained: 0, reason: "bad_sum" };
  }
  const removed: number[] = [];
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const i = r * b.cols + c;
      if (b.cells[i] > 0) { b.cells[i] = 0; removed.push(i); }
    }
  }
  return { ok: true, removed, gained: removed.length };
}

// ── 컬러 매치 ───────────────────────────────────────────────────────────────

export function createTilesBoard(
  seed: number,
  spec: { rows: number; cols: number; tiles: number } = TILES_FULL,
  colors: number = TILES_COLORS,
): MiniBoard {
  const rnd = mulberry32(seed);
  const total = spec.rows * spec.cols;
  const cells = new Array<number>(total).fill(0);
  // 서로 다른 칸 tiles개를 고른다 — 거절 샘플링이면 마지막 몇 개에서 반복이 길어지므로
  // 인덱스를 섞어서 앞에서부터 잘라 쓴다.
  const idx = new Array<number>(total);
  for (let i = 0; i < total; i++) idx[i] = i;
  for (let i = total - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = idx[i]; idx[i] = idx[j]; idx[j] = t;
  }
  const n = Math.min(spec.tiles, total);
  for (let k = 0; k < n; k++) cells[idx[k]] = 1 + Math.floor(rnd() * colors);
  return { kind: "tiles", rows: spec.rows, cols: spec.cols, cells, seed };
}

/** 빈 칸에서 상/하/좌/우로 각각 처음 만나는 타일의 평면 인덱스. 없으면 -1. */
export function tilesFirstHits(b: MiniBoard, r: number, c: number): number[] {
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const hits: number[] = [];
  for (const [dr, dc] of dirs) {
    let rr = r + dr, cc = c + dc, found = -1;
    while (rr >= 0 && rr < b.rows && cc >= 0 && cc < b.cols) {
      const i = rr * b.cols + cc;
      if (b.cells[i] > 0) { found = i; break; }
      rr += dr; cc += dc;
    }
    hits.push(found);
  }
  return hits;
}

/**
 * 빈 칸을 찍으면 4방향 첫 타일을 본다. 같은 색이 2방향 이상에서 나오면 그 색 타일들이 사라진다.
 * 두 색이 동시에 2개씩 나오면 둘 다 제거한다 — 원본 설명이 색을 하나로 한정하지 않는다.
 */
export function applyTilesMove(b: MiniBoard, r: number, c: number): MoveResult {
  if (r < 0 || c < 0 || r >= b.rows || c >= b.cols) {
    return { ok: false, removed: [], gained: 0, reason: "out_of_range" };
  }
  if (b.cells[r * b.cols + c] > 0) {
    return { ok: false, removed: [], gained: 0, reason: "not_empty" };
  }
  const hits = tilesFirstHits(b, r, c).filter((i) => i >= 0);
  const byColor = new Map<number, number[]>();
  for (const i of hits) {
    const col = b.cells[i];
    const arr = byColor.get(col);
    if (arr) arr.push(i); else byColor.set(col, [i]);
  }
  const removed: number[] = [];
  byColor.forEach((list) => { if (list.length >= 2) removed.push(...list); });
  if (!removed.length) return { ok: false, removed: [], gained: 0, reason: "no_match" };
  for (const i of removed) b.cells[i] = 0;
  return { ok: true, removed, gained: removed.length };
}

// ── 좌표 ────────────────────────────────────────────────────────────────────
// 시청자가 채팅으로 치는 형식. 열은 글자(A~), 행은 1부터. "B3" / "b3" 둘 다 받는다.
// 열이 17개를 넘으면 두 글자(AA, AB...)가 되지만 채팅 모드 보드는 17열까지만 쓴다.

export function rcToCoord(r: number, c: number): string {
  let s = "";
  let n = c;
  do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return s + String(r + 1);
}

export function parseCoord(token: string, rows: number, cols: number): { r: number; c: number } | null {
  const m = /^([A-Za-z]{1,2})\s*(\d{1,2})$/.exec(String(token || "").trim());
  if (!m) return null;
  const letters = m[1].toUpperCase();
  let c = 0;
  for (let i = 0; i < letters.length; i++) c = c * 26 + (letters.charCodeAt(i) - 64);
  c -= 1;
  const r = parseInt(m[2], 10) - 1;
  if (!Number.isFinite(r) || r < 0 || r >= rows || c < 0 || c >= cols) return null;
  return { r, c };
}

/** 채팅 한 줄에서 좌표 토큰만 뽑는다. 명령 접두어(!사과 등)는 호출부가 이미 떼고 넘긴다. */
export function parseCoordList(rest: string, rows: number, cols: number): { r: number; c: number }[] {
  const out: { r: number; c: number }[] = [];
  for (const tok of String(rest || "").split(/[\s,~\-]+/)) {
    if (!tok) continue;
    const p = parseCoord(tok, rows, cols);
    if (p) out.push(p);
  }
  return out;
}

// ── 진행 상태 ───────────────────────────────────────────────────────────────

export function remainingTiles(b: MiniBoard): number {
  let n = 0;
  for (let i = 0; i < b.cells.length; i++) if (b.cells[i] > 0) n++;
  return n;
}

/** 합이 10이 되는 직사각형이 하나라도 남았는지 — 사과 게임 조기 종료 판정용. */
export function appleHasMove(b: MiniBoard): boolean {
  for (let r1 = 0; r1 < b.rows; r1++) {
    for (let c1 = 0; c1 < b.cols; c1++) {
      for (let r2 = r1; r2 < b.rows; r2++) {
        let sum = 0;
        for (let c2 = c1; c2 < b.cols; c2++) {
          sum = appleRectSum(b, r1, c1, r2, c2);
          if (sum === 10) return true;
          if (sum > 10 && r1 === r2) break; // 한 줄짜리는 합이 넘어가면 더 볼 필요 없다
        }
      }
    }
  }
  return false;
}
