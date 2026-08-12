// TikFinity 공개 API에서 선물 카탈로그를 가져오는 서비스
import { getDb } from "./db";

const GIFTS_API = "https://tikfinity.zerody.one/api/getAllGifts?lang=ko";

// 수집 결과 보관 키. 예전엔 렌더러 메모리에만 있어 앱을 끄면 사라졌고,
// 선물 브라우저 화면을 다시 열기 전까지 다른 화면들이 정적 목록만 보고 있었다.
const CACHE_KEY = "tikfinityGiftsCache";
const CACHE_AT_KEY = "tikfinityGiftsUpdatedAt";

export interface TikfinityGift {
  id: number;
  name: string;
  diamondCount: number;
  imageUrl: string;
}

// ipc.ts의 browserFetch 주입 (net.fetch 직접 금지 규칙 준수)
type Fetcher = (
  url: string,
  extra?: { headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

interface RawGift {
  id?: unknown;
  name?: unknown;
  diamond_count?: unknown;
  image?: { url_list?: unknown };
}

let fetcher: Fetcher | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

export function initTikfinityGifts(f: Fetcher): void {
  fetcher = f;
}

export async function fetchTikfinityGifts(): Promise<TikfinityGift[]> {
  if (!fetcher) throw new Error("fetcher 미주입");

  const res = await fetcher(GIFTS_API);
  if (!res.ok) throw new Error(`선물 API 응답 ${res.status}`);

  const body = await res.json();
  if (!Array.isArray(body)) throw new Error("선물 API 응답이 배열이 아님");

  const gifts: TikfinityGift[] = [];
  for (const raw of body as RawGift[]) {
    const id = typeof raw.id === "number" ? raw.id : 0;
    if (id <= 0 || typeof raw.name !== "string") continue;
    const urls = raw.image?.url_list;
    gifts.push({
      id,
      name: raw.name,
      diamondCount: typeof raw.diamond_count === "number" ? raw.diamond_count : 0,
      imageUrl: Array.isArray(urls) && typeof urls[0] === "string" ? urls[0] : "",
    });
  }
  return gifts;
}

/** 마지막으로 받아 둔 목록. 없으면 빈 배열. */
export function getCachedGifts(): { gifts: TikfinityGift[]; updatedAt: number | null } {
  try {
    const raw = getDb().getSettings(CACHE_KEY);
    const at = getDb().getSettings(CACHE_AT_KEY);
    if (!raw) return { gifts: [], updatedAt: null };
    const parsed = JSON.parse(raw) as TikfinityGift[];
    if (!Array.isArray(parsed)) return { gifts: [], updatedAt: null };
    return { gifts: parsed, updatedAt: at ? Number(at) || null : null };
  } catch {
    // 저장분이 깨졌으면 없는 셈 친다 — 다음 수집이 덮어쓴다
    return { gifts: [], updatedAt: null };
  }
}

function saveCache(gifts: TikfinityGift[]): void {
  try {
    getDb().setSettings(CACHE_KEY, JSON.stringify(gifts));
    getDb().setSettings(CACHE_AT_KEY, String(Date.now()));
  } catch { /* 저장 실패해도 이번 수집분은 그대로 쓴다 */ }
}

export function startPolling(
  intervalMs: number,
  onChange: (gifts: TikfinityGift[]) => void
): void {
  stopPolling();
  const run = async () => {
    try {
      const gifts = await fetchTikfinityGifts();
      if (gifts.length > 0) { saveCache(gifts); onChange(gifts); }
    } catch {}
  };
  void run();
  pollTimer = setInterval(() => void run(), intervalMs);
}

export function stopPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

export function isPolling(): boolean {
  return pollTimer !== null;
}
