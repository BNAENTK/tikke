// 리그 순위 리스트 API — broadcaster_rank_snapshots 를 리그별 순위표로 서빙 (Cloudflare Cache)
//
// 데이터는 rank-cron.ts saveLeagueRanks() 가 이미 수집 저장한다(여기선 서빙만).
// 주의: (broadcaster_unique_id, snapshot_date) 유니크라 방송인은 유니크하지만
// 여러 cron 수집 시점이 겹쳐 같은 rank 값이 여러 방송인에 붙는다(A1 kr 220행, max_rank 99).
// → broadcaster 별 최신(updated_at) 1행만 남기고 rank asc + score desc 로 재정렬한다.
import { CORS_HEADERS } from "../lib/cors";

const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";
// 응답 구조 변경 시마다 v 를 올릴 것 — 안 올리면 배포 후에도 이전 형태가 계속 서빙된다.
const CACHE_KEY = "https://tikke-worker.tikke.workers.dev/league/rankings?v=2"; // v2: broadcaster dedup → 최신 배치 선택(오염 제외)
const CACHE_TTL = 120; // tikdo 배치 갱신에 맞춰 2분 (rank-cron */5 근본 주기 안에서 최신 근접)
const SB_HEADERS = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` };

// class_type → 리그 라벨 (cutoffs.ts 와 동일 고정 맵. league_tier_id 비어도 정확한 이름 보장)
const TIER_BY_CLASS: Record<number, string> = {
  2000: "A1", 1900: "A2", 1800: "A3",
  1500: "B1", 1400: "B2", 1300: "B3", 1200: "B4", 1100: "B5",
  1000: "C1", 900: "C2", 800: "C3", 700: "C4", 600: "C5",
  500: "D1", 400: "D2", 300: "D3", 200: "D4", 100: "D5",
};
const ALL_CLASS_TYPES = Object.keys(TIER_BY_CLASS).map(Number).sort((a, b) => b - a);
const TOP_N = 100;

interface SnapRow {
  broadcaster_unique_id: string;
  display_id: string | null;
  nickname: string | null;
  rank: number;
  score: number;
  class_type: number | null;
  region: string | null;
  updated_at: string;
}
interface RankEntry { rank: number; score: number; nickname: string; display_id: string }
interface LeagueBlock { tier: string; date: string; rows: RankEntry[] }

function kstDate(offsetDays = 0): string {
  const kst = new Date(Date.now() + 9 * 3600 * 1000 + offsetDays * 86400 * 1000);
  return kst.toISOString().slice(0, 10);
}

// 하루치 전 리그 스냅샷을 region=kr 로 페이징 수집
async function fetchSnapshots(day: string): Promise<SnapRow[]> {
  const rows: SnapRow[] = [];
  for (let offset = 0; offset < 40000; offset += 1000) {
    const res = await fetch(
      `${SB_URL}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${day}&class_type=not.is.null&region=eq.kr` +
        `&select=broadcaster_unique_id,display_id,nickname,rank,score,class_type,region,updated_at` +
        `&order=class_type.asc,rank.asc&limit=1000&offset=${offset}`,
      { headers: SB_HEADERS },
    );
    if (!res.ok) break;
    const batch = (await res.json()) as SnapRow[];
    rows.push(...batch);
    if (batch.length < 1000) break;
  }
  return rows;
}

// class_type 별로 **가장 최근 배치(순위표 1개)** 만 쓴다.
// broadcaster dedup 방식은 여러 배치를 섞어 과거 오염 배치(해외 순위표)가 상위에 남았다.
// rank-cron 가드 배포 후 최신 배치는 정상이고, 오염은 항상 과거 특정 시각이므로
// 최신 updated_at 배치만 취하면 오염이 자동 제외된다(tikdo 도 최신 순위표를 보여준다).
function buildLeagues(rows: SnapRow[], day: string): Record<number, LeagueBlock> {
  const byClass = new Map<number, SnapRow[]>();
  for (const r of rows) {
    if (r.class_type == null) continue;
    const arr = byClass.get(r.class_type);
    if (arr) arr.push(r); else byClass.set(r.class_type, [r]);
  }
  const out: Record<number, LeagueBlock> = {};
  for (const ct of ALL_CLASS_TYPES) {
    const list = byClass.get(ct) ?? [];
    let rows2: RankEntry[] = [];
    if (list.length) {
      // 최신 배치 = 최대 updated_at 을 가진 행들. 그 배치 하나가 곧 순위표 99명.
      let latest = "";
      for (const r of list) if (r.updated_at > latest) latest = r.updated_at;
      rows2 = list
        .filter((r) => r.updated_at === latest)
        .sort((a, b) => a.rank - b.rank || b.score - a.score)
        .slice(0, TOP_N)
        .map((r) => ({ rank: r.rank, score: r.score, nickname: r.nickname ?? "", display_id: r.display_id ?? "" }));
    }
    out[ct] = { tier: TIER_BY_CLASS[ct], date: day, rows: rows2 };
  }
  return out;
}

async function fetchRankingsBody(): Promise<string> {
  const today = kstDate(0);
  const yesterday = kstDate(-1);
  let rows = await fetchSnapshots(today);
  // 오늘 수집이 아직 비어있는 리그가 많으면 어제 스냅샷으로 폴백해 빈 페이지를 피한다
  const todayLeagues = new Set(rows.filter((r) => r.class_type != null).map((r) => r.class_type));
  let usedDay = today;
  if (todayLeagues.size < 6) {
    rows = await fetchSnapshots(yesterday);
    usedDay = yesterday;
  }
  const leagues = buildLeagues(rows, usedDay);
  return JSON.stringify(leagues);
}

export async function handleLeagueRankings(): Promise<Response> {
  const cache = caches.default;
  const cacheReq = new Request(CACHE_KEY);

  const cached = await cache.match(cacheReq);
  if (cached) {
    const body = await cached.text();
    return new Response(body, { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
  try {
    const body = await fetchRankingsBody();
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
