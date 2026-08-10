// TikTok 선물 갤러리(POST /webcast/gift/gallery/) 자체 세션 직접 호출 — 전용/신규 선물 다이아값 수집
import { session } from "electron";
import { createHash } from "crypto";

const STUDIO_DEVICE_ID = "7554000689589044756";
const STUDIO_INSTALL_ID = "7554001404097169173";
const GIFT_HOST = "https://webcast22-normal-c-alisg.tiktokv.com";

export interface GalleryGift {
  id: number;
  diamond: number;
  name?: string;
  img?: string;
}

function buildRequest(roomId: string, anchorId: string): { url: string; body: string; ssStub: string; khronos: string } {
  // rank 패턴 준용 — gift/gallery 정확한 파라미터 미확정이라 room/anchor 를 실어 보낸다.
  const body = new URLSearchParams({
    room_id: roomId,
    to_user_id: anchorId,
    gift_type: "0",
  }).toString();

  const ssStub = createHash("md5").update(body).digest("hex");
  const khronos = Math.floor(Date.now() / 1000).toString();

  const urlParams = new URLSearchParams({
    aid: "8311",
    app_name: "tiktok_live_studio",
    device_id: STUDIO_DEVICE_ID,
    install_id: STUDIO_INSTALL_ID,
    channel: "studio",
    version_code: "1.27.0",
    device_platform: "windows",
    timezone_name: "Asia/Seoul",
    browser_language: "ko",
    language: "ko-KR",
    app_language: "ko-KR",
    webcast_language: "ko-KR",
    priority_region: "kr",
    webcast_sdk_version: "1270",
    live_mode: "6",
    room_id: roomId,
  }).toString();

  return { url: `${GIFT_HOST}/webcast/gift/gallery/?${urlParams}`, body, ssStub, khronos };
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
    ses.cookies.set({ url: GIFT_HOST, domain: ".tiktokv.com", name: c.name, value: c.value, httpOnly: true, secure: true }).catch(() => {})
  ));

  const { url, body, ssStub, khronos } = buildRequest(roomId, anchorId);
  const res = await ses.fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "ko-KR,ko;q=0.9",
      "Origin": "https://www.tiktok.com",
      "Referer": "https://www.tiktok.com/",
      "x-ss-stub": ssStub,
      "x-khronos": khronos,
      "x-tt-store-region": "KR",
    },
    body,
  });

  if (!res.ok) {
    console.warn(`[gift-gallery] HTTP ${res.status}`);
    return [];
  }
  const json = await res.json() as Record<string, unknown>;
  if (logRaw) {
    console.log(`[gift-gallery] status_code=${json?.status_code} data-keys=${Object.keys((json?.data as object) ?? {}).join(",")}`);
    console.log(`[gift-gallery] raw sample:`, JSON.stringify(json?.data ?? json).slice(0, 800));
  }
  const gifts = [...collectGifts(json?.data ?? json).values()];
  console.log(`[gift-gallery] ${gifts.length}개 수집`);
  return gifts;
}
