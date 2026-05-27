// 사용자 정의 텍스트 자막 (롤/고정) 관리 store
import { create } from "zustand";

export type SubtitleMode = "static" | "scroll";
export type SubtitleDir = "left" | "right" | "up" | "down";
export type SubtitleAnimStyle = "none" | "wave" | "bounce" | "spin" | "flip" | "scaleRotate" | "glitch";
export type SubtitleAnimSpeed = "slow" | "normal" | "fast";

export interface Subtitle {
  id: string;
  name: string;       // 자막 이름 (관리용)
  text: string;
  mode: SubtitleMode;
  direction: SubtitleDir;
  speed: number;       // 1~500 px/sec
  font: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  color: string;       // hex (# 포함)
  bg: string;          // hex (#) or "" for transparent
  bgOpacity: number;   // 0~1
  padding: number;     // px
  align: "left" | "center" | "right";
  strokeWidth: number;
  strokeColor: string;
  shadow: boolean;
  animStyle: SubtitleAnimStyle;  // 글자별 GSAP 애니메이션 (static 모드에서만)
  animSpeed: SubtitleAnimSpeed;  // 애니메이션 속도
  createdAt: number;
}

export const DEFAULT_SUBTITLE: Omit<Subtitle, "id" | "name" | "createdAt"> = {
  text: "여기에 자막 텍스트를 입력하세요",
  mode: "scroll",
  direction: "left",
  speed: 80,
  font: 'system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif',
  fontSize: 48,
  bold: true,
  italic: false,
  color: "#ffffff",
  bg: "",
  bgOpacity: 1,
  padding: 16,
  align: "center",
  strokeWidth: 0,
  strokeColor: "#000000",
  shadow: false,
  animStyle: "none",
  animSpeed: "normal",
};

interface SubtitleStore {
  subtitles: Subtitle[];
  add: () => Subtitle;
  update: (id: string, patch: Partial<Subtitle>) => void;
  remove: (id: string) => void;
  setAll: (list: Subtitle[]) => void;
}

export const useSubtitleStore = create<SubtitleStore>((set, get) => ({
  subtitles: [],
  add: () => {
    const id = "sub_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const next: Subtitle = {
      id,
      name: `자막 ${get().subtitles.length + 1}`,
      ...DEFAULT_SUBTITLE,
      createdAt: Date.now(),
    };
    set((s) => ({ subtitles: [...s.subtitles, next] }));
    return next;
  },
  update: (id, patch) =>
    set((s) => ({ subtitles: s.subtitles.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
  remove: (id) =>
    set((s) => ({ subtitles: s.subtitles.filter((x) => x.id !== id) })),
  setAll: (list) => set({ subtitles: list }),
}));
