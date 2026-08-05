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
// v5: 행에 보유 조각(owned) 추가.
// v6: 일관성 미달 시 신선 창(6h) 재검사 — 낡은 자정 관측이 옳은 보드를 가리던 것 해제.
// v7: 순위표 점수 100 단위 반올림(1,000 미만 제외).
// v8: TOP_N 100 → 200.
const CACHE_KEY = "https://tikke-worker.tikke.workers.dev/league/rankings?v=8";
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
// 한 앵커의 관측은 항상 99명이지만 하루치를 합치면 리그당 139~309명이 쌓인다
// (2026-08-04 실측). 100 에서 자르면 그 절반을 버리는 셈이라 200 으로 올린다 —
// 외부 콘솔도 200명을 보여준다. 리그 인원 역산·컷 계산도 목록이 길수록 정확해진다.
const TOP_N = 200;

// 순위표 점수는 100 단위로 반올림해 내보낸다(외부 표기와 동일하게 맞춤).
// 1,000 미만은 건드리지 않는다 — 하위 리그는 점수가 두 자릿수까지 내려가는데
// 거기서 100 단위로 자르면 값이 통째로 사라진다(D5 하위권은 한 자릿수도 있다).
// **조각컷에는 절대 적용하지 않는다.** D5 20% 컷이 25 라, 반올림하면 0 또는 100 이 되어
// 조각 판정이 뒤집힌다.
const SCORE_ROUND_MIN = 1000;
function roundScore(v: number): number {
  return v >= SCORE_ROUND_MIN ? Math.round(v / 100) * 100 : v;
}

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
interface RankEntry {
  rank: number; score: number; nickname: string; display_id: string;
  /** 누적 보유 조각. 없으면 null — 점수로 계산되는 값이 아니라 TikTok 이 준 것만 쓴다 */
  owned: number | null;
}
interface LeagueBlock {
  tier: string; date: string; rows: RankEntry[];
  /** 관측이 서로 어긋나 표시를 보류한 리그. rows 가 비는 이유가 "데이터 없음"과 다르다 */
  suppressed?: boolean;
}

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

// display_id → 누적 보유 조각. 틱두가 행마다 보여 주는 "조각: N" 과 같은 값이다.
//
// 이건 순위표 점수로 계산할 수 없다 — 이번 라운드에 딴 조각(score vs 컷)과 달리 누적 보유량이라
// TikTok 이 준 것만 쓸 수 있다. 앵커 자신의 rank_view 에서만 나오므로 커버리지가 낮다
// (2026-08-04 실측: 오늘치 1,531행 중 54행). 값이 있는 행만 표시하고 없으면 숨긴다.
//
// 이 조회가 실패해도 순위표 자체는 나가야 한다. 조각은 부가 정보다.
async function fetchOwnedFragments(): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  try {
    for (let offset = 0; offset < 20000; offset += 1000) {
      const res = await fetch(
        `${SB_URL}/rest/v1/user_league_data?owned_fragments=not.is.null` +
          `&select=unique_id,owned_fragments&limit=1000&offset=${offset}`,
        { headers: SB_HEADERS },
      );
      if (!res.ok) break;
      const batch = (await res.json()) as { unique_id: string | null; owned_fragments: number | null }[];
      for (const r of batch) {
        if (r.unique_id && typeof r.owned_fragments === "number") m.set(r.unique_id, r.owned_fragments);
      }
      if (batch.length < 1000) break;
    }
  } catch (e) {
    console.error("[rankings] 보유 조각 조회 실패:", String(e).slice(0, 120));
  }
  return m;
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
// 한 리그에 서로 다른 보드가 섞였는지 본다.
// 같은 순위표라면 순위가 내려갈수록 점수가 낮아야 한다. 다른 지역 보드가 섞이면 이 관계가
// 깨진다(2026-08-03 실측 A1: 95~99위가 5만점인데 26위가 500점 — 불가능한 조합).
// 순위 오름차순으로 놓고 점수가 비증가인 가장 긴 부분수열을 남긴다. 소수파 보드가 떨어져 나간다.
function keepCoherent(rows: SnapRow[]): SnapRow[] {
  if (rows.length < 2) return rows;
  const a = [...rows].sort((x, y) => x.rank - y.rank || y.score - x.score);
  // tails[k] = 길이 k+1인 비증가 수열의 마지막 점수 중 가장 큰 값 (그리디 + 이진탐색)
  const tails: number[] = [];
  const tailIdx: number[] = [];
  const prev: number[] = new Array(a.length).fill(-1);
  for (let i = 0; i < a.length; i++) {
    const v = a[i].score;
    // v 이상인 마지막 자리를 찾는다 → 비증가 유지
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] >= v) lo = mid + 1; else hi = mid; }
    tails[lo] = v;
    tailIdx[lo] = i;
    prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
  }
  const out: SnapRow[] = [];
  for (let i = tailIdx[tails.length - 1]; i >= 0; i = prev[i]) out.push(a[i]);
  return out.reverse();
}

