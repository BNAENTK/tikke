// tikdo.kr 리그 조각컷 API 프록시 — CORS 없이 웹앱에 제공
import { CORS_HEADERS } from "../lib/cors";

const TIKDO_URL =
  "https://tikdo.kr/api/league/cutoffs/compare" +
  "?leagues=2000,1900,1800,1500,1400,1300,1200,1100,1000,900,800,700,600,500,400,300,200,100";

export async function handleLeagueCutoffs(): Promise<Response> {
  try {
    const res = await fetch(TIKDO_URL, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
        "Accept-Encoding": "gzip, deflate, br",
        "Origin": "https://tikdo.kr",
        "Referer": "https://tikdo.kr/league/cutoffs",
        "sec-fetch-site": "same-origin",
        "sec-fetch-mode": "cors",
        "sec-fetch-dest": "empty",
        "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
      },
    });

    if (!res.ok) {
      return new Response(JSON.stringify({ error: `upstream ${res.status}`, body: await res.text().catch(() => "") }), {
        status: 502,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    const data = await res.json();
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "s-maxage=60" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }
}
