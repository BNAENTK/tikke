// 타이머 전역 엔진 — 페이지 안 떠 있어도 동작. 실행중 타이머 tick+broadcast + 선물 트리거 발동.
import { useEffect } from "react";
import { isPipWindow } from "../lib/isPipWindow";
import { useTimerStore } from "../stores/timerStore";
import type { TikkeEvent } from "@tikke/shared";
import { buildSigSpin, refreshSigItems } from "../lib/sigRoulette";

type EngineWindow = {
  tikke?: {
    overlay?: { send: (msg: unknown) => Promise<unknown> };
    events?: { onEvent: (cb: (e: TikkeEvent) => void) => () => void };
    settings?: { get: (k: string) => Promise<unknown> };
  };
};

// 룰렛 선물 트리거 설정 (설정에서 주기 로드) — 선물 오면 해당 룰렛 스핀
type RouletteCfg = { drumGift: number; circGift: number; drumItems: string; drumDur: number; circItems: string; circDur: number };
let rouletteCfg: RouletteCfg = { drumGift: 0, circGift: 0, drumItems: "", drumDur: 4200, circItems: "", circDur: 4500 };

function buildRouletteSpin(itemsJson: string, dur: number): Record<string, unknown> {
  let items: Array<{ weight?: number }> = [];
  try { const p = JSON.parse(itemsJson || "[]"); if (Array.isArray(p)) items = p; } catch { /* ignore */ }
  if (!items.length) return { type: "roulette", spinDuration: dur }; // 항목 미설정 → 오버레이 자체 항목/랜덤
  const totalW = items.reduce((s, it) => s + (Number(it.weight) || 1), 0);
  let r = Math.random() * totalW, cum = 0, idx = 0;
  for (let i = 0; i < items.length; i++) { cum += (Number(items[i].weight) || 1); if (r < cum) { idx = i; break; } }
  return { type: "roulette", items, selectedIndex: idx, spinDuration: dur };
}

function handleRouletteGift(giftId: number): void {
  if (!giftId) return;
  const tikke = (window as unknown as EngineWindow).tikke;
  if (rouletteCfg.drumGift && giftId === rouletteCfg.drumGift) void tikke?.overlay?.send(buildRouletteSpin(rouletteCfg.drumItems, rouletteCfg.drumDur));
  if (rouletteCfg.circGift && giftId === rouletteCfg.circGift) {
    const spin = buildRouletteSpin(rouletteCfg.circItems, rouletteCfg.circDur);
    void tikke?.overlay?.send({ ...spin, type: "roulette-circular" } as Parameters<NonNullable<typeof tikke.overlay>["send"]>[0]);
  }
}

// 시그니처 룰렛 선물 트리거 — 이 선물이 오면 등록한 시그 중 하나를 뽑아 오버레이를 돌린다
let sigCfg = { gift: 0, dur: 5000 };
function handleSigRouletteGift(giftId: number): void {
  if (!giftId || !sigCfg.gift || giftId !== sigCfg.gift) return;
  const spin = buildSigSpin(sigCfg.dur);
  if (spin) void (window as unknown as EngineWindow).tikke?.overlay?.send(spin);
}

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

// 선물 도착 → 트리거 발동: +시간 선물 매칭 시 미실행이면 자동 시작 후 시간 추가
function handleGift(giftId: number): void {
  if (!giftId) return;
  const st = useTimerStore.getState();
  let changed = false;
  for (const t of st.timers) {
    const tr = t.triggers;
    if (!tr) continue;
    for (const [key, ms] of ADD_KEYS) {
      if (tr[key]?.giftId === giftId) {
        if (!t.isRunning) st.start(t.id);
        st.addTime(t.id, ms);
        changed = true;
      }
    }
  }
  if (changed) syncAllTimers();
}

export function useTimerEngine(): void {
  // 모든 PIP 창에서 빠진다. 예전엔 chatpip 만 봐서 미니게임 PIP 에서 중복 실행됐다.
  const isPip = isPipWindow();

  // 선물 이벤트 구독 → 트리거
  useEffect(() => {
    if (isPip) return;
    const tikke = (window as unknown as EngineWindow).tikke;
    if (!tikke?.events?.onEvent) return;
    return tikke.events.onEvent((ev) => {
      if (ev.type !== "gift") return;
      const giftId = Number((ev as { giftId?: number }).giftId ?? 0);
      handleGift(giftId);
      handleRouletteGift(giftId);
      handleSigRouletteGift(giftId);
    });
  }, []);

  // 룰렛 트리거 설정 주기 로드 (설정 변경 반영)
  useEffect(() => {
    const sget = (window as unknown as EngineWindow).tikke?.settings?.get;
    if (!sget) return;
    let alive = true;
    const load = async (): Promise<void> => {
      const [sg, sd] = await Promise.all([sget("sigRouletteGiftTrigger"), sget("sigRouletteSpinDuration")]);
      if (!alive) return;
      sigCfg = { gift: Number(sg) || 0, dur: Number(sd) || 5000 };
      if (sigCfg.gift) await refreshSigItems();
      const [dg, cg, di, dd, ci, cd] = await Promise.all([
        sget("rouletteGiftTrigger"), sget("rouletteCircularGiftTrigger"),
        sget("rouletteItems"), sget("rouletteSpinDuration"),
        sget("rouletteCircularItems"), sget("rouletteCircularSpinDuration"),
      ]);
      if (!alive) return;
      rouletteCfg = {
        drumGift: Number(dg) || 0, circGift: Number(cg) || 0,
        drumItems: typeof di === "string" ? di : "", drumDur: Number(dd) || 4200,
        circItems: typeof ci === "string" ? ci : "", circDur: Number(cd) || 4500,
      };
    };
    void load();
    const iv = setInterval(() => void load(), 6000);
    return () => { alive = false; clearInterval(iv); };
  }, []);

  // 전역 틱 루프 — 실행 중 타이머 tick + broadcast (페이지 무관)
  useEffect(() => {
    if (isPip) return;
    const iv = setInterval(() => {
      const st = useTimerStore.getState();
      let running = false;
      for (const t of st.timers) if (t.isRunning) { st.tick(t.id); running = true; }
      if (running) syncAllTimers();
    }, 200);
    return () => clearInterval(iv);
  }, []);
}
