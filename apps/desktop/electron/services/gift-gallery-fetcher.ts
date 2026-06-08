// /webcast/gift/gallery/ TikTok Studio 위장 호출. 라이브 시작 시 전체 선물 카탈로그 사전 페치
import { BrowserWindow, session } from "electron";
import { createHash } from "crypto";

const STUDIO_DEVICE_ID = "7554000689589044756";
const STUDIO_INSTALL_ID = "7554001404097169173";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36";

export interface GalleryGift {
  giftId: number;
  name: string;
  diamond: number;
  picUrl?: string;
  iconUrl?: string;
  describe?: string;
  type?: number;
}

export interface GalleryFetchResult {
  ok: boolean;
  count: number;
  gifts: GalleryGift[];
  error?: string;
  fetchedAt: number;
}

let lastResult: GalleryFetchResult | null = null;
let inflight: Promise<GalleryFetchResult> | null = null;

function pickFirst(img: unknown): string | undefined {
  if (!img || typeof img !== "object") return undefined;
  const r = img as { url?: string[] | string; url_list?: string[]; urlList?: string[] };
  if (Array.isArray(r.url_list) && r.url_list[0]) return r.url_list[0];
  if (Array.isArray(r.urlList) && r.urlList[0]) return r.urlList[0];
  if (Array.isArray(r.url) && r.url[0]) return r.url[0];
  if (typeof r.url === "string") return r.url;
  return undefined;
}

function buildGalleryRequest(roomId: string, anchorId: string) {
  // 엔드포인트는 /webcast/gift/list/ (gift/gallery는 404 — TTLS 경로 변경). 응답은 data.gifts[].
  const body = new URLSearchParams({
    room_id: roomId,
    anchor_id: anchorId,
  }).toString();

  const ssStub = createHash("md5").update(body).digest("hex");
  const khronos = Math.floor(Date.now() / 1000).toString();

  // rank 요청과 동일한 완전한 위장 파라미터 셋(browser_*/screen_* 포함).
  const urlParams = new URLSearchParams({
    aid: "8311",
    app_name: "tiktok_live_studio",
    device_id: STUDIO_DEVICE_ID,
    install_id: STUDIO_INSTALL_ID,
    channel: "studio",
    version_code: "1.27.0",
    device_platform: "windows",
    timezone_name: "Asia/Seoul",
    screen_width: "2560",
    screen_height: "1440",
    browser_language: "ko",
    browser_platform: "Win32",
    browser_name: "Mozilla",
    browser_version: "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36",
    language: "ko-KR",
    app_language: "ko-KR",
    webcast_language: "ko-KR",
    priority_region: "kr",
    webcast_sdk_version: "1270",
    live_mode: "6",
  }).toString();

  return {
    url: `https://webcast22-normal-c-alisg.tiktokv.com/webcast/gift/list/?${urlParams}`,
    body,
    ssStub,
    khronos,
  };
}

function parseGalleryResponse(json: Record<string, unknown>): GalleryGift[] {
  const data = (json?.data ?? json) as Record<string, unknown>;
  const buckets: GalleryGift[] = [];
  // gift/list 응답은 data.gifts[]. 구버전 gift/gallery의 normal_gifts/ops_gifts도 호환 유지.
  const gifts = (data?.gifts as Array<Record<string, unknown>>) ?? [];
  const normalGifts = (data?.normal_gifts as Array<Record<string, unknown>>) ?? [];
  const opsGifts = (data?.ops_gifts as Array<Record<string, unknown>>) ?? [];
  const all = [...gifts, ...normalGifts, ...opsGifts];

  for (const g of all) {
    const id = Number(g.id ?? g.gift_id ?? 0);
    if (!id) continue;
    buckets.push({
      giftId: id,
      name: String(g.name ?? ""),
      diamond: Number(g.diamond_count ?? g.diamondCount ?? 0),
      picUrl: pickFirst(g.image) ?? pickFirst(g.icon),
      iconUrl: pickFirst(g.icon),
      describe: String(g.describe ?? ""),
      type: g.type != null ? Number(g.type) : undefined,
    });
  }

  return buckets;
}

