// TikFinity 공개 API에서 선물 카탈로그를 가져오는 서비스
const GIFTS_API = "https://tikfinity.zerody.one/api/getAllGifts?lang=ko";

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

export function startPolling(
  intervalMs: number,
  onChange: (gifts: TikfinityGift[]) => void
): void {
  stopPolling();
  const run = async () => {
    try {
      const gifts = await fetchTikfinityGifts();
      if (gifts.length > 0) onChange(gifts);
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