// 하루치를 방송인 단위로 합쳐 순위표를 만든다. 관측 시각이 제각각이라 rank 값끼리 어긋날 수
// 있으므로 점수 내림차순으로 다시 세운다. 다만 합치기 전에 일관성 검사를 통과해야 한다 —
// 섞인 보드를 점수순으로 세우면 남의 리그 상위권이 우리 1위로 올라온다(실측 사고).
const COHERENT_MIN_RATIO = 0.6;
// 비율 미달 시 재검사에 쓰는 신선 창(넓은 것부터). 최신 배치 기준 이 시간 안의 관측만 남긴다.
// 하나로 고정하면 안 된다 — 새벽엔 자정 배치와 최신 배치가 4.5시간 차라 6h 창이 못 거르고,
// 저녁엔 낮 관측이 전부 유효라 좁은 창이 멀쩡한 행을 버린다. 넓은 창부터 통과하는 것을 쓴다.
const FRESH_RETRY_WINDOWS_MS = [6, 3, 1, 0.25].map((h) => h * 3600 * 1000);
// 재검사로 살린 보드의 최소 인원. 2~3명짜리 "순위표"는 없느니만 못하다
// (과거 v4 이전에 A1 이 2행만 나가던 사고의 재현 방지). 미달이면 보류를 유지한다.
const FRESH_RETRY_MIN_ROWS = 10;

function toRows(coherent: SnapRow[], owned: Map<string, number>): RankEntry[] {
  return coherent
    .sort((a, b) => b.score - a.score || a.rank - b.rank)
    .slice(0, TOP_N)
    .map((r, i) => ({
      rank: i + 1, score: roundScore(r.score),
      nickname: r.nickname ?? "", display_id: r.display_id ?? "",
      owned: owned.get(r.display_id ?? "") ?? null,
    }));
}