async function fetchViaSession(sessionId: string, roomId: string, anchorId: string): Promise<GalleryGift[]> {
  // ses.fetch가 네트워크 레벨(net::ERR_FAILED 등)로 throw하면 잡아서 빈 배열 반환 → fetchViaBrowser 폴백이 동작하게 함.
  // (try-catch 없으면 throw가 fetchGiftGallery까지 전파돼 폴백 스킵 + raw 에러 노출.)
  try {
    const ses = session.fromPartition("persist:tiktok-rank");
    const cookies = [
      { name: "sessionid", value: sessionId },
      { name: "sessionid_ss", value: sessionId },
      { name: "sid_tt", value: sessionId },
      { name: "store-idc", value: "alisg" },
      { name: "store-country-code", value: "kr" },
      { name: "tt-target-idc", value: "alisg" },
    ];
    await Promise.all(cookies.map((c) =>
      ses.cookies.set({
        url: "https://webcast22-normal-c-alisg.tiktokv.com",
        domain: ".tiktokv.com", name: c.name, value: c.value, httpOnly: true, secure: true,
      }),
    ));

    const { url, body, ssStub, khronos } = buildGalleryRequest(roomId, anchorId);
    const res = await ses.fetch(url, {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "ko-KR,ko;q=0.9",
        Origin: "https://www.tiktok.com",
        Referer: "https://www.tiktok.com/",
        "x-ss-stub": ssStub,
        "x-khronos": khronos,
        "x-tt-store-region": "KR",
      },
      body,
    });
    if (!res.ok) {
      console.warn(`[gift-gallery] session HTTP ${res.status}`);
      return [];
    }
    const json = (await res.json()) as Record<string, unknown>;
    if ((json?.status_code as number) !== 0) {
      console.warn(`[gift-gallery] status_code=${json?.status_code} msg=${json?.message}`);
    }
    return parseGalleryResponse(json);
  } catch (err) {
    // net::ERR_FAILED는 generic — 정확한 코드(ERR_CONNECTION_RESET/ERR_CERT_*/ERR_QUIC_* 등)를 남겨 다음 발생 시 근본 진단.
    const e = err as { message?: string; code?: string; errno?: number };
    console.warn("[gift-gallery] session fetch failed —", `msg=${e?.message ?? String(err)}`, `code=${e?.code ?? "?"}`, `errno=${e?.errno ?? "?"}`);
    return [];
  }
}

async function fetchViaBrowser(roomId: string, anchorId: string): Promise<GalleryGift[]> {
  return new Promise((resolve) => {
    let win: BrowserWindow | null = null;
    let settled = false;
    const done = (r: GalleryGift[]): void => {
      if (settled) return;
      settled = true;
      try { win?.close(); } catch {}
      win = null;
      resolve(r);
    };
    const timeout = setTimeout(() => done([]), 20000);

    try {
      win = new BrowserWindow({
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          partition: "persist:tiktok-rank",
          webSecurity: false,
        },
      });

      win.loadURL("https://webcast22-normal-c-alisg.tiktokv.com/").catch(() => {});

      win.webContents.once("did-finish-load", async () => {
        const { url, body, ssStub, khronos } = buildGalleryRequest(roomId, anchorId);
        const params = JSON.stringify({ url, body, ssStub, khronos });
        const script = `
          (async () => {
            const p = ${params};
            try {
              const res = await fetch(p.url, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                  'Accept': 'application/json, text/plain, */*',
                  'Accept-Language': 'ko-KR,ko;q=0.9',
                  'x-ss-stub': p.ssStub,
                  'x-khronos': p.khronos,
                  'x-tt-store-region': 'KR',
                },
                body: p.body,
                credentials: 'include',
              });
              const json = await res.json();
              return JSON.stringify({ ok: true, data: json });
            } catch (e) {
              return JSON.stringify({ ok: false, error: String(e) });
            }
          })()
        `;
        try {
          const raw = (await win!.webContents.executeJavaScript(script)) as string;
          clearTimeout(timeout);
          const result = JSON.parse(raw) as { ok: boolean; data?: Record<string, unknown>; error?: string };
          if (!result.ok || !result.data) {
            console.warn("[gift-gallery] BW error:", result.error);
            done([]);
            return;
          }
          done(parseGalleryResponse(result.data));
        } catch (err) {
          clearTimeout(timeout);
          console.warn("[gift-gallery] BW exec error:", err);
          done([]);
        }
      });
    } catch (err) {
      clearTimeout(timeout);
      console.warn("[gift-gallery] BW setup error:", err);
      done([]);
    }
  });
}

export async function fetchGiftGallery(
  sessionId: string,
  roomId: string,
  anchorId: string,
): Promise<GalleryFetchResult> {
  if (!roomId || !anchorId) {
    return { ok: false, count: 0, gifts: [], error: "roomId/anchorId required", fetchedAt: Date.now() };
  }

  if (inflight) return inflight;

  inflight = (async () => {
    try {
      let gifts: GalleryGift[] = [];
      if (sessionId) {
        gifts = await fetchViaSession(sessionId, roomId, anchorId);
      }
      if (gifts.length === 0) {
        gifts = await fetchViaBrowser(roomId, anchorId);
      }
      const result: GalleryFetchResult = {
        ok: gifts.length > 0,
        count: gifts.length,
        gifts,
        fetchedAt: Date.now(),
        ...(gifts.length === 0 ? { error: "empty response" } : {}),
      };
      lastResult = result;
      return result;
    } finally {
      // throw 여부와 무관하게 항상 해제 — 안 하면 rejected promise가 inflight에 남아 이후 refetch가 전부 같은 실패 반환(poison).
      inflight = null;
    }
  })();

  return inflight;
}

export function getLastGalleryResult(): GalleryFetchResult | null {
  return lastResult;
}

export function clearGalleryCache(): void {
  lastResult = null;
}
