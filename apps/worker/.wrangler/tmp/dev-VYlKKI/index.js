var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// .wrangler/tmp/bundle-GDIcK1/checked-fetch.js
var urls = /* @__PURE__ */ new Set();
function checkURL(request, init) {
  const url = request instanceof URL ? request : new URL(
    (typeof request === "string" ? new Request(request, init) : request).url
  );
  if (url.port && url.port !== "443" && url.protocol === "https:") {
    if (!urls.has(url.toString())) {
      urls.add(url.toString());
      console.warn(
        `WARNING: known issue with \`fetch()\` requests to custom HTTPS ports in published Workers:
 - ${url.toString()} - the custom port will be ignored when the Worker is published using the \`wrangler deploy\` command.
`
      );
    }
  }
}
__name(checkURL, "checkURL");
globalThis.fetch = new Proxy(globalThis.fetch, {
  apply(target, thisArg, argArray) {
    const [request, init] = argArray;
    checkURL(request, init);
    return Reflect.apply(target, thisArg, argArray);
  }
});

// src/lib/cors.ts
var CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400"
};
function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS }
  });
}
__name(jsonResponse, "jsonResponse");
function errorResponse(message, status = 400) {
  return jsonResponse({ error: message }, status);
}
__name(errorResponse, "errorResponse");

// src/routes/health.ts
function handleHealth(_request, env) {
  return jsonResponse({
    status: "ok",
    uptime: Date.now(),
    service: "tikke-worker",
    version: env.TIKKE_APP_VERSION ?? "0.1.0",
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  });
}
__name(handleHealth, "handleHealth");

// src/lib/auth.ts
async function verifyToken(token, env) {
  if (!env.SUPABASE_URL || !token) return null;
  try {
    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: env.SUPABASE_ANON_KEY
      }
    });
    if (!res.ok) return null;
    const data = await res.json();
    return { id: data.id, email: data.email, role: data.role };
  } catch {
    return null;
  }
}
__name(verifyToken, "verifyToken");
function extractToken(request) {
  const auth = request.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  return auth.slice(7).trim() || null;
}
__name(extractToken, "extractToken");
async function requireAuth(request, env) {
  const token = extractToken(request);
  if (!token) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" }
    });
  }
  const user = await verifyToken(token, env);
  if (!user) {
    return new Response(JSON.stringify({ error: "Invalid or expired token" }), {
      status: 401,
      headers: { "Content-Type": "application/json" }
    });
  }
  return user;
}
__name(requireAuth, "requireAuth");

// src/routes/me.ts
async function handleMe(request, env) {
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${auth.id}&select=*`, {
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: request.headers.get("Authorization") ?? ""
      }
    });
    if (!res.ok) return errorResponse("Failed to fetch profile", 502);
    const rows = await res.json();
    const profile = rows[0] ?? { id: auth.id, email: auth.email };
    return jsonResponse({ user: auth, profile });
  } catch {
    return jsonResponse({ user: auth, profile: null });
  }
}
__name(handleMe, "handleMe");

// src/routes/settings.ts
function settingsKey(userId) {
  return `settings:${userId}`;
}
__name(settingsKey, "settingsKey");
async function handleSettings(request, env) {
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;
  const key = settingsKey(auth.id);
  if (request.method === "GET") {
    const raw = await env.TIKKE_SETTINGS.get(key, "json");
    return jsonResponse({ settings: raw ?? {} });
  }
  if (request.method === "PUT") {
    let body;
    try {
      body = await request.json();
    } catch {
      return errorResponse("Invalid JSON body");
    }
    if (typeof body !== "object" || Array.isArray(body)) {
      return errorResponse("Settings must be a JSON object");
    }
    const existing = await env.TIKKE_SETTINGS.get(key, "json") ?? {};
    const merged = { ...existing, ...body, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    await env.TIKKE_SETTINGS.put(key, JSON.stringify(merged));
    return jsonResponse({ settings: merged });
  }
  return errorResponse("Method Not Allowed", 405);
}
__name(handleSettings, "handleSettings");

// src/routes/overlay.ts
function randomRoomKey() {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}
__name(randomRoomKey, "randomRoomKey");
async function handleOverlayRooms(request, env) {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length === 4 && parts[3] === "ws") {
    const roomKey = parts[2];
    if (!/^[a-z0-9]{8,16}$/.test(roomKey)) return errorResponse("Invalid room key", 400);
    const stub = env.TIKKE_OVERLAY.get(env.TIKKE_OVERLAY.idFromName(roomKey));
    return stub.fetch(request);
  }
  if (parts.length === 4 && parts[3] === "broadcast") {
    if (request.method !== "POST") return errorResponse("Method Not Allowed", 405);
    const roomKey = parts[2];
    if (!/^[a-z0-9]{8,16}$/.test(roomKey)) return errorResponse("Invalid room key", 400);
    const stub = env.TIKKE_OVERLAY.get(env.TIKKE_OVERLAY.idFromName(roomKey));
    return stub.fetch(new Request("https://internal/broadcast", {
      method: "POST",
      body: request.body,
      headers: { "Content-Type": "application/json" }
    }));
  }
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;
  if (parts.length === 2) {
    if (request.method === "POST") {
      let config = {};
      try {
        config = await request.json();
      } catch {
      }
      const roomKey = randomRoomKey();
      const roomId = env.TIKKE_OVERLAY.idFromName(roomKey);
      const stub = env.TIKKE_OVERLAY.get(roomId);
      await stub.fetch(new Request(`https://internal/init`, {
        method: "POST",
        body: JSON.stringify({ userId: auth.id, config }),
        headers: { "Content-Type": "application/json" }
      }));
      return jsonResponse({ roomKey, wsUrl: `wss://tikke-worker.workers.dev/overlay/rooms/${roomKey}/ws` });
    }
    return errorResponse("Method Not Allowed", 405);
  }
  if (parts.length === 3) {
    const roomKey = parts[2];
    const roomId = env.TIKKE_OVERLAY.idFromName(roomKey);
    const stub = env.TIKKE_OVERLAY.get(roomId);
    if (request.method === "GET") {
      const res = await stub.fetch(new Request(`https://internal/info`));
      const data = await res.json();
      return jsonResponse(data);
    }
    return errorResponse("Method Not Allowed", 405);
  }
  return errorResponse("Not Found", 404);
}
__name(handleOverlayRooms, "handleOverlayRooms");

