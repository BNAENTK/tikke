// TikTok 선물 목록(GET /webcast/gift/list/) 자체 세션 직접 호출 — 전용/신규 선물 다이아값 수집
// 브라우저 실측 검증: gift/list 는 200 + 597개 전체 카탈로그(전용 선물 9종 다이아값 포함) 반환.
// (gift/gallery 는 catalog 아님 — VAP 에셋 갤러리라 다이아값 없음.)
import { session } from "electron";

const GIFT_HOST = "https://webcast.tiktok.com";

export interface GalleryGift {
  id: number;
  diamond: number;
  name?: string;
  img?: string;
}

function buildUrl(roomId: string): string {
  const p = new URLSearchParams({
    aid: "1988",
    app_language: "ko-KR",
    device_platform: "web_pc",
    webcast_language: "ko-KR",
    priority_region: "kr",
    room_id: roomId,
  }).toString();
  return `${GIFT_HOST}/webcast/gift/list/?${p}`;
}

const pickUrl = (img: unknown): string | undefined => {
  if (!img || typeof img !== "object") return undefined;
  const r = img as { url_list?: string[]; urlList?: string[]; url?: string[] | string };
  if (Array.isArray(r.url_list) && r.url_list[0]) return r.url_list[0];
  if (Array.isArray(r.urlList) && r.urlList[0]) return r.urlList[0];
  if (Array.isArray(r.url) && r.url[0]) return r.url[0];
  if (typeof r.url === "string") return r.url;
  return undefined;
};

// 응답 스키마 미확정 → data 하위를 재귀 탐색해 {id + diamond_count} 가진 선물 객체를 전부 수집.
function collectGifts(root: unknown): Map<number, GalleryGift> {
  const out = new Map<number, GalleryGift>();
  const seen = new Set<unknown>();
  const walk = (o: unknown): void => {
    if (!o || typeof o !== "object" || seen.has(o)) return;
    seen.add(o);
    if (Array.isArray(o)) { for (const x of o) walk(x); return; }
    const rec = o as Record<string, unknown>;
    const id = Number(rec.id ?? rec.gift_id);
    const dia = Number(rec.diamond_count ?? rec.diamondCount ?? rec.coins);
    if (id > 0 && dia > 0 && !out.has(id)) {
      out.set(id, {
        id,
        diamond: dia,
        name: typeof rec.name === "string" ? rec.name : undefined,
        img: pickUrl(rec.image) ?? pickUrl(rec.icon) ?? pickUrl(rec.gift_image),
      });
    }
    for (const v of Object.values(rec)) walk(v);
  };
  walk(root);
  return out;
}

export async function fetchGiftGallery(sessionId: string, roomId: string, anchorId: string, logRaw = false): Promise<GalleryGift[]> {
  if (!sessionId || !roomId) return [];
  const ses = session.fromPartition("persist:tiktok-gift");

  const cookies = [
    { name: "sessionid", value: sessionId },
    { name: "sessionid_ss", value: sessionId },
    { name: "sid_tt", value: sessionId },
    { name: "store-idc", value: "alisg" },
    { name: "store-country-code", value: "kr" },
    { name: "tt-target-idc", value: "alisg" },
  ];
  await Promise.all(cookies.map((c) =>
    ses.cookies.set({ url: GIFT_HOST, domain: ".tiktok.com", name: c.name, value: c.value, httpOnly: true, secure: true }).catch(() => {})
  ));

  const res = await ses.fetch(buildUrl(roomId), {
    method: "GET",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "ko-KR,ko;q=0.9",
      "Referer": "https://www.tiktok.com/",
    },
  });

  if (!res.ok) {
    console.warn(`[gift-list] HTTP ${res.status}`);
    return [];
  }
  const json = await res.json() as Record<string, unknown>;
  if (logRaw) {
    console.log(`[gift-list] status_code=${json?.status_code} data-keys=${Object.keys((json?.data as object) ?? {}).join(",")}`);
  }
  const gifts = [...collectGifts(json?.data ?? json).values()];
  console.log(`[gift-list] ${gifts.length}개 수집`);
  return gifts;
}
