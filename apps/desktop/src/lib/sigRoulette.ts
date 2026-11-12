// 시그니처 룰렛 — 렌더러 쪽 항목 캐시와 당첨 추첨.
// 선물 트리거(useTimerEngine)와 오버레이 페이지의 테스트 버튼이 같은 추첨을 쓴다.
export interface SigItem { id: string; name: string; image: string; audio: string; weight: number }

export type SigRouletteApi = {
  list: () => Promise<SigItem[]>;
  addBanners: () => Promise<{ canceled?: boolean; items?: SigItem[]; skipped?: string[] }>;
  pickFile: (id: string, kind: "image" | "audio") => Promise<{ canceled?: boolean; items?: SigItem[]; error?: string }>;
  update: (id: string, patch: { name?: string; weight?: number; clearAudio?: boolean }) => Promise<SigItem[]>;
  delete: (id: string) => Promise<SigItem[]>;
};

export function sigRouletteApi(): SigRouletteApi | undefined {
  return (window as unknown as { tikke?: { sigRoulette?: SigRouletteApi } }).tikke?.sigRoulette;
}

let cache: SigItem[] = [];

export function setSigItems(list: SigItem[]): void { cache = list; }

export async function refreshSigItems(): Promise<SigItem[]> {
  try {
    const list = await sigRouletteApi()?.list();
    if (Array.isArray(list)) cache = list;
  } catch { /* 다음 주기에 다시 */ }
  return cache;
}

/** 확률(가중치)대로 당첨 시그를 뽑아 오버레이로 보낼 스핀 메시지를 만든다. 등록된 시그가 없으면 null */
export function buildSigSpin(spinDuration: number): { type: "sig-roulette"; selectedId: string; spinDuration: number } | null {
  const pool = cache.filter((it) => it.image);
  if (!pool.length) return null;
  const total = pool.reduce((s, it) => s + (Number(it.weight) || 1), 0);
  let r = Math.random() * total;
  let picked = pool[pool.length - 1];
  for (const it of pool) { r -= Number(it.weight) || 1; if (r < 0) { picked = it; break; } }
  return { type: "sig-roulette", selectedId: picked.id, spinDuration };
}
