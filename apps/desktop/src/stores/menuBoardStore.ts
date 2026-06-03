// 메뉴판 설정 스토어 — 선물 트리거 그리드 관리
import { create } from "zustand";
import { LATIN_FONTS, KOREAN_FONTS, buildFontFamily } from "../config/fonts";

function newId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export interface MenuCell {
  id: string;
  col: number;
  row: number;
  title: string;
  titleEn?: string;   // 영어 버전 제목 (뒤집기 기능)
  backgroundColor: string;
  textColor: string;
  fontSize: number;
  fontWeight: number;
  lineHeight?: number;
  giftId?: number;
  giftName?: string;
  giftImageUrl?: string;
}

export interface MenuBoard {
  id: string;
  name: string;
  rows: number;
  cols: number;
  cellSize: number;
  gapX: number; // 가로(열) 간격
  gapY: number; // 세로(행) 간격
  fontFamily: string;
  imgSize: number; // 이미지 절대 크기 (px) — 셀 크기와 독립
  cellBorderRadius: number; // 셀 모서리 반경 (0=직각, 기본 12)
  strokeWidth: number; // 텍스트 외곽선 두께 (0-8)
  shadowBlur: number;  // 텍스트 그림자 블러 (0-24)
  shadowColor: string; // 외곽선·그림자 색상
  textImgGap: number;  // 폰트↔이미지 간격 (px)
  flipEnabled?: boolean;      // 한/영 뒤집기 활성화
  flipIntervalMs?: number;    // 각 언어 표시 시간 (ms)
  overlayScale?: number;      // TikTok LIVE Studio 오버레이 화면 배율 (1=기본, 1.5/2 등)
  cells: MenuCell[];
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_CELL_STYLE = {
  backgroundColor: "transparent",
  textColor: "#FFFFFF",
  fontSize: 14,
  fontWeight: 700 as const,
};

// 영어 폰트 + 한글 폰트 조합으로 전체 옵션 생성
export const FONT_OPTIONS: { label: string; value: string }[] = [
  { label: "기본 (맑은 고딕)", value: '"Malgun Gothic","Apple SD Gothic Neo",sans-serif' },
  // 영어 효과 폰트 (한글 fallback: Pretendard)
  ...LATIN_FONTS.filter(f => f.value).map(f => ({
    label: `${f.label} + Pretendard`,
    value: buildFontFamily(f.value, "Pretendard"),
  })),
  // 한글 폰트
  ...KOREAN_FONTS.filter(f => f.value).map(f => ({
    label: f.label,
    value: `"${f.value}",sans-serif`,
  })),
  { label: "등폭", value: "monospace" },
];

export const DEFAULT_BOARD: Omit<MenuBoard, "id" | "name" | "createdAt" | "updatedAt"> = {
  rows: 3,
  cols: 4,
  cellSize: 120,
  gapX: 8,
  gapY: 8,
  fontFamily: '"Malgun Gothic","Apple SD Gothic Neo",sans-serif',
  imgSize: 62,
  cellBorderRadius: 12,
  strokeWidth: 0,
  shadowBlur: 4,
  shadowColor: "#000000",
  textImgGap: 4,
  cells: [],
};

interface MenuBoardStore {
  boards: MenuBoard[];
  activeId: string | null;
  activatedCells: Set<number>; // giftId set — flash 상태
  grayscale: boolean; // 미리보기 흑백 모드

