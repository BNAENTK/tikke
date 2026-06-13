// Giphy GIF 검색 프록시 — 키는 Worker secret, 결과를 오버레이용으로 정규화해서 반환
import type { Env } from "../lib/auth";
import { requireAuth } from "../lib/auth";

const CORS = { "Access-Control-Allow-Origin": "*" };
const JSON_CORS = { "Content-Type": "application/json", ...CORS };

interface GiphyImage {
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
}

export async function handleGiphySearch(request: Request, env: Env): Promise<Response> {
  if (!env.GIPHY_API_KEY) {
    return new Response(JSON.stringify({ error: "Giphy not configured" }), { status: 503, headers: JSON_CORS });
  }
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get("limit") ?? "24", 10) || 24));

  // q 없으면 트렌딩(인기) GIF — giphy.com 기본 화면과 동일
  const api = q
    ? `https://api.giphy.com/v1/gifs/search?api_key=${env.GIPHY_API_KEY}&q=${encodeURIComponent(q)}&limit=${limit}&rating=pg-13&lang=ko`
    : `https://api.giphy.com/v1/gifs/trending?api_key=${env.GIPHY_API_KEY}&limit=${limit}&rating=pg-13`;
  const res = await fetch(api);
  if (!res.ok) {
    return new Response(JSON.stringify({ error: "Giphy fetch failed", status: res.status }), { status: 502, headers: JSON_CORS });
  }

  const data = await res.json<{ data?: GiphyItem[] }>();
  const gifs = (data.data ?? []).map((g) => ({
    id: g.id,
    title: g.title ?? "",
    preview: g.images?.fixed_width_small?.url ?? g.images?.fixed_width?.url ?? g.images?.original?.url ?? "",
    full: g.images?.original?.url ?? "",
    width: Number(g.images?.original?.width ?? 0),
    height: Number(g.images?.original?.height ?? 0),
  })).filter((g) => g.full);

  return new Response(JSON.stringify({ gifs }), { headers: JSON_CORS });
}
