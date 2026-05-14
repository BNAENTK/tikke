// tikdo.kr 리그 조각컷 API 프록시 — Cloudflare Cache API로 429 우회
import { CORS_HEADERS } from "../lib/cors";

const TIKDO_URL =
  "https://tikdo.kr/api/league/cutoffs/compare" +
  "?leagues=2000,1900,1800,1500,1400,1300,1200,1100,1000,900,800,700,600,500,400,300,200,100";

// 캐시 키: Worker 자신의 URL 사용 (Cloudflare Cache API 요구사항)
const CACHE_KEY = "https://tikke-worker.logoros11.workers.dev/league/cutoffs";
const CACHE_TTL = 180; // 3분 — 여러 사용자 요청이 와도 tikdo.kr엔 3분에 1번만 실제 요청

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept": "application/json, */*",
  "Accept-Language": "ko-KR,ko;q=0.9",
  "Origin": "https://tikdo.kr",
  "Referer": "https://tikdo.kr/league/cutoffs",
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "cors",
  "sec-fetch-dest": "empty",
};

export async function handleLeagueCutoffs(): Promise<Response> {
  const cache = caches.default;
  const cacheReq = new Request(CACHE_KEY);

  // 1. 캐시 조회
  const cached = await cache.match(cacheReq);
  if (cached) {
    const body = await cached.text();
    return new Response(body, {
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // 2. tikdo.kr 실제 요청
  try {
    const res = await fetch(TIKDO_URL, { headers: FETCH_HEADERS });

    if (!res.ok) {
      return new Response(
        JSON.stringify({ error: `upstream ${res.status}` }),
        { status: 502, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    const body = await res.text();

    // 3. 캐시에 저장 (3분)
    await cache.put(
      cacheReq,
      new Response(body, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `max-age=${CACHE_TTL}`,
        },
      })
    );

    return new Response(body, {
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: String(err) }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }
}