function pickLeagueRows(list: SnapRow[], owned: Map<string, number>): { rows: RankEntry[]; suppressed: boolean } {
  if (!list.length) return { rows: [], suppressed: false };
  const byBroadcaster = new Map<string, SnapRow>();
  for (const r of list) {
    const prev = byBroadcaster.get(r.broadcaster_unique_id);
    if (!prev || r.updated_at > prev.updated_at) byBroadcaster.set(r.broadcaster_unique_id, r);
  }
  const uniq = Array.from(byBroadcaster.values()).filter((r) => Number(r.score) > 0);
  if (!uniq.length) return { rows: [], suppressed: false };
  const coherent = keepCoherent(uniq);
  if (coherent.length >= uniq.length * COHERENT_MIN_RATIO) {
    return { rows: toRows(coherent, owned), suppressed: false };
  }
  // 비율 미달의 두 원인: (a) 해외 보드가 섞임, (b) 리셋 직후의 낡은 관측이 섞임.
  // A1 실측(2026-08-04): 자정 00:02 관측 ~117명이 점수 수백~수천으로 남아 있고
  // 새벽 최신 배치가 진짜 보드(1위 111만)를 갖고 있어 51.7%로 미달 — 옳은 보드까지 숨겨졌다.
  // 낡은 관측은 최신 배치보다 시각이 한참 뒤처지므로, 신선한 행만 남겨 다시 검사한다.
  // 해외 오염은 최근에 저장된 행이라 이 재검사로는 살아나지 않는다(쓰기 쪽 가드가 1차 방어).
  const maxT = Math.max(...uniq.map((r) => Date.parse(r.updated_at)));
  for (const win of FRESH_RETRY_WINDOWS_MS) {
    const fresh = uniq.filter((r) => maxT - Date.parse(r.updated_at) <= win);
    if (fresh.length < 2 || fresh.length >= uniq.length) continue; // 안 걸러졌으면 다음 창
    const cohFresh = keepCoherent(fresh);
    if (cohFresh.length >= fresh.length * COHERENT_MIN_RATIO && cohFresh.length >= FRESH_RETRY_MIN_ROWS) {
      return { rows: toRows(cohFresh, owned), suppressed: false };
    }
  }
  // 남은 비율이 너무 낮으면 어느 쪽이 진짜인지 판단할 근거가 없다. 틀린 값을 그럴듯하게
  // 보여주느니 비워 둔다 — 조각 계산까지 이 표를 쓰므로 오염이 그대로 번진다.
  // 이때는 suppressed 로 알린다. 화면에서 "데이터 없음"과 같아 보이면 고장으로 읽힌다.
  return { rows: [], suppressed: true };
}

function groupByClass(rows: SnapRow[]): Map<number, SnapRow[]> {
  const m = new Map<number, SnapRow[]>();
  for (const r of rows) { if (r.class_type == null) continue; const a = m.get(r.class_type); if (a) a.push(r); else m.set(r.class_type, [r]); }
  return m;
}

async function fetchRankingsBody(): Promise<string> {
  const today = kstDate(0);
  const yesterday = kstDate(-1);
  const [todayRows, yRows, owned] = await Promise.all([
    fetchSnapshots(today), fetchSnapshots(yesterday), fetchOwnedFragments(),
  ]);
  const todayByClass = groupByClass(todayRows);
  const yByClass = groupByClass(yRows);
  const out: Record<number, LeagueBlock> = {};
  for (const ct of ALL_CLASS_TYPES) {
    // 리그별로 오늘 데이터가 있으면 오늘, 없으면 어제로 폴백 (전체 폴백 아님 — 리그마다 개별)
    const t = pickLeagueRows(todayByClass.get(ct) ?? [], owned);
    if (t.rows.length) { out[ct] = { tier: TIER_BY_CLASS[ct], date: today, rows: t.rows }; continue; }
    const y = pickLeagueRows(yByClass.get(ct) ?? [], owned);
    out[ct] = {
      tier: TIER_BY_CLASS[ct], date: y.rows.length ? yesterday : today, rows: y.rows,
      // 오늘·어제 중 한 번이라도 보류가 걸렸으면 알린다
      suppressed: t.suppressed || y.suppressed,
    };
  }
  return JSON.stringify(out);
}

/**
 * fresh=1 이면 캐시를 건너뛰고 DB 에서 다시 만든다 — 정기 점검용.
 *
 * 점검 스크립트가 그냥 호출하면 최대 2분 전 응답을 보게 되고, "지금 상태"를 판정하는
 * 도구가 과거를 보는 셈이 된다(2026-08-05 K 지적). 값을 새로 만든 뒤 캐시도 같이 갱신하므로
 * 일반 사용자 요청이 이 때문에 느려지지 않는다.
 */
export async function handleLeagueRankings(fresh = false): Promise<Response> {
  const cache = caches.default;
  const cacheReq = new Request(CACHE_KEY);

  const cached = fresh ? null : await cache.match(cacheReq);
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
