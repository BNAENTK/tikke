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
// v4: 최신 배치 하나만 쓰던 것을 하루치 병합으로 바꿨다. 키를 올려야 :stale(24시간) 폴백에
// 남아 있는 옛 2행짜리 응답이 안 나간다.
const CACHE_KEY = "https://tikke-worker.tikke.workers.dev/league/rankings?v=4"; // v4: 리그별 어제 폴백 + 하루치 병합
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

// 한 리그의 하루치 관측을 전부 합쳐 순위표를 만든다.
//
// 예전엔 updated_at 이 가장 최신인 배치 하나만 취했다. 과거 오염 배치(해외 순위표)를 피하려던
// 것인데, 앵커 한 명이 주는 rank_view.ranks 는 순위표 전체가 아니라 자기 주변 구간이라
// 배치 하나가 1~40행짜리다. 그래서 A1 은 하루 184행을 모아 놓고도 2행만 나갔다
// (2026-08-03 실측: 184행이 43배치로 흩어짐, 최신 배치 2행 = 순위 98·99).
//
// 오염 방어는 쓰기 쪽(rank-cron 의 앵커 신뢰·명단 겹침·점수 규모 가드)이 맡는다. 읽기 쪽에서
// 배치를 버리는 건 오염 대신 데이터를 버리는 짓이었다. region='kr' 필터도 그대로 걸려 있다.
//
// 행은 방송인당 하루 1행(upsert)이라 중복은 없다. 다만 관측 시각이 제각각이라 rank 값끼리
// 어긋날 수 있으므로(같은 순위가 둘) 점수 내림차순으로 다시 세워 순위를 매긴다.
function pickLeagueRows(list: SnapRow[]): RankEntry[] {
  if (!list.length) return [];
  const byBroadcaster = new Map<string, SnapRow>();
  for (const r of list) {
    const prev = byBroadcaster.get(r.broadcaster_unique_id);
    if (!prev || r.updated_at > prev.updated_at) byBroadcaster.set(r.broadcaster_unique_id, r);
  }
  return Array.from(byBroadcaster.values())
    .filter((r) => Number(r.score) > 0)
    .sort((a, b) => b.score - a.score || a.rank - b.rank)
    .slice(0, TOP_N)
    .map((r, i) => ({ rank: i + 1, score: r.score, nickname: r.nickname ?? "", display_id: r.display_id ?? "" }));
}

function groupByClass(rows: SnapRow[]): Map<number, SnapRow[]> {
  const m = new Map<number, SnapRow[]>();
  for (const r of rows) { if (r.class_type == null) continue; const a = m.get(r.class_type); if (a) a.push(r); else m.set(r.class_type, [r]); }
  return m;
}

async function fetchRankingsBody(): Promise<string> {
  const today = kstDate(0);
  const yesterday = kstDate(-1);
  const [todayRows, yRows] = await Promise.all([fetchSnapshots(today), fetchSnapshots(yesterday)]);
  const todayByClass = groupByClass(todayRows);
  const yByClass = groupByClass(yRows);
  const out: Record<number, LeagueBlock> = {};
  for (const ct of ALL_CLASS_TYPES) {
    // 리그별로 오늘 데이터가 있으면 오늘, 없으면 어제로 폴백 (전체 폴백 아님 — 리그마다 개별)
    const todayRowsCt = pickLeagueRows(todayByClass.get(ct) ?? []);
    if (todayRowsCt.length) { out[ct] = { tier: TIER_BY_CLASS[ct], date: today, rows: todayRowsCt }; continue; }
    const yRowsCt = pickLeagueRows(yByClass.get(ct) ?? []);
    out[ct] = { tier: TIER_BY_CLASS[ct], date: yRowsCt.length ? yesterday : today, rows: yRowsCt };
  }
  return JSON.stringify(out);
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
