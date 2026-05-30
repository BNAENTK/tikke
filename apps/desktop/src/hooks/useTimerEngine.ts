// 타이머 전역 엔진 — 페이지 안 떠 있어도 동작. 실행중 타이머 tick+broadcast + 선물 트리거 발동.
import { useEffect } from "react";
import { useTimerStore } from "../stores/timerStore";
import type { TikkeEvent } from "@tikke/shared";

type EngineWindow = {
  tikke?: {
    overlay?: { send: (msg: unknown) => Promise<unknown> };
    events?: { onEvent: (cb: (e: TikkeEvent) => void) => () => void };
  };
};

// 실행 중/변경된 모든 타이머 스냅샷을 각각 broadcast (오버레이는 자기 id만 적용)
export function syncAllTimers(): void {
  const tikke = (window as unknown as EngineWindow).tikke;
  const st = useTimerStore.getState();
  for (const t of st.timers) {
    const snap = st.getSnapshot(t.id);
    if (snap) void tikke?.overlay?.send({ type: "timer_sync", payload: snap });
  }
}

const ADD_KEYS = [
  ["add60000", 60000],
  ["add180000", 180000],
  ["add300000", 300000],
] as const;

// 선물 도착 → 트리거 발동: 정지 상태 + start 트리거 선물이면 시작, 아니면 매칭되는 +시간 추가
function handleGift(giftId: number): void {
  if (!giftId) return;
  const st = useTimerStore.getState();
  let changed = false;
  for (const t of st.timers) {
    const tr = t.triggers;
    if (!tr) continue;
    if (!t.isRunning && tr.start?.giftId === giftId) {
      st.start(t.id);
      changed = true;
      continue; // 시작 시엔 같은 선물의 +시간은 적용 안 함 (다음 선물부터 +)
    }
    for (const [key, ms] of ADD_KEYS) {
      if (tr[key]?.giftId === giftId) { st.addTime(t.id, ms); changed = true; }
    }
  }
  if (changed) syncAllTimers();
}

export function useTimerEngine(): void {
  // 선물 이벤트 구독 → 트리거
  useEffect(() => {
    const tikke = (window as unknown as EngineWindow).tikke;
    if (!tikke?.events?.onEvent) return;
    return tikke.events.onEvent((ev) => {
      if (ev.type !== "gift") return;
      const giftId = Number((ev as { giftId?: number }).giftId ?? 0);
      handleGift(giftId);
    });
  }, []);

  // 전역 틱 루프 — 실행 중 타이머 tick + broadcast (페이지 무관)
  useEffect(() => {
    const iv = setInterval(() => {
      const st = useTimerStore.getState();
      let running = false;
      for (const t of st.timers) if (t.isRunning) { st.tick(t.id); running = true; }
      if (running) syncAllTimers();
    }, 200);
    return () => clearInterval(iv);
  }, []);
}
