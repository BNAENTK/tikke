// Giphy 검색 프록시 — 키는 Worker secret, 결과를 오버레이용으로 정규화해서 반환. gifs/stickers/clips 지원
import type { Env } from "../lib/auth";
import { requireAuth } from "../lib/auth";

const CORS = { "Access-Control-Allow-Origin": "*" };
const JSON_CORS = { "Content-Type": "application/json", ...CORS };

interface GiphyImage {
  url?: string;
  webp?: string;
  width?: string;
  height?: string;
}
interface GiphyVideoAsset {
  url?: string;
  width?: string;
  height?: string;
}
interface GiphyItem {
  id: string;
  title?: string;
  images?: {
    original?: GiphyImage;
    fixed_width?: GiphyImage;
    fixed_width_small?: GiphyImage;
  };
  video?: {
    assets?: Record<string, GiphyVideoAsset>; // "360p" | "480p" | "720p" | ...
  };
}

// gifs | stickers | clips → giphy API path segment
const TYPE_PATH: Record<string, string> = {
  gifs: "gifs",
  stickers: "stickers",
  clips: "clips",
};

// 클립 재생용 mp4 — 고화질 우선, 360p는 항상 존재
function pickClipMp4(item: GiphyItem): string {
  const a = item.video?.assets;
  if (!a) return "";
  return a["720p"]?.url ?? a["480p"]?.url ?? a["360p"]?.url ?? "";
}

export async function handleGiphySearch(request: Request, env: Env): Promise<Response> {
  if (!env.GIPHY_API_KEY) {
    return new Response(JSON.stringify({ error: "Giphy not configured" }), { status: 503, headers: JSON_CORS });
  }
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const type = TYPE_PATH[url.searchParams.get("type") ?? "gifs"] ?? "gifs";
  const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get("limit") ?? "24", 10) || 24));
  const offset = Math.min(4999, Math.max(0, parseInt(url.searchParams.get("offset") ?? "0", 10) || 0));

  // q 없으면 트렌딩(인기) — giphy.com 기본 화면과 동일
  const base = `https://api.giphy.com/v1/${type}`;
  const api = q
    ? `${base}/search?api_key=${env.GIPHY_API_KEY}&q=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}&rating=pg-13&lang=ko`
    : `${base}/trending?api_key=${env.GIPHY_API_KEY}&limit=${limit}&offset=${offset}&rating=pg-13`;
  const res = await fetch(api);
  if (!res.ok) {
    // 실패 원인 진단 로그 (wrangler tail) — 403=키 무효/폐기, 429=쿼터 초과
    const body = await res.text().catch(() => "");
    console.warn(`[giphy] upstream ${res.status} ${res.statusText} type=${type} q="${q}" body=${body.slice(0, 200)}`);
    const detail = res.status === 429 ? "Giphy 사용량 한도 초과 (잠시 후 재시도)"
      : res.status === 401 || res.status === 403 ? "Giphy API 키 오류 (키 갱신 필요)"
      : `Giphy 오류 (${res.status})`;
    return new Response(JSON.stringify({ error: detail, status: res.status }), { status: 502, headers: JSON_CORS });
  }

  const isClip = type === "clips";
  const isSticker = type === "stickers";
  const data = await res.json<{ data?: GiphyItem[] }>();
  const gifs = (data.data ?? []).map((g) => {
    // 스티커는 webp(풀 알파) 우선 — gif는 1비트 알파라 가장자리 거침
    const full = isClip
      ? pickClipMp4(g)
      : isSticker
        ? (g.images?.original?.webp ?? g.images?.original?.url ?? "")
        : (g.images?.original?.url ?? "");
    return {
      id: g.id,
      title: g.title ?? "",
      preview: g.images?.fixed_width_small?.url ?? g.images?.fixed_width?.url ?? g.images?.original?.url ?? "",
      full,
      video: isClip,
      sticker: isSticker,
      width: Number(g.images?.original?.width ?? 0),
      height: Number(g.images?.original?.height ?? 0),
    };
  }).filter((g) => g.full);

  return new Response(JSON.stringify({ gifs }), { headers: JSON_CORS });
}