  addBoard: () => MenuBoard;
  updateBoard: (board: MenuBoard) => void;
  removeBoard: (id: string) => void;
  setActive: (id: string | null) => void;
  getActive: () => MenuBoard | null;
  upsertCell: (boardId: string, cell: MenuCell) => void;
  removeCell: (boardId: string, cellId: string) => void;
  activateGift: (giftId: number) => void;
  setGrayscale: (v: boolean) => void;
  applyColorToAll: (boardId: string, field: "backgroundColor" | "textColor", color: string) => void;
  applyFontSizeToAll: (boardId: string, fontSize: number) => void;
  applyFontWeightToAll: (boardId: string, fontWeight: number) => void;
  swapCells: (boardId: string, src: { row: number; col: number }, dst: { row: number; col: number }) => void;
}

export const useMenuBoardStore = create<MenuBoardStore>((set, get) => ({
  boards: [],
  activeId: null,
  activatedCells: new Set(),
  grayscale: false,

  addBoard: () => {
    const now = new Date().toISOString();
    const board: MenuBoard = {
      id: newId(),
      name: `메뉴판 세트 ${get().boards.length + 1}`,
      ...DEFAULT_BOARD,
      createdAt: now,
      updatedAt: now,
    };
    set((s) => ({ boards: [...s.boards, board], activeId: board.id }));
    return board;
  },

  updateBoard: (board) =>
    set((s) => ({
      boards: s.boards.map((b) =>
        b.id === board.id ? { ...board, updatedAt: new Date().toISOString() } : b
      ),
    })),

  removeBoard: (id) =>
    set((s) => {
      const next = s.boards.filter((b) => b.id !== id);
      return {
        boards: next,
        activeId: s.activeId === id ? (next[0]?.id ?? null) : s.activeId,
      };
    }),

  setActive: (id) => set({ activeId: id }),

  getActive: () => {
    const s = get();
    return s.boards.find((b) => b.id === s.activeId) ?? null;
  },

  upsertCell: (boardId, cell) =>
    set((s) => ({
      boards: s.boards.map((b) => {
        if (b.id !== boardId) return b;
        const exists = b.cells.some((c) => c.id === cell.id);
        return {
          ...b,
          cells: exists ? b.cells.map((c) => (c.id === cell.id ? cell : c)) : [...b.cells, cell],
          updatedAt: new Date().toISOString(),
        };
      }),
    })),

  removeCell: (boardId, cellId) =>
    set((s) => ({
      boards: s.boards.map((b) =>
        b.id !== boardId ? b : {
          ...b,
          cells: b.cells.filter((c) => c.id !== cellId),
          updatedAt: new Date().toISOString(),
        }
      ),
    })),

  activateGift: (giftId) => {
    set((s) => {
      const next = new Set(s.activatedCells);
      next.add(giftId);
      return { activatedCells: next };
    });
    setTimeout(() => {
      set((s) => {
        const next = new Set(s.activatedCells);
        next.delete(giftId);
        return { activatedCells: next };
      });
    }, 1500);
  },

  setGrayscale: (v) => set({ grayscale: v }),

  applyColorToAll: (boardId, field, color) =>
    set((s) => ({
      boards: s.boards.map((b) =>
        b.id !== boardId ? b : {
          ...b,
          cells: b.cells.map((c) => ({ ...c, [field]: color })),
          updatedAt: new Date().toISOString(),
        }
      ),
    })),

  applyFontSizeToAll: (boardId, fontSize) =>
    set((s) => ({
      boards: s.boards.map((b) =>
        b.id !== boardId ? b : {
          ...b,
          cells: b.cells.map((c) => ({ ...c, fontSize })),
          updatedAt: new Date().toISOString(),
        }
      ),
    })),

  applyFontWeightToAll: (boardId, fontWeight) =>
    set((s) => ({
      boards: s.boards.map((b) =>
        b.id !== boardId ? b : {
          ...b,
          cells: b.cells.map((c) => ({ ...c, fontWeight })),
          updatedAt: new Date().toISOString(),
        }
      ),
    })),

  swapCells: (boardId, src, dst) =>
    set((s) => ({
      boards: s.boards.map((b) => {
        if (b.id !== boardId) return b;
        const srcCell = b.cells.find((c) => c.row === src.row && c.col === src.col);
        const dstCell = b.cells.find((c) => c.row === dst.row && c.col === dst.col);
        const updated = b.cells.map((c) => {
          if (c.row === src.row && c.col === src.col) return { ...c, row: dst.row, col: dst.col };
          if (c.row === dst.row && c.col === dst.col) return { ...c, row: src.row, col: src.col };
          return c;
        });
        if (!srcCell && !dstCell) return b;
        if (srcCell && !dstCell) return { ...b, cells: updated, updatedAt: new Date().toISOString() };
        return { ...b, cells: updated, updatedAt: new Date().toISOString() };
      }),
    })),
}));
