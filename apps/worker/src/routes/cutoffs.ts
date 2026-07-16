// 리그 조각컷 API — Tikke Supabase 직접 쿼리 (Cloudflare Cache 적용)
import { CORS_HEADERS } from "../lib/cors";

const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";
const CACHE_KEY = "https://tikke-worker.tikke.workers.dev/league/cutoffs?v=3";
const CACHE_TTL = 180;

const SB_HEADERS = { "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}` };

async function fetchFromSupabase(): Promise<string> {
  const kstNow = Date.now() + 9 * 3600 * 1000;
  const today = new Date(kstNow).toISOString().slice(0, 10);
  const yesterday = new Date(kstNow - 86400000).toISOString().slice(0, 10);

  const [todayRes, yestRes, samRes] = await Promise.all([
    fetch(`${SB_URL}/rest/v1/league_cutoffs?league_date=eq.${today}&order=created_at.desc&limit=1000`, { headers: SB_HEADERS }),
    fetch(`${SB_URL}/rest/v1/league_cutoffs?league_date=eq.${yesterday}&history_yn=eq.Y`, { headers: SB_HEADERS }),
    fetch(`${SB_URL}/rest/v1/league_cutoffs?league_date=eq.${yesterday}&history_yn=is.null&order=created_at.desc&limit=1000`, { headers: SB_HEADERS }),
  ]);

  type Row = { class_type: number; percentile: number; cutoff_score: number; league_tier_id: string; created_at: string; source: string; estimated?: boolean };
  const allToday = (await todayRes.json()) as Row[];
  const yestRows = (await yestRes.json()) as Row[];
  const samRows = (await samRes.json()) as Row[];

  // 같은 (class_type, percentile)에 tier 라벨 변종·재수집으로 여러 행이 쌓이고, 가끔 비정상 저점
  // (stale 방이 돌려준 옛 값)·고점이 섞인다. created_at 최신을 고르면 늦게 온 쓰레기값이 좋은 값을
  // 덮어버린다(예: 2678을 11이 이김). → 퍼센타일별 MAX 채택(컷오프는 하루 중 상승만 하므로 최댓값이
  // 진실에 가장 근접, 단발 저점 무시) 후, 퍼센타일 단조성(낮은 % = 높은 컷)을 강제해 비정상 고점도 제거.
  const clean = (rows: Row[]): Row[] => {
    const byClass = new Map<number, Map<number, Row>>();
    for (const r of rows) {
      let pm = byClass.get(r.class_type);
      if (!pm) { pm = new Map(); byClass.set(r.class_type, pm); }
      const cur = pm.get(r.percentile);
      if (!cur) { pm.set(r.percentile, r); continue; }
      // 외부 미러(ext) 소스 우선(있으면 그 값으로 표시). 같은 소스 등급끼리는 MAX 채택.
      const curTd = cur.source === "ext", rTd = r.source === "ext";
      if (rTd && !curTd) pm.set(r.percentile, r);
      else if (rTd === curTd && r.cutoff_score > cur.cutoff_score) pm.set(r.percentile, r);
    }
    const out: Row[] = [];
    for (const pm of byClass.values()) {
      const sorted = [...pm.values()].sort((a, b) => a.percentile - b.percentile);
      let ceil = Infinity; // 낮은 퍼센타일(=높은 컷)부터. 이후 값은 이보다 클 수 없음.
      for (const r of sorted) {
        if (r.cutoff_score <= ceil) { out.push(r); ceil = r.cutoff_score; }
        // else: 단조성 위반(높은 %인데 더 큰 컷) → 비정상치로 버림
      }
    }
    return out;
  };

  // 캐논 % 컷 보간 추정 — harvester가 모으는 임의 % 행(앵커 공식 gap의 실측점)은 소비자가
  // 버리던 데이터인데, 전부 (퍼센타일→컷) 곡선 위의 점이다. 캐논 %의 실측이 stale할 때
  // 근접한 두 점 사이 선형 보간으로 추정하고, 컷은 하루 중 상승만 하므로 실측과 추정 중
  // MAX 채택(기존 clean 원칙과 동일). 곡선이 볼록(1%로 갈수록 급등)이라 먼 점 사이 보간은
  // 과대추정 위험 → 양쪽 이웃 모두 ±8%p 이내일 때만.
  const CANON_GROUPS: Array<{ min: number; max: number; pcts: number[] }> = [
    { min: 1800, max: 2000, pcts: [1, 10, 20, 60] },
    { min: 1100, max: 1500, pcts: [1, 10, 20, 70] },
    { min: 600, max: 1000, pcts: [10, 20, 80] },
    { min: 100, max: 500, pcts: [10, 20] },
  ];
  const estimateCanon = (rows: Row[]): Row[] => {
    const byClass = new Map<number, Row[]>();
    for (const r of rows) {
      const list = byClass.get(r.class_type) ?? [];
      list.push(r);
      byClass.set(r.class_type, list);
    }
    const out = [...rows];
    for (const [ct, list] of byClass) {
      const canon = CANON_GROUPS.find((c) => ct >= c.min && ct <= c.max)?.pcts ?? [];
      for (const p of canon) {
        const lo = list.filter((r) => r.percentile < p && p - r.percentile <= 8).sort((a, b) => b.percentile - a.percentile)[0];
        const hi = list.filter((r) => r.percentile > p && r.percentile - p <= 8).sort((a, b) => a.percentile - b.percentile)[0];
        if (!lo || !hi) continue;
        const t = (p - lo.percentile) / (hi.percentile - lo.percentile);
        const est = Math.round(lo.cutoff_score + t * (hi.cutoff_score - lo.cutoff_score));
        const cur = list.find((r) => r.percentile === p);
        if (cur && cur.cutoff_score >= est) continue; // 실측이 이미 크거나 같음 — 유지
        const tier = cur?.league_tier_id || lo.league_tier_id || hi.league_tier_id;
        const row: Row = { class_type: ct, percentile: p, cutoff_score: est, league_tier_id: tier, created_at: (lo.created_at > hi.created_at ? lo.created_at : hi.created_at), source: "est", estimated: true };
        const i = out.findIndex((r) => r.class_type === ct && r.percentile === p);
        if (i >= 0) out[i] = row; else out.push(row);
      }
    }
    return out;
  };

  const todayRows = estimateCanon(clean(allToday));
  const yestClean = clean(yestRows);

  const nowSec = new Date().getUTCHours() * 3600 + new Date().getUTCMinutes() * 60;
  const groups = [...new Set(samRows.map((r) => r.created_at))];
  const closestTs = groups.reduce((best, ts) => {
    const sec = new Date(ts).getUTCHours() * 3600 + new Date(ts).getUTCMinutes() * 60;
    const bSec = new Date(best).getUTCHours() * 3600 + new Date(best).getUTCMinutes() * 60;
    return Math.abs(sec - nowSec) < Math.abs(bSec - nowSec) ? ts : best;
  }, groups[0] ?? "");
  const samFiltered = samRows.filter((r) => r.created_at === closestTs);

  const toEntry = (r: Row) => ({ class_type: r.class_type, percentile: r.percentile, cutoff_score: r.cutoff_score, league_tier_id: r.league_tier_id, ...(r.estimated ? { estimated: true } : {}) });
  const result: Record<string, unknown> = {};
  const classTypes = [...new Set([...todayRows, ...yestClean].map((r) => r.class_type))];
  for (const ct of classTypes) {
    result[String(ct)] = {
      today: todayRows.filter((r) => r.class_type === ct).map(toEntry),
      yesterday: yestClean.filter((r) => r.class_type === ct).map(toEntry),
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
