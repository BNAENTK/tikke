// myinstants 프록시 + 엣지 캐시 — 인덱스/검색은 1시간, 오디오는 30일 캐시
import { CORS_HEADERS, jsonResponse, errorResponse } from "../lib/cors";

const MYINSTANTS_BASE = "https://www.myinstants.com";
const ALLOWED_AUDIO_PATTERN = /^\/media\/sounds\/[A-Za-z0-9_\-]+\.(mp3|wav|ogg)$/;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36";

export interface SoundItem {
  id: string;
  name: string;
  audioPath: string;
  playUrl: string;
}

function b64urlEncode(s: string): string {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): string {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
}

function parseInstants(html: string): SoundItem[] {
  const items: SoundItem[] = [];
  const playRe = /play\(\s*['"]([^'"]+\.(?:mp3|wav|ogg))['"]/g;
  const linkRe = /<a\b([^>]*?)\bclass="[^"]*instant-link[^"]*"([^>]*)>([\s\S]*?)<\/a>/g;

  const plays: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = playRe.exec(html)) !== null) plays.push(m[1]);

  const links: Array<{ href: string; name: string }> = [];
  while ((m = linkRe.exec(html)) !== null) {
    const attrs = m[1] + " " + m[2];
    const hrefMatch = attrs.match(/href="([^"]+)"/);
    const href = hrefMatch ? hrefMatch[1] : "";
    const name = m[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    links.push({ href, name });
  }

  const len = Math.min(plays.length, links.length);
  const seen = new Set<string>();
  for (let i = 0; i < len; i++) {
    const audioPath = plays[i];
    if (!ALLOWED_AUDIO_PATTERN.test(audioPath)) continue;
    if (seen.has(audioPath)) continue;
    seen.add(audioPath);
    const slugMatch = links[i].href.match(/\/instant\/([^/]+)/);
    const id = slugMatch ? slugMatch[1] : audioPath.replace(/^.*\//, "").replace(/\.[a-z]+$/, "");
    items.push({
      id,
      name: links[i].name || id,
      audioPath,
      playUrl: `/sounds/play?u=${b64urlEncode(audioPath)}`,
    });
  }
  return items;
}

async function fetchUpstreamHtml(upstreamUrl: string): Promise<string> {
  const res = await fetch(upstreamUrl, {
    headers: {
      "User-Agent": UA,
      "Accept": "text/html,application/xhtml+xml",
      "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
    },
  });
  if (!res.ok) throw new Error(`upstream ${res.status}`);
  return await res.text();
}

async function handleIndex(url: URL, ctx: ExecutionContext): Promise<Response> {
  const lang = (url.searchParams.get("lang") || "kr").replace(/[^a-z]/gi, "").slice(0, 8);
  const page = Math.max(1, Math.min(500, Number(url.searchParams.get("page") || "1") | 0));

  const cache = caches.default;
  const cacheKey = new Request(`https://cache.tikke/sounds/index?lang=${lang}&page=${page}`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const upstreamUrl = `${MYINSTANTS_BASE}/ko/index/${lang}/?page=${page}`;
  let html: string;
  try {
    html = await fetchUpstreamHtml(upstreamUrl);
  } catch (err) {
    return errorResponse(`upstream fetch failed: ${(err as Error).message}`, 502);
  }
  const items = parseInstants(html);

  const body = JSON.stringify({ lang, page, count: items.length, items });
  const res = new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      ...CORS_HEADERS,
    },
  });
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}

async function handleSearch(url: URL, ctx: ExecutionContext): Promise<Response> {
  const q = (url.searchParams.get("q") || "").trim();
  if (!q) return errorResponse("missing q", 400);
  if (q.length > 100) return errorResponse("q too long", 400);
  const page = Math.max(1, Math.min(50, Number(url.searchParams.get("page") || "1") | 0));

  const qNorm = q.toLowerCase();
  const cache = caches.default;
  const cacheKey = new Request(`https://cache.tikke/sounds/search?q=${encodeURIComponent(qNorm)}&page=${page}`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const upstreamUrl = `${MYINSTANTS_BASE}/ko/search/?name=${encodeURIComponent(q)}&page=${page}`;
  let html: string;
  try {
    html = await fetchUpstreamHtml(upstreamUrl);
  } catch (err) {
    return errorResponse(`upstream fetch failed: ${(err as Error).message}`, 502);
  }
  const items = parseInstants(html);

  const body = JSON.stringify({ q, page, count: items.length, items });
  const res = new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=1800",
      ...CORS_HEADERS,
    },
  });
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}

async function handlePlay(request: Request, url: URL, ctx: ExecutionContext): Promise<Response> {
  const u = url.searchParams.get("u");
  if (!u) return errorResponse("missing u", 400);

  let audioPath: string;
  try {
    audioPath = b64urlDecode(u);
  } catch {
    return errorResponse("invalid u", 400);
  }
  if (!ALLOWED_AUDIO_PATTERN.test(audioPath)) return errorResponse("path not allowed", 400);

  const cache = caches.default;
  const cacheKey = new Request(`https://cache.tikke/sounds/play?u=${u}`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const upstreamUrl = MYINSTANTS_BASE + audioPath;
  const range = request.headers.get("Range");
  const upstream = await fetch(upstreamUrl, {
    headers: {
      "User-Agent": UA,
      "Referer": MYINSTANTS_BASE + "/",
      ...(range ? { "Range": range } : {}),
    },
  });

  if (!upstream.ok && upstream.status !== 206) {
    return errorResponse(`upstream ${upstream.status}`, 502);
  }

  const contentType = upstream.headers.get("Content-Type") || "audio/mpeg";
  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Access-Control-Allow-Origin": "*",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=2592000, immutable",
  };
  const cl = upstream.headers.get("Content-Length");
  if (cl) headers["Content-Length"] = cl;
  const cr = upstream.headers.get("Content-Range");
  if (cr) headers["Content-Range"] = cr;

  const res = new Response(upstream.body, { status: upstream.status, headers });

  // 부분 응답(206)은 캐시하지 않음 — 전체 200 응답만 캐시
  if (upstream.status === 200) {
    ctx.waitUntil(cache.put(cacheKey, res.clone()));
  }
  return res;
}

export async function handleSounds(request: Request, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: CORS_HEADERS });
  }

  if (path === "/sounds/index") return handleIndex(url, ctx);
  if (path === "/sounds/search") return handleSearch(url, ctx);
  if (path === "/sounds/play") return handlePlay(request, url, ctx);
  return jsonResponse({ error: "unknown sounds endpoint" }, 404);
}
