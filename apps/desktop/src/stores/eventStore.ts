// 이벤트 스토어 — 라이브 이벤트 누적 (가상화 호환 위해 cap 상향)
import { create } from "zustand";
import type { TikkeEvent } from "@tikke/shared";

interface EventStore {
  events: TikkeEvent[];
  addEvent: (event: TikkeEvent) => void;
  clearEvents: () => void;
}

const MAX_EVENTS = 10000; // 12시간 라이브 충분. 메모리 ~2MB

export const useEventStore = create<EventStore>((set) => ({
  events: [],
  addEvent: (event) =>
    set((state) => {
      const next = state.events.length >= MAX_EVENTS
        ? [...state.events.slice(state.events.length - MAX_EVENTS + 1), event]
        : [...state.events, event];
      return { events: next };
    }),
  clearEvents: () => set({ events: [] }),
}));