// src/routes/events.ts
async function handleEventsIngest(request, env) {
  if (request.method !== "POST") return errorResponse("Method Not Allowed", 405);
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;
  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse("Invalid JSON body");
  }
  if (!Array.isArray(body.events)) return errorResponse("'events' must be an array");
  if (body.events.length === 0) return jsonResponse({ ingested: 0 });
  if (body.events.length > 100) return errorResponse("Max 100 events per request");
  if (body.roomKey) {
    try {
      const roomId = env.TIKKE_OVERLAY.idFromName(body.roomKey);
      const stub = env.TIKKE_OVERLAY.get(roomId);
      await stub.fetch(new Request(`https://internal/broadcast`, {
        method: "POST",
        body: JSON.stringify({ events: body.events }),
        headers: { "Content-Type": "application/json" }
      }));
    } catch {
    }
  }
  return jsonResponse({ ingested: body.events.length, userId: auth.id });
}
__name(handleEventsIngest, "handleEventsIngest");

// src/routes/download.ts
var DOWNLOAD_URL = "https://github.com/BNAENTK/tikke-download/releases/latest/download/Tikke-Setup.exe";
async function handleDownload() {
  return Response.redirect(DOWNLOAD_URL, 302);
}
__name(handleDownload, "handleDownload");

// src/routes/cutoffs.ts
var SB_URL = atob("aHR0cHM6Ly94c2FidGdza2V5a3Bpb2prZGRxbC5zdXBhYmFzZS5jbw==");
var SB_KEY = atob("ZXlKaGJHY2lPaUpJVXpJMU5pSXNJblI1Y0NJNklrcFhWQ0o5LmV5SnBjM01pT2lKemRYQmhZbUZ6WlNJc0luSmxaaUk2SW5oellXSjBaM05yWlhscmNHbHZhbXRrWkhGc0lpd2ljbTlzWlNJNkltRnViMjRpTENKcFlYUWlPakUzTlRneE9UTTVNellzSW1WNGNDSTZNakEzTXpjMk9Ua3pObjAuT0w2TXpSWTVjbjRzN3gtSENXT0RvcTQ2ZFd5WVp1eUxIR1JfRjhVZXhCRQ==");
var CACHE_KEY = "https://tikke-worker.tikke.workers.dev/league/cutoffs";
var CACHE_TTL = 180;
var SB_HEADERS = { "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}` };
async function fetchFromSupabase() {
  const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  const [todayRes, yestRes, samRes] = await Promise.all([
    fetch(`${SB_URL}/rest/v1/league_cutoffs?league_date=eq.${today}&order=id.desc&limit=500`, { headers: SB_HEADERS }),
    fetch(`${SB_URL}/rest/v1/league_cutoffs?league_date=eq.${yesterday}&history_yn=eq.Y`, { headers: SB_HEADERS }),
    fetch(`${SB_URL}/rest/v1/league_cutoffs?league_date=eq.${yesterday}&history_yn=is.null&order=created_at.desc&limit=200`, { headers: SB_HEADERS })
  ]);
  const allToday = await todayRes.json();
  const yestRows = await yestRes.json();
  const samRows = await samRes.json();
  const latestByKey = /* @__PURE__ */ new Map();
  for (const r of allToday) {
    const k = `${r.class_type}_${r.percentile}`;
    if (!latestByKey.has(k)) latestByKey.set(k, r);
  }
  const todayRows = Array.from(latestByKey.values());
  const nowSec = (/* @__PURE__ */ new Date()).getUTCHours() * 3600 + (/* @__PURE__ */ new Date()).getUTCMinutes() * 60;
  const groups = [...new Set(samRows.map((r) => r.created_at))];
  const closestTs = groups.reduce((best, ts) => {
    const sec = new Date(ts).getUTCHours() * 3600 + new Date(ts).getUTCMinutes() * 60;
    const bSec = new Date(best).getUTCHours() * 3600 + new Date(best).getUTCMinutes() * 60;
    return Math.abs(sec - nowSec) < Math.abs(bSec - nowSec) ? ts : best;
  }, groups[0] ?? "");
  const samFiltered = samRows.filter((r) => r.created_at === closestTs);
  const toEntry = /* @__PURE__ */ __name((r) => ({ class_type: r.class_type, percentile: r.percentile, cutoff_score: r.cutoff_score, league_tier_id: r.league_tier_id }), "toEntry");
  const result = {};
  const classTypes = [...new Set([...todayRows, ...yestRows].map((r) => r.class_type))];
  for (const ct of classTypes) {
    result[String(ct)] = {
      today: todayRows.filter((r) => r.class_type === ct).map(toEntry),
      yesterday: yestRows.filter((r) => r.class_type === ct).map(toEntry),
      yesterdaySameTime: samFiltered.filter((r) => r.class_type === ct).map(toEntry)
    };
  }
  return JSON.stringify(result);
}
__name(fetchFromSupabase, "fetchFromSupabase");
async function handleLeagueCutoffs() {
  const cache = caches.default;
  const cacheReq = new Request(CACHE_KEY);
  const cached = await cache.match(cacheReq);
  if (cached) {
    const body = await cached.text();
    return new Response(body, { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
  try {
    const body = await fetchFromSupabase();
    await Promise.all([
      cache.put(cacheReq, new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${CACHE_TTL}` } })),
      cache.put(new Request(CACHE_KEY + ":stale"), new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "max-age=86400" } }))
    ]);
    return new Response(body, { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  } catch (err) {
    const stale = await cache.match(new Request(CACHE_KEY + ":stale"));
    if (stale) {
      const body = await stale.text();
      return new Response(body, { headers: { ...CORS_HEADERS, "Content-Type": "application/json", "X-Cache": "stale" } });
    }
    return new Response(JSON.stringify({ error: String(err) }), { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
}
__name(handleLeagueCutoffs, "handleLeagueCutoffs");

// src/routes/tts.ts
var TIKTOK_TTS_ENDPOINTS = [
  "https://api16-normal-v6.tiktokv.com",
  "https://api19-core-c-useast1a.tiktokv.com"
];
var TIKTOK_UA = "com.zhiliaoapp.musically/2022600030 (Linux; U; Android 7.1.2; es_ES; SM-G988N; Build/NRD90M;tt-ok/3.12.13.1)";
var SINGING_VOICES = [
  "en_female_f08_salut_damour",
  "en_male_m03_lobby",
  "en_female_f08_warmy_breeze",
  "en_male_m03_sunshine_soon"
];
function resolveVoice(voice) {
  if (voice === "en_random_singing") {
    return SINGING_VOICES[Math.floor(Math.random() * SINGING_VOICES.length)];
  }
  return voice;
}
__name(resolveVoice, "resolveVoice");
async function handleTTS(request, env) {
  const sessionId = env["TIKTOK_SESSION_ID"];
  if (!sessionId) {
    return new Response(JSON.stringify({ error: "TTS proxy not configured (TIKTOK_SESSION_ID missing)" }), {
      status: 503,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  }
  const url = new URL(request.url);
  const voice = resolveVoice(url.searchParams.get("voice") ?? "kr_002");
  const text = url.searchParams.get("text") ?? "";
  if (!text.trim()) {
    return new Response(JSON.stringify({ error: "text is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  }
  if (text.length > 300) {
    return new Response(JSON.stringify({ error: "text too long (max 300 chars)" }), {
      status: 400,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  }
  const encoded = encodeURIComponent(text);
  const path = `/media/api/text/speech/invoke/?text_speaker=${voice}&req_text=${encoded}&speaker_map_type=0&aid=1233`;
  const headers = {
    "User-Agent": TIKTOK_UA,
    "Cookie": `sessionid=${sessionId}`
  };
  for (const base of TIKTOK_TTS_ENDPOINTS) {
    try {
      const res = await fetch(base + path, { method: "POST", headers });
      if (!res.ok) continue;
      const json = await res.json();
      if (json.status_code !== 0 || !json.data?.v_str) {
        return new Response(
          JSON.stringify({ error: json.message ?? "TikTok TTS failed", code: json.status_code }),
          { status: 502, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } }
        );
      }
      const binary = Uint8Array.from(atob(json.data.v_str), (c) => c.charCodeAt(0));
      return new Response(binary, {
        headers: {
          "Content-Type": "audio/mpeg",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store"
        }
      });
    } catch {
    }
  }
  return new Response(JSON.stringify({ error: "All TikTok TTS endpoints failed" }), {
    status: 502,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
  });
}
__name(handleTTS, "handleTTS");

// src/routes/announcement.ts
var KV_KEY = "announcement";
function checkAdmin(request, env) {
  const auth = request.headers.get("Authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return !!env.ADMIN_SECRET && token === env.ADMIN_SECRET;
}
__name(checkAdmin, "checkAdmin");
async function handleAnnouncement(request, env) {
  if (request.method === "GET") {
    const raw = await env.TIKKE_SETTINGS.get(KV_KEY);
    if (!raw) return jsonResponse({ announcement: null });
    return jsonResponse({ announcement: JSON.parse(raw) });
  }
  if (request.method === "DELETE") {
    if (!checkAdmin(request, env)) return errorResponse("Forbidden", 403);
    await env.TIKKE_SETTINGS.delete(KV_KEY);
    return jsonResponse({ ok: true });
  }
  if (request.method === "POST") {
    if (!checkAdmin(request, env)) return errorResponse("Forbidden - invalid admin secret", 403);
    const body = await request.json();
    if (!body.title?.trim() || !body.message?.trim()) return errorResponse("title, message \uD544\uC218", 400);
    const ann = {
      id: String(Date.now()),
      title: body.title.trim(),
      message: body.message.trim(),
      createdAt: Date.now()
    };
    await env.TIKKE_SETTINGS.put(KV_KEY, JSON.stringify(ann));
    return jsonResponse({ ok: true, announcement: ann });
  }
  return new Response(null, { status: 405, headers: CORS_HEADERS });
}
__name(handleAnnouncement, "handleAnnouncement");

// src/routes/sounds.ts
var MYINSTANTS_BASE = "https://www.myinstants.com";
var ALLOWED_AUDIO_PATTERN = /^\/media\/sounds\/[A-Za-z0-9_\-]+\.(mp3|wav|ogg)$/;
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36";
function b64urlEncode(s) {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
__name(b64urlEncode, "b64urlEncode");
function b64urlDecode(s) {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - s.length % 4);
  return atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
}
__name(b64urlDecode, "b64urlDecode");
function parseInstants(html) {
  const items = [];
  const playRe = /play\(\s*['"]([^'"]+\.(?:mp3|wav|ogg))['"]/g;
  const linkRe = /<a\b([^>]*?)\bclass="[^"]*instant-link[^"]*"([^>]*)>([\s\S]*?)<\/a>/g;
  const plays = [];
  let m;
  while ((m = playRe.exec(html)) !== null) plays.push(m[1]);
  const links = [];
  while ((m = linkRe.exec(html)) !== null) {
    const attrs = m[1] + " " + m[2];
    const hrefMatch = attrs.match(/href="([^"]+)"/);
    const href = hrefMatch ? hrefMatch[1] : "";
    const name = m[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    links.push({ href, name });
  }
  const len = Math.min(plays.length, links.length);
  const seen = /* @__PURE__ */ new Set();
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
      playUrl: `/sounds/play?u=${b64urlEncode(audioPath)}`
    });
  }
  return items;
}
__name(parseInstants, "parseInstants");
async function fetchUpstreamHtml(upstreamUrl) {
  const res = await fetch(upstreamUrl, {
    headers: {
      "User-Agent": UA,
      "Accept": "text/html,application/xhtml+xml",
      "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8"
    }
  });
  if (!res.ok) throw new Error(`upstream ${res.status}`);
  return await res.text();
}
__name(fetchUpstreamHtml, "fetchUpstreamHtml");
async function handleIndex(url, ctx) {
  const lang = (url.searchParams.get("lang") || "kr").replace(/[^a-z]/gi, "").slice(0, 8);
  const page = Math.max(1, Math.min(500, Number(url.searchParams.get("page") || "1") | 0));
  const cache = caches.default;
  const cacheKey = new Request(`https://cache.tikke/sounds/index?lang=${lang}&page=${page}`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;
  const upstreamUrl = `${MYINSTANTS_BASE}/ko/index/${lang}/?page=${page}`;
  let html;
  try {
    html = await fetchUpstreamHtml(upstreamUrl);
  } catch (err) {
    return errorResponse(`upstream fetch failed: ${err.message}`, 502);
  }
  const items = parseInstants(html);
  const body = JSON.stringify({ lang, page, count: items.length, items });
  const res = new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      ...CORS_HEADERS
    }
  });
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
__name(handleIndex, "handleIndex");
async function handleSearch(url, ctx) {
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
  let html;
  try {
    html = await fetchUpstreamHtml(upstreamUrl);
  } catch (err) {
    return errorResponse(`upstream fetch failed: ${err.message}`, 502);
  }
  const items = parseInstants(html);
  const body = JSON.stringify({ q, page, count: items.length, items });
  const res = new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=1800",
      ...CORS_HEADERS
    }
  });
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
__name(handleSearch, "handleSearch");
async function handlePlay(request, url, ctx) {
  const u = url.searchParams.get("u");
  if (!u) return errorResponse("missing u", 400);
  let audioPath;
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
      ...range ? { "Range": range } : {}
    }
  });
  if (!upstream.ok && upstream.status !== 206) {
    return errorResponse(`upstream ${upstream.status}`, 502);
  }
  const contentType = upstream.headers.get("Content-Type") || "audio/mpeg";
  const headers = {
    "Content-Type": contentType,
    "Access-Control-Allow-Origin": "*",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=2592000, immutable"
  };
  const cl = upstream.headers.get("Content-Length");
  if (cl) headers["Content-Length"] = cl;
  const cr = upstream.headers.get("Content-Range");
  if (cr) headers["Content-Range"] = cr;
  const res = new Response(upstream.body, { status: upstream.status, headers });
  if (upstream.status === 200) {
    ctx.waitUntil(cache.put(cacheKey, res.clone()));
  }
  return res;
}
__name(handlePlay, "handlePlay");
async function handleSounds(request, ctx) {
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
__name(handleSounds, "handleSounds");

// src/routes/vip.ts
var KV_KEY2 = "vipEmails";
function checkAdmin2(request, env) {
  const auth = request.headers.get("Authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return !!env.ADMIN_SECRET && token === env.ADMIN_SECRET;
}
__name(checkAdmin2, "checkAdmin");
function normalize(email) {
  return email.trim().toLowerCase();
}
__name(normalize, "normalize");
async function readList(env) {
  const raw = await env.TIKKE_SETTINGS.get(KV_KEY2);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
__name(readList, "readList");
async function writeList(env, list) {
  await env.TIKKE_SETTINGS.put(KV_KEY2, JSON.stringify(list));
}
__name(writeList, "writeList");
async function handleVip(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === "GET" && path === "/vip/check") {
    const email = url.searchParams.get("email");
    if (!email) return errorResponse("missing email", 400);
    const list = await readList(env);
    return jsonResponse({ vip: list.includes(normalize(email)) });
  }
  if (request.method === "GET" && path === "/vip/list") {
    if (!checkAdmin2(request, env)) return errorResponse("Forbidden", 403);
    const list = await readList(env);
    return jsonResponse({ emails: list });
  }
  if (request.method === "POST" && path === "/vip") {
    if (!checkAdmin2(request, env)) return errorResponse("Forbidden", 403);
    const body = await request.json();
    if (!body.email?.trim()) return errorResponse("email \uD544\uC218", 400);
    const email = normalize(body.email);
    const list = await readList(env);
    if (!list.includes(email)) list.push(email);
    await writeList(env, list);
    return jsonResponse({ ok: true, emails: list });
  }
  if (request.method === "DELETE" && path === "/vip") {
    if (!checkAdmin2(request, env)) return errorResponse("Forbidden", 403);
    const body = await request.json();
    if (!body.email?.trim()) return errorResponse("email \uD544\uC218", 400);
    const email = normalize(body.email);
    const list = (await readList(env)).filter((e) => e !== email);
    await writeList(env, list);
    return jsonResponse({ ok: true, emails: list });
  }
  return new Response(null, { status: 405, headers: CORS_HEADERS });
}
__name(handleVip, "handleVip");

// src/lib/rank-cron.ts
import { createHash } from "node:crypto";
var STUDIO_DEVICE_ID = "7554000689589044756";
var STUDIO_INSTALL_ID = "7554001404097169173";
function md5Hex(text) {
  return createHash("md5").update(text).digest("hex");
}
__name(md5Hex, "md5Hex");
async function fetchRankList(sessionId, roomId, anchorId, gapInterval = -1) {
  const body = new URLSearchParams({
    room_id: roomId,
    rank_type: "8",
    // TypeDailyRank
    anchor_id: anchorId,
    gap_interval: String(gapInterval)
    // -1 = 전일 최종 데이터
  }).toString();
  const ssStub = md5Hex(body);
  const khronos = Math.floor(Date.now() / 1e3).toString();
  const urlParams = new URLSearchParams({
    aid: "8311",
    app_name: "tiktok_live_studio",
    device_id: STUDIO_DEVICE_ID,
    install_id: STUDIO_INSTALL_ID,
    channel: "studio",
    version_code: "1.27.0",
    device_platform: "windows",
    timezone_name: "Asia/Seoul",
    language: "ko-KR",
    app_language: "ko-KR",
    webcast_language: "ko-KR",
    priority_region: "kr",
    webcast_sdk_version: "1270",
    live_mode: "6"
  }).toString();
  const url = `https://webcast22-normal-c-alisg.tiktokv.com/webcast/ranklist/list/v2/?${urlParams}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json, text/plain, */*",
      Cookie: `sessionid=${sessionId}; sessionid_ss=${sessionId}; sid_tt=${sessionId}; store-idc=alisg; store-country-code=kr; tt-target-idc=alisg`,
      "x-ss-stub": ssStub,
      "x-khronos": khronos,
      "x-tt-store-region": "kr",
      "Sec-Fetch-Site": "cross-site"
    },
    body
  });
  if (!res.ok) {
    console.error(`[rank-cron] ranklist API ${res.status}`);
    return [];
  }
  const json = await res.json();
  const data = json?.data;
  const rankView = data?.rank_view;
  if (!rankView) {
    console.error("[rank-cron] rank_view missing", JSON.stringify(json).slice(0, 200));
    return [];
  }
  const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const periodEnd = rankView.next_period_time_stamp ?? 0;
  const ranks = rankView.ranks ?? [];
  const ownerRank = rankView.owner_rank;
  const entries = [];
  for (const r of ranks) {
    const u = r.user;
    if (!u?.id_str) continue;
    entries.push({
      broadcaster_unique_id: String(u.id_str),
      display_id: String(u.display_id ?? ""),
      nickname: String(u.nickname ?? ""),
      rank: Number(r.rank ?? 0),
      score: Number(r.score ?? 0),
      snapshot_date: today,
      period_end: periodEnd
    });
  }
  if (ownerRank) {
    const u = ownerRank.user;
    const uid = String(u?.id_str ?? "");
    if (uid && !entries.find((e) => e.broadcaster_unique_id === uid)) {
      entries.push({
        broadcaster_unique_id: uid,
        display_id: String(u?.display_id ?? ""),
        nickname: String(u?.nickname ?? ""),
        rank: Number(ownerRank.rank ?? 0),
        score: Number(ownerRank.score ?? 0),
        snapshot_date: today,
        period_end: periodEnd
      });
    }
  }
  return entries;
}
__name(fetchRankList, "fetchRankList");
async function upsertToSupabase(entries, supabaseUrl, supabaseKey) {
  const BATCH = 500;
  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = entries.slice(i, i + BATCH);
    const res = await fetch(`${supabaseUrl}/rest/v1/broadcaster_rank_snapshots`, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates"
      },
      body: JSON.stringify(batch)
    });
    if (!res.ok) {
      const text = await res.text();
      console.error(`[rank-cron] upsert batch ${i} failed ${res.status}: ${text.slice(0, 200)}`);
    } else {
      console.log(`[rank-cron] upserted batch ${i}~${i + batch.length - 1}`);
    }
  }
}
__name(upsertToSupabase, "upsertToSupabase");
async function updateActiveRoom(env, roomId, anchorId) {
  await env.TIKKE_SETTINGS.put("rank:active_room", JSON.stringify({ roomId, anchorId }));
}
__name(updateActiveRoom, "updateActiveRoom");
async function runRankCron(env) {
  const stripBom = /* @__PURE__ */ __name((s) => s.replace(/^﻿/, ""), "stripBom");
  const sessionId = stripBom(env.TIKTOK_SESSION_ID ?? "");
  const supabaseUrl = stripBom(env.SUPABASE_URL || "https://ihdubmvdpggiecnmhpsu.supabase.co");
  const supabaseKey = stripBom(env.SUPABASE_ANON_KEY ?? "");
  if (!sessionId) {
    console.error("[rank-cron] TIKTOK_SESSION_ID secret missing");
    return;
  }
  const stored = await env.TIKKE_SETTINGS.get("rank:active_room");
  const activeRoom = stored ? JSON.parse(stored) : null;
  const roomId = activeRoom?.roomId || env.TIKTOK_ROOM_ID;
  const anchorId = activeRoom?.anchorId || env.TIKTOK_ANCHOR_ID;
  if (!roomId || !anchorId) {
    console.error("[rank-cron] room/anchor not found in KV or env secrets");
    return;
  }
  console.log(`[rank-cron] start \u2014 roomId=${roomId} anchorId=${anchorId} (from KV: ${!!stored})`);
  const entries = await fetchRankList(sessionId, roomId, anchorId, -1);
  if (entries.length === 0) {
    console.log("[rank-cron] gap_interval=-1 empty, retry with gap_interval=0");
    const fallback = await fetchRankList(sessionId, roomId, anchorId, 0);
    if (fallback.length === 0) {
      console.error("[rank-cron] no entries collected");
      return;
    }
    await upsertToSupabase(fallback, supabaseUrl, supabaseKey);
    console.log(`[rank-cron] done (fallback) \u2014 ${fallback.length} entries`);
    return;
  }
  await upsertToSupabase(entries, supabaseUrl, supabaseKey);
  console.log(`[rank-cron] done \u2014 ${entries.length} entries`);
}
__name(runRankCron, "runRankCron");

// src/routes/voices.ts
var SB_URL2 = "https://ihdubmvdpggiecnmhpsu.supabase.co";
var SB_KEY2 = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";
var sbHeaders = {
  "apikey": SB_KEY2,
  "Authorization": `Bearer ${SB_KEY2}`,
  "Content-Type": "application/json"
};
async function sbFetch(path, options = {}) {
  return fetch(`${SB_URL2}${path}`, {
    ...options,
    headers: { ...sbHeaders, ...options.headers ?? {} }
  });
}
__name(sbFetch, "sbFetch");
async function handleVoices(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/voices/list" && request.method === "GET") {
    const userId = url.searchParams.get("user_id");
    if (!userId) return errorResponse("user_id required", 400);
    const res = await sbFetch(
      `/rest/v1/tikketone_voices?user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=50`
    );
    if (!res.ok) return errorResponse("DB error", 500);
    return jsonResponse(await res.json());
  }
  if (path === "/voices/create" && request.method === "POST") {
    const body = await request.json();
    if (!body.user_id || !body.name) return errorResponse("user_id, name required", 400);
    const res = await sbFetch("/rest/v1/tikketone_voices", {
      method: "POST",
      headers: { "Prefer": "return=representation" },
      body: JSON.stringify({
        user_id: body.user_id,
        name: body.name,
        engine: body.engine ?? "tikketone",
        status: "pending"
      })
    });
    if (!res.ok) return errorResponse("DB error", 500);
    const rows = await res.json();
    return jsonResponse(rows[0] ?? {});
  }
  if (path === "/voices/status" && request.method === "PUT") {
    const body = await request.json();
    if (!body.id || !body.status) return errorResponse("id, status required", 400);
    const update = {
      status: body.status,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (body.embedding_r2_key) update.embedding_r2_key = body.embedding_r2_key;
    if (body.audio_r2_key) update.audio_r2_key = body.audio_r2_key;
    if (body.size_bytes) update.size_bytes = body.size_bytes;
    if (body.error_message) update.error_message = body.error_message;
    const res = await sbFetch(`/rest/v1/tikketone_voices?id=eq.${encodeURIComponent(body.id)}`, {
      method: "PATCH",
      body: JSON.stringify(update)
    });
    if (!res.ok) return errorResponse("DB error", 500);
    return jsonResponse({ ok: true });
  }
  if (path.startsWith("/voices/") && request.method === "DELETE") {
    const id = path.split("/voices/")[1];
    if (!id) return errorResponse("id required", 400);
    await sbFetch(`/rest/v1/tikketone_voices?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE"
    });
    return jsonResponse({ ok: true });
  }
  if (path === "/voices/upload-url" && request.method === "POST") {
    const body = await request.json();
    if (!body.voice_id || !body.user_id) return errorResponse("voice_id, user_id required", 400);
    const storageKey = `${body.user_id}/${body.voice_id}/audio.wav`;
    const res = await fetch(`${SB_URL2}/storage/v1/object/sign/tikketone-voices/${storageKey}`, {
      method: "POST",
      headers: { ...sbHeaders, "x-upsert": "true" },
      body: JSON.stringify({ expiresIn: 300 })
    });
    if (!res.ok) {
      const err = await res.text();
      return errorResponse(`Storage error: ${err}`, 500);
    }
    const data = await res.json();
    return jsonResponse({
      uploadUrl: `${SB_URL2}/storage/v1${data.signedURL}`,
      storageKey
    });
  }
  if (path === "/voices/embedding-upload" && request.method === "POST") {
    const body = await request.json();
    if (!body.voice_id || !body.embedding_b64) return errorResponse("voice_id, embedding_b64 required", 400);
    const storageKey = `${body.user_id}/${body.voice_id}/embedding.bin`;
    const embeddingBytes = Uint8Array.from(atob(body.embedding_b64), (c) => c.charCodeAt(0));
    const uploadRes = await fetch(`${SB_URL2}/storage/v1/object/tikketone-voices/${storageKey}`, {
      method: "POST",
      headers: {
        ...sbHeaders,
        "Content-Type": "application/octet-stream",
        "x-upsert": "true"
      },
      body: embeddingBytes
    });
    if (!uploadRes.ok) return errorResponse("Embedding upload failed", 500);
    await sbFetch(`/rest/v1/tikketone_voices?id=eq.${encodeURIComponent(body.voice_id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: "ready",
        embedding_r2_key: storageKey,
        size_bytes: embeddingBytes.length,
        updated_at: (/* @__PURE__ */ new Date()).toISOString()
      })
    });
    return jsonResponse({ ok: true, storageKey });
  }
  if (path.startsWith("/voices/embedding/") && request.method === "GET") {
    const voiceId = path.split("/voices/embedding/")[1];
    const userId = url.searchParams.get("user_id");
    if (!voiceId || !userId) return errorResponse("voice_id, user_id required", 400);
    const storageKey = `${userId}/${voiceId}/embedding.bin`;
    const res = await fetch(`${SB_URL2}/storage/v1/object/sign/tikketone-voices/${storageKey}`, {
      method: "POST",
      headers: sbHeaders,
      body: JSON.stringify({ expiresIn: 3600 })
    });
    if (!res.ok) return errorResponse("Storage sign error", 500);
    const data = await res.json();
    return jsonResponse({ downloadUrl: `${SB_URL2}/storage/v1${data.signedURL}` });
  }
  return errorResponse("Not Found", 404);
}
__name(handleVoices, "handleVoices");

// src/durable/OverlayRoom.ts
var OverlayRoom = class {
  constructor(state) {
    this.config = {};
    this.createdBy = null;
    // 마지막 sync 상태 — 새 연결자에게 재전송
    this.lastSyncStates = {};
    this.state = state;
    void this.state.blockConcurrencyWhile(async () => {
      this.config = await this.state.storage.get("config") ?? {};
      this.createdBy = await this.state.storage.get("createdBy") ?? null;
      this.lastSyncStates = await this.state.storage.get("lastSyncStates") ?? {};
    });
  }
  static {
    __name(this, "OverlayRoom");
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.state.acceptWebSocket(server);
      const syncEvents = Object.values(this.lastSyncStates);
      if (syncEvents.length > 0) {
        try {
          server.send(JSON.stringify({ type: "events", events: syncEvents }));
        } catch {
        }
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === "/init" && request.method === "POST") {
      const body = await request.json();
      this.createdBy = body.userId;
      this.config = body.config ?? {};
      await this.state.storage.put("config", this.config);
      await this.state.storage.put("createdBy", this.createdBy);
      return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
    }
    if (url.pathname === "/info") {
      return new Response(JSON.stringify({
        clientCount: this.state.getWebSockets().length,
        createdBy: this.createdBy,
        config: this.config
      }), { headers: { "Content-Type": "application/json" } });
    }
    if (url.pathname === "/broadcast" && request.method === "POST") {
      const { events } = await request.json();
      const SYNC_TYPES = /* @__PURE__ */ new Set(["menu_board_sync", "timer_sync", "translation_config"]);
      let stateChanged = false;
      for (const ev of events) {
        const e = ev;
        if (e.type && SYNC_TYPES.has(e.type)) {
          this.lastSyncStates[e.type] = ev;
          stateChanged = true;
        }
      }
      if (stateChanged) {
        void this.state.storage.put("lastSyncStates", this.lastSyncStates);
      }
      this.broadcast(JSON.stringify({ type: "events", events }));
      return new Response(JSON.stringify({ sent: this.state.getWebSockets().length }), { headers: { "Content-Type": "application/json" } });
    }
    return new Response("Not Found", { status: 404 });
  }
  webSocketMessage(ws, message) {
    if (typeof message === "string") {
      if (message === "ping") {
        try {
          ws.send("pong");
        } catch {
        }
        return;
      }
      try {
        const parsed = JSON.parse(message);
        const allowed = /* @__PURE__ */ new Set([
          "chat",
          "gift",
          "like",
          "follow",
          "member",
          "share",
          "subscribe",
          "marquee",
          "fireworks",
          "clear",
          "video",
          "image",
          // 번역 자막: STT 결과 + 설정
          "translation",
          "translation_config",
          "translation_result",
          "translation_stop",
          "translation_start",
          // 메뉴판, 타이머
          "menu_board_sync",
          "timer_sync",
          // TOP GIFT
          "top-gift"
        ]);
        if (parsed.type && allowed.has(parsed.type)) {
          this.broadcastExcept(ws, message);
        }
      } catch {
      }
    }
  }
  webSocketClose() {
  }
  webSocketError() {
  }
  broadcast(msg) {
    for (const ws of this.state.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
      }
    }
  }
  broadcastExcept(sender, msg) {
    for (const ws of this.state.getWebSockets()) {
      if (ws !== sender) {
        try {
          ws.send(msg);
        } catch {
        }
      }
    }
  }
};

// src/index.ts
var src_default = {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runRankCron(env));
  },
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === "/health") return handleHealth(request, env);
      if (path === "/download") return handleDownload();
      if (path === "/league/cutoffs") return handleLeagueCutoffs();
      if (path === "/me") return handleMe(request, env);
      if (path === "/settings") return handleSettings(request, env);
      if (path.startsWith("/overlay/rooms")) return handleOverlayRooms(request, env);
      if (path === "/overlay" || path.startsWith("/overlay/")) {
        const segment = path.replace(/^\/overlay\/?/, "") || "chat";
        if (/^[a-z][a-z0-9-]*$/.test(segment)) {
          const assetUrl = new URL(request.url);
          assetUrl.pathname = `/overlay/${segment}.html`;
          const assetReq = new Request(assetUrl.toString(), {
            method: "GET",
            headers: { "Accept": "text/html" }
          });
          const res = await env.ASSETS.fetch(assetReq);
          if (res.status === 200) {
            return new Response(res.body, {
              status: 200,
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-cache, no-store, must-revalidate",
                "Access-Control-Allow-Origin": "*"
              }
            });
          }
        }
      }
      if (path === "/events/ingest") return handleEventsIngest(request, env);
      if (path === "/api/tts") return handleTTS(request, env);
      if (path === "/announcement") return handleAnnouncement(request, env);
      if (path === "/sounds/index" || path === "/sounds/search" || path === "/sounds/play") {
        return handleSounds(request, ctx);
      }
      if (path === "/vip" || path === "/vip/check" || path === "/vip/list") {
        return handleVip(request, env);
      }
      if (path.startsWith("/voices")) {
        return handleVoices(request, env);
      }
      if (path === "/admin/rank/collect" && request.method === "POST") {
        const secret = request.headers.get("x-admin-secret");
        if (!secret || secret !== env.ADMIN_SECRET) {
          return errorResponse("Forbidden", 403);
        }
        ctx.waitUntil(runRankCron(env));
        return jsonResponse({ ok: true, message: "rank cron triggered" });
      }
      if (path === "/admin/rank/update-room" && request.method === "POST") {
        const secret = request.headers.get("x-admin-secret");
        if (!secret || secret !== env.ADMIN_SECRET) {
          return errorResponse("Forbidden", 403);
        }
        const body = await request.json();
        if (!body.roomId || !body.anchorId) {
          return errorResponse("roomId and anchorId required", 400);
        }
        await updateActiveRoom(env, body.roomId, body.anchorId);
        return jsonResponse({ ok: true });
      }
      return errorResponse("Not Found", 404);
    } catch (err) {
      console.error("[worker] Unhandled error:", err);
      return jsonResponse({ error: "Internal Server Error" }, 500);
    }
  }
};

// ../../node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../node_modules/wrangler/templates/middleware/middleware-scheduled.ts
var scheduled = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  const url = new URL(request.url);
  if (url.pathname === "/__scheduled") {
    const cron = url.searchParams.get("cron") ?? "";
    await middlewareCtx.dispatch("scheduled", { cron });
    return new Response("Ran scheduled event");
  }
  const resp = await middlewareCtx.next(request, env);
  if (request.headers.get("referer")?.endsWith("/__scheduled") && url.pathname === "/favicon.ico" && resp.status === 500) {
    return new Response(null, { status: 404 });
  }
  return resp;
}, "scheduled");
var middleware_scheduled_default = scheduled;

// ../../node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    return Response.json(error, {
      status: 500,
      headers: { "MF-Experimental-Error-Stack": "true" }
    });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-GDIcK1/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_scheduled_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = src_default;

// ../../node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-GDIcK1/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  OverlayRoom,
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=index.js.map
