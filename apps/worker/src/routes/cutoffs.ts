// 리그 조각컷 API — Supabase 직접 쿼리 (Cloudflare Cache 적용)
import { CORS_HEADERS } from "../lib/cors";

const SB_URL = atob("aHR0cHM6Ly94c2FidGdza2V5a3Bpb2prZGRxbC5zdXBhYmFzZS5jbw==");
const SB_KEY = atob("ZXlKaGJHY2lPaUpJVXpJMU5pSXNJblI1Y0NJNklrcFhWQ0o5LmV5SnBjM01pT2lKemRYQmhZbUZ6WlNJc0luSmxaaUk2SW5oellXSjBaM05yWlhscmNHbHZhbXRrWkhGc0lpd2ljbTlzWlNJNkltRnViMjRpTENKcFlYUWlPakUzTlRneE9UTTVNellzSW1WNGNDSTZNakEzTXpjMk9Ua3pObjAuT0w2TXpSWTVjbjRzN3gtSENXT0RvcTQ2ZFd5WVp1eUxIR1JfRjhVZXhCRQ==");
const CACHE_KEY = "https://tikke-worker.tikke.workers.dev/league/cutoffs";
const CACHE_TTL = 180;

const SB_HEADERS = { "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}` };

async function fetchFromSupabase(): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

  const [todayRes, yestRes, samRes] = await Promise.all([
    fetch(`${SB_URL}/rest/v1/league_cutoffs?league_date=eq.${today}&order=id.desc&limit=500`, { headers: SB_HEADERS }),
    fetch(`${SB_URL}/rest/v1/league_cutoffs?league_date=eq.${yesterday}&history_yn=eq.Y`, { headers: SB_HEADERS }),
    fetch(`${SB_URL}/rest/v1/league_cutoffs?league_date=eq.${yesterday}&history_yn=is.null&order=created_at.desc&limit=200`, { headers: SB_HEADERS }),
  ]);

  type Row = { class_type: number; percentile: number; cutoff_score: number; league_tier_id: string; created_at: string };
  const allToday = (await todayRes.json()) as Row[];
  const yestRows = (await yestRes.json()) as Row[];
  const samRows = (await samRes.json()) as Row[];

  const latestByKey = new Map<string, Row>();
  for (const r of allToday) {
    const k = `${r.class_type}_${r.percentile}`;
    if (!latestByKey.has(k)) latestByKey.set(k, r);
  }
  const todayRows = Array.from(latestByKey.values());

  const nowSec = new Date().getUTCHours() * 3600 + new Date().getUTCMinutes() * 60;
  const groups = [...new Set(samRows.map((r) => r.created_at))];
  const closestTs = groups.reduce((best, ts) => {
    const sec = new Date(ts).getUTCHours() * 3600 + new Date(ts).getUTCMinutes() * 60;
    const bSec = new Date(best).getUTCHours() * 3600 + new Date(best).getUTCMinutes() * 60;
    return Math.abs(sec - nowSec) < Math.abs(bSec - nowSec) ? ts : best;
  }, groups[0] ?? "");
  const samFiltered = samRows.filter((r) => r.created_at === closestTs);

  const toEntry = (r: Row) => ({ class_type: r.class_type, percentile: r.percentile, cutoff_score: r.cutoff_score, league_tier_id: r.league_tier_id });
  const result: Record<string, unknown> = {};
  const classTypes = [...new Set([...todayRows, ...yestRows].map((r) => r.class_type))];
  for (const ct of classTypes) {
    result[String(ct)] = {
      today: todayRows.filter((r) => r.class_type === ct).map(toEntry),
      yesterday: yestRows.filter((r) => r.class_type === ct).map(toEntry),
      yesterdaySameTime: samFiltered.filter((r) => r.class_type === ct).map(toEntry),
    };
  }
  return JSON.stringify(result);
}

export async function handleLeagueCutoffs(): Promise<Response> {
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
      cache.put(new Request(CACHE_KEY + ":stale"), new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "max-age=86400" } })),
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
