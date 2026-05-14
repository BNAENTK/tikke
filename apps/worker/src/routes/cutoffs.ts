// tikdo.kr 리그 조각컷 API 프록시 — CORS 없이 웹앱에 제공
import { CORS_HEADERS } from "../lib/cors";

const TIKDO_URL =
  "https://tikdo.kr/api/league/cutoffs/compare" +
  "?leagues=2000,1900,1800,1500,1400,1300,1200,1100,1000,900,800,700,600,500,400,300,200,100";

export async function handleLeagueCutoffs(): Promise<Response> {
  try {
    const res = await fetch(TIKDO_URL, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Referer": "https://tikdo.kr/league/cutoffs",
        "Accept": "application/json",
      },
    });

    if (!res.ok) {
      return new Response(JSON.stringify({ error: `upstream ${res.status}` }), {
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
