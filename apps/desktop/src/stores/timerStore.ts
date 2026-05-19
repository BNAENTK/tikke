// 타이머 오버레이 상태 관리
import { create } from "zustand";

export type TimerMode = "countdown" | "countup";

export interface TimerState {
  mode: TimerMode;
  isRunning: boolean;
  elapsedMs: number;       // countup: 경과 시간 / countdown: 남은 시간
  targetMs: number;        // countdown 목표 시간 (ms)
  startedAt: number | null; // performance.now() 기준 시작 시각
  // 스타일
  fontSize: number;
  color: string;
  bgColor: string;
  bgOpacity: number;
  showMs: boolean;
  align: "left" | "center" | "right";
}

interface TimerStore extends TimerState {
  start: () => void;
  stop: () => void;
  reset: () => void;
  setMode: (mode: TimerMode) => void;
  setTarget: (ms: number) => void;
  addTime: (ms: number) => void;
  tick: () => void;
  setStyle: (patch: Partial<Pick<TimerState, "fontSize" | "color" | "bgColor" | "bgOpacity" | "showMs" | "align">>) => void;
  getSnapshot: () => TimerState;
}

export const useTimerStore = create<TimerStore>((set, get) => ({
  mode: "countdown",
  isRunning: false,
  elapsedMs: 0,
  targetMs: 5 * 60 * 1000, // 기본 5분
  startedAt: null,
  fontSize: 80,
  color: "#FFFFFF",
  bgColor: "#000000",
  bgOpacity: 0,
  showMs: false,
  align: "center",

  start: () => {
    const s = get();
    if (s.isRunning) return;
    // countdown: elapsedMs = 남은 시간, 경과시간 = targetMs - remaining
    // countup:   elapsedMs = 경과 시간
    const elapsedSoFar = s.mode === "countdown" ? s.targetMs - s.elapsedMs : s.elapsedMs;
    set({ isRunning: true, startedAt: performance.now() - elapsedSoFar });
  },

  stop: () => set({ isRunning: false, startedAt: null }),

  reset: () => {
    const s = get();
    set({ isRunning: false, elapsedMs: s.mode === "countdown" ? s.targetMs : 0, startedAt: null });
  },

  setMode: (mode) => {
    const s = get();
    set({ mode, isRunning: false, elapsedMs: mode === "countdown" ? s.targetMs : 0, startedAt: null });
  },

  setTarget: (ms) => {
    const s = get();
    set({ targetMs: ms, elapsedMs: s.mode === "countdown" ? ms : s.elapsedMs, isRunning: false, startedAt: null });
  },

  // 카운트다운 실행 중 시간 추가 — targetMs 늘리면 startedAt 유지만으로 남은시간 자동 증가
  addTime: (addMs) => {
    const s = get();
    if (s.mode !== "countdown") return;
    set({ targetMs: s.targetMs + addMs, elapsedMs: s.elapsedMs + addMs });
  },

  tick: () => {
    const s = get();
    if (!s.isRunning || s.startedAt === null) return;
    const elapsed = performance.now() - s.startedAt;
    if (s.mode === "countup") {
      set({ elapsedMs: elapsed });
    } else {
      const remaining = Math.max(0, s.targetMs - elapsed);
      if (remaining === 0) {
        set({ elapsedMs: 0, isRunning: false, startedAt: null });
      } else {
        set({ elapsedMs: remaining });
      }
    }
  },

  setStyle: (patch) => set(patch),

  getSnapshot: () => {
    const { mode, isRunning, elapsedMs, targetMs, startedAt, fontSize, color, bgColor, bgOpacity, showMs, align } = get();
    return { mode, isRunning, elapsedMs, targetMs, startedAt, fontSize, color, bgColor, bgOpacity, showMs, align };
  },
}));

export function formatTime(ms: number, showMs: boolean): string {
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const msStr = showMs ? "." + String(Math.floor((ms % 1000) / 10)).padStart(2, "0") : "";
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${msStr}`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${msStr}`;
}
