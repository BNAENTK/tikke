// 타이머 오버레이 — 여러 개 독립 관리 (각자 카운트다운/카운트업, 설정, URL)
import { create } from "zustand";

export type TimerMode = "countdown" | "countup";

// 선물 트리거 — 특정 선물이 오면 해당 액션 발동
export interface GiftRef { giftId: number; giftName: string; }
export interface TimerTriggers {
  add60000?: GiftRef;   // +1분 (타이머 미실행 시 자동 시작 포함)
  add180000?: GiftRef;  // +3분
  add300000?: GiftRef;  // +5분
}

export interface Timer {
  id: string;
  name: string;            // 관리용 이름
  title: string;           // 오버레이 표시 제목 (비우면 숨김)
  mode: TimerMode;
  isRunning: boolean;
  elapsedMs: number;       // countdown: 남은 시간 / countup: 경과 시간
  targetMs: number;        // countdown 현재 목표 (addTime으로 늘어날 수 있음)
  baseTargetMs: number;    // 사용자가 직접 설정한 목표 — reset() 기준값
  startedAt: number | null; // performance.now() 기준 시작 시각
  // 스타일 (타이머별 독립)
  fontSize: number;
  color: string;
  bgColor: string;
  bgOpacity: number;
  showMs: boolean;
  align: "left" | "center" | "right";
  triggers: TimerTriggers; // 선물 트리거
  hideWhenIdle: boolean;   // 미실행 시 오버레이 자동 숨김
  createdAt: number;
}

// 오버레이로 보내는 스냅샷 (id 포함 — 오버레이가 자기 id만 적용)
export type TimerSnapshot = Omit<Timer, "name" | "baseTargetMs" | "triggers" | "createdAt">;

export const DEFAULT_TIMER: Omit<Timer, "id" | "name" | "createdAt"> = {
  title: "",
  mode: "countdown",
  isRunning: false,
  elapsedMs: 5 * 60 * 1000,
  targetMs: 5 * 60 * 1000,
  baseTargetMs: 5 * 60 * 1000,
  startedAt: null,
  fontSize: 80,
  color: "#FFFFFF",
  bgColor: "#000000",
  bgOpacity: 0,
  showMs: false,
  align: "center",
  triggers: {},
  hideWhenIdle: false,
};

interface TimerStore {
  timers: Timer[];
  add: () => Timer;
  update: (id: string, patch: Partial<Timer>) => void;
  remove: (id: string) => void;
  setAll: (list: Timer[]) => void;
  start: (id: string) => void;
  stop: (id: string) => void;
  reset: (id: string) => void;
  setMode: (id: string, mode: TimerMode) => void;
  setTarget: (id: string, ms: number) => void;
  addTime: (id: string, ms: number) => void;
  tick: (id: string) => void;
  getSnapshot: (id: string) => TimerSnapshot | null;
}

export const useTimerStore = create<TimerStore>((set, get) => {
  const mapId = (id: string, fn: (t: Timer) => Timer): void =>
    set((s) => ({ timers: s.timers.map((t) => (t.id === id ? fn(t) : t)) }));

  return {
    timers: [],

    add: () => {
      const id = "timer_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const next: Timer = { id, name: `타이머 ${get().timers.length + 1}`, ...DEFAULT_TIMER, createdAt: Date.now() };
      set((s) => ({ timers: [...s.timers, next] }));
      return next;
    },

    update: (id, patch) => mapId(id, (t) => ({ ...t, ...patch })),

    remove: (id) => set((s) => ({ timers: s.timers.filter((t) => t.id !== id) })),

    setAll: (list) => set({ timers: list }),

    start: (id) => mapId(id, (t) => {
      if (t.isRunning) return t;
      const elapsedSoFar = t.mode === "countdown" ? t.targetMs - t.elapsedMs : t.elapsedMs;
      return { ...t, isRunning: true, startedAt: performance.now() - elapsedSoFar };
    }),

    stop: (id) => mapId(id, (t) => ({ ...t, isRunning: false, startedAt: null })),

    reset: (id) => mapId(id, (t) => {
      const base = t.mode === "countdown" ? t.baseTargetMs : 0;
      return { ...t, isRunning: false, elapsedMs: base, targetMs: t.mode === "countdown" ? base : t.targetMs, startedAt: null };
    }),

    setMode: (id, mode) => mapId(id, (t) => ({
      ...t, mode, isRunning: false, startedAt: null,
      elapsedMs: mode === "countdown" ? t.baseTargetMs : 0,
      targetMs: mode === "countdown" ? t.baseTargetMs : t.targetMs,
    })),

    setTarget: (id, ms) => mapId(id, (t) => ({
      ...t, targetMs: ms, baseTargetMs: ms,
      elapsedMs: t.mode === "countdown" ? ms : t.elapsedMs,
      isRunning: false, startedAt: null,
    })),

    addTime: (id, addMs) => mapId(id, (t) => (
      t.mode !== "countdown" ? t : { ...t, targetMs: t.targetMs + addMs, elapsedMs: t.elapsedMs + addMs }
    )),

    tick: (id) => mapId(id, (t) => {
      if (!t.isRunning || t.startedAt === null) return t;
      const elapsed = performance.now() - t.startedAt;
      if (t.mode === "countup") return { ...t, elapsedMs: elapsed };
      const remaining = Math.max(0, t.targetMs - elapsed);
      if (remaining === 0) return { ...t, elapsedMs: 0, isRunning: false, startedAt: null };
      return { ...t, elapsedMs: remaining };
    }),

    getSnapshot: (id) => {
      const t = get().timers.find((x) => x.id === id);
      if (!t) return null;
      const { name: _n, baseTargetMs: _b, createdAt: _c, triggers: _tr, ...snap } = t;
      void _n; void _b; void _c; void _tr;
      return snap;
    },
  };
});

export function formatTime(ms: number, showMs: boolean): string {
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const msStr = showMs ? "." + String(Math.floor((ms % 1000) / 10)).padStart(2, "0") : "";
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${msStr}`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${msStr}`;
}
