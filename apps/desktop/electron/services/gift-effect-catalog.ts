// 선물 이펙트 공용 카탈로그 — 서버에서 받아 로컬 캡처분과 합친다
//
// 왜 필요한가: 선물 effect 영상 목록은 **각자 자기 방송에서** 모인다
// (`userData/gift-asset-cache.json`). 그래서 새 사용자는 목록이 텅 빈 채로 시작하고,
// 큰 선물은 자주 안 오니 언제 채워질지 기약이 없다. 서버가 공용 목록을 내려 주면
// 설치 직후부터 쓸 수 있다.
//
// 영상 자체는 옮기지 않는다. TikTok CDN 주소라 목록(JSON)만 받으면 되고 23KB뿐이다.
// 앱에 동봉하지 않고 서버에서 받는 이유는, K가 새 선물을 모았을 때 **앱을 새로 배포하지
// 않고** 반영하기 위해서다.
import { net } from "electron";

const CATALOG_URL = "https://api.tikke.kr/gift-effects.json";
const REFRESH_MS = 6 * 60 * 60 * 1000; // 6시간 — 목록은 자주 안 바뀐다

export interface CatalogGift {
  giftId: number;
  name: string;
  diamond: number;
  picUrl?: string;
  zipUrl?: string;
  videoUrl?: string;
}

let _catalog: Record<number, CatalogGift> = {};
let _fetchedAt = 0;
let _inFlight: Promise<void> | null = null;

/** 마지막으로 받아 둔 공용 목록. 실패했으면 빈 객체 — 로컬 캡처분만 쓰게 된다. */
export function getCatalog(): Record<number, CatalogGift> {
  return _catalog;
}

async function fetchOnce(): Promise<void> {
  try {
    const res = await net.fetch(CATALOG_URL, { headers: { Accept: "application/json" } });
    if (!res.ok) { console.warn(`[gift-catalog] HTTP ${res.status}`); return; }
    const j = (await res.json()) as { gifts?: Record<string, CatalogGift> };
    const gifts = j?.gifts;
    if (!gifts || typeof gifts !== "object") { console.warn("[gift-catalog] 형식이 예상과 다름"); return; }
    const next: Record<number, CatalogGift> = {};
    for (const [k, g] of Object.entries(gifts)) {
      const id = Number(k);
      // 서버가 보낸 것도 그대로 믿지 않는다 — 재생에 필요한 최소 조건만 통과시킨다
      if (!Number.isFinite(id) || !g || typeof g.name !== "string") continue;
      if (typeof g.videoUrl !== "string" || !/^https:\/\//.test(g.videoUrl)) continue;
      next[id] = {
        giftId: id, name: g.name, diamond: Number(g.diamond) || 0,
        picUrl: typeof g.picUrl === "string" ? g.picUrl : undefined,
        zipUrl: typeof g.zipUrl === "string" ? g.zipUrl : undefined,
        videoUrl: g.videoUrl,
      };
    }
    _catalog = next;
    _fetchedAt = Date.now();
    console.log(`[gift-catalog] ${Object.keys(next).length}개 로드`);
  } catch (e) {
    console.warn("[gift-catalog] 로드 실패:", String(e).slice(0, 120));
  }
}

/** 필요하면 새로 받아 온다. 여러 번 불러도 한 번만 나간다. */
export async function ensureCatalog(): Promise<void> {
  if (Date.now() - _fetchedAt < REFRESH_MS && Object.keys(_catalog).length) return;
  if (_inFlight) return _inFlight;
  _inFlight = fetchOnce().finally(() => { _inFlight = null; });
  return _inFlight;
}
