// 리그 조각컷 API — Tikke Supabase 직접 쿼리 (Cloudflare Cache 적용)
//
// 재구성 원칙 (2026-07-30 재설계, 실데이터 검증 기반):
//  1) 컷은 하루 중 상승만 한다 → 퍼센타일별 MAX 채택.
//  2) 퍼센타일마다 측정 시각이 다르다(리그당 앵커가 적어 한 번에 한 % 밖에 못 읽음).
//     이른 시각 측정값은 "지금" 기준 과소평가 → 어제 같은 %의 intraday 성장곡선으로 정규화.
//  3) 앵커 에코 제거 — 동일 cutoff_score가 넓은 퍼센타일 범위(스팬 25%p+, 4개+)에 복제된 것은
//     곡선 위의 점이 아니라 한 앵커의 점수가 라벨만 바뀌며 반복 기록된 것.
//  4) 이상치 배제 — 어제 동일 % 대비 3배 초과는 버린다.
//  5) 결측/부실 캐논은 리그 진행률(신뢰 실측들의 오늘/어제마감 중위값)로 추정하고 estimated 표시.
//  6) 마지막에 단조 하한 리프트(높은%→낮은% 누적최대). cutoff(낮은%) >= cutoff(높은%)는 정의상 성립하므로
//     stale로 낮게 남은 값을 하한까지 끌어올린다. **행을 삭제하지 않는다** — 구버전의 탐욕 절단은
//     자정 직후 찍힌 1% 값(거의 0)을 앵커로 삼아 정상값 전부를 버려서 `1%=1089` 한 줄만 남겼다.
//
// estimated=true는 "실측이 아닌 추정"이다. 실측(유지컷 등)은 외부 대조 1.0~1.2x로 정확하지만
// 추정은 오차가 크므로 소비자(웹/오버레이)는 반드시 구분 표시할 것.
import { CORS_HEADERS } from "../lib/cors";

const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";
// 응답 구조를 바꿀 때마다 v를 올릴 것 — 안 올리면 배포 후에도 이전 형태가 계속 서빙된다.
// (v4→v5: 18리그 항상 출력 + class 레벨 tier 필드 추가)
const CACHE_KEY = "https://tikke-worker.tikke.workers.dev/league/cutoffs?v=6";
const CACHE_TTL = 180;

const SB_HEADERS = { "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}` };

const KST_OFFSET = 9 * 3600 * 1000;
const OUTLIER_X = 3;          // 어제 동일 % 대비 배수 상한
const ECHO_MIN_COUNT = 4;     // 에코 판정: 동일 score가 몇 개 % 이상에 걸쳐야
const ECHO_MIN_SPAN = 25;     // 에코 판정: 퍼센타일 스팬(%p)
const STALE_ROUND_X = 8;      // 라운드 잔재 판정: 곡선 환산 기준값이 최솟값의 이 배수를 넘으면 버림

interface Row {
  class_type: number;
  percentile: number;
  cutoff_score: number;
  league_tier_id: string;
  created_at: string;
  source: string;
  owner_score?: number | null;
  gap_amount?: number | null;
  gap_variant?: string | null;
  anchor_rank?: number | null;
}

// gap_description i18n key가 beNumberX인 행은 "몇 위가 되려면"이라 두 번째 숫자가 목표 '순위'다.
// 이미 그 순위 근처인 상위 앵커의 자기 점수가 컷으로 둔갑해 값이 폭등한다.
// (실측 2026-08-01: 820행 중 728행이 이 변종이었고, 전부 percentile == anchor_rank - 1이었다.)
// 수집 단계에서 막았지만 과거에 쌓인 행이 남아 있어 서빙에서도 배제한다.
// 순위에 오르지 않은 앵커(anchor_rank=0)는 owner_rank.score가 0으로 내려온다.
// 컷 = 점수 + 남은 다이아 이므로 점수가 0이면 컷이 통째로 과소평가된다.
// (실측: A2 60% owner=0 → 12,200 / 외부 27,200. 순위가 정상인 A1 60%는 57,174 / 외부 53,100로 일치.)
const isUnrankedAnchorRow = (r: Row): boolean =>
  r.anchor_rank != null && Number(r.anchor_rank) <= 0;

const isRankTargetRow = (r: Row): boolean =>
  (!!r.gap_variant && /beNumberX/i.test(r.gap_variant)) ||
  (r.gap_variant == null && r.anchor_rank != null && Number(r.percentile) === Number(r.anchor_rank) - 1);

// 컷 = 앵커 점수 + 남은 다이아. 저장된 cutoff_score가 다른 시점 값으로 덮여 어긋난 행이 있어
// (실측: 오늘 386행 중 69행 불일치, 최대 9배) 원자료로 다시 계산한다.
const cutOf = (r: Row): number => {
  const own = Number(r.owner_score);
  const gap = Number(r.gap_amount);
  if (Number.isFinite(own) && Number.isFinite(gap) && own >= 0 && gap >= 0) return own + gap;
  return Number(r.cutoff_score);
};
interface Entry {
  class_type: number;
  percentile: number;
  cutoff_score: number;
  league_tier_id: string;
  estimated?: boolean;
}

// class_type → 리그 라벨. 수집된 league_tier_id가 비어 있어도 항상 정확한 이름을 내보내기 위한
// 고정 맵. 이게 없으면 소비자(웹)가 `String(class_type)` 폴백으로 "500" 같은 숫자를 표시한다.
const TIER_BY_CLASS: Record<number, string> = {
  2000: "A1", 1900: "A2", 1800: "A3",
  1500: "B1", 1400: "B2", 1300: "B3", 1200: "B4", 1100: "B5",
  1000: "C1", 900: "C2", 800: "C3", 700: "C4", 600: "C5",
  500: "D1", 400: "D2", 300: "D3", 200: "D4", 100: "D5",
};

// 리그 그룹별 캐논 퍼센타일 (1600/1700은 존재하지 않음).
// D1(500)만 예외로 유지컷 80%을 가진다 — 실측 확인(D1은 80% 8건, D2~D5는 10/20만).
// D 그룹 전체를 [10,20]으로 두면 D1 데이터가 통째로 걸러져 빈 리그로 나온다.
const CANON_GROUPS: Array<{ min: number; max: number; pcts: number[] }> = [
  { min: 1800, max: 2000, pcts: [1, 10, 20, 60] },
  { min: 1100, max: 1500, pcts: [1, 10, 20, 70] },
  { min: 600, max: 1000, pcts: [10, 20, 80] },
  { min: 500, max: 500, pcts: [10, 20, 80] },
  { min: 100, max: 400, pcts: [10, 20] },
];
const canonOf = (ct: number): number[] =>
  CANON_GROUPS.find((g) => ct >= g.min && ct <= g.max)?.pcts ?? [];

const groupOf = (ct: number): string =>
  ct >= 1800 ? "A" : ct >= 1100 ? "B" : ct >= 500 ? "C" : "D";
// 곡선의 기준 퍼센타일 — 전 그룹에서 20%가 가장 자주 실측된다
const BASE_PCT = 20;

// 리그 곡선 비율(20% 대비). 결측 칸을 이웃 값으로 평평하게 복사하면 1%/10%가 20%와 같아져
// 심하게 과소평가된다. 실측 한 칸만 있어도 곡선 형태로 나머지를 채우기 위한 사전.
// 기본값은 최근 7일 자체 수집분에서 산출했고, 매 요청마다 당일/전일 실측으로 갱신한다.
const PRIOR_FALLBACK: Record<string, Record<number, number>> = {
  A: { 1: 4.55, 10: 1.99, 60: 0.33 },
  B: { 1: 5.06, 10: 1.47, 70: 0.17 },
  C: { 10: 1.74, 80: 0.12 },
  D: { 10: 2.62 },
};
const PRIOR_MIN_SAMPLES = 5;

const median = (a: number[]): number => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

// 실측 캐논 값들에서 그룹별 비율을 재산출 (표본이 적으면 기본값 유지)
function buildPrior(rows: Row[]): Record<string, Record<number, number>> {
  const perLeagueDay = new Map<string, Map<number, number>>();
  for (const r of rows) {
    const canon = canonOf(r.class_type);
    const p = Number(r.percentile);
    if (!canon.includes(p)) continue;
    const k = `${r.class_type}|${kstDate(new Date(r.created_at).getTime())}`;
    let m = perLeagueDay.get(k);
    if (!m) { m = new Map(); perLeagueDay.set(k, m); }
    m.set(p, Math.max(m.get(p) ?? 0, cutOf(r)));
  }
  const samples = new Map<string, number[]>();
  for (const [k, m] of perLeagueDay) {
    const ct = Number(k.split("|")[0]);
    const base = m.get(BASE_PCT);
    if (!base || base <= 0) continue;
    for (const p of canonOf(ct)) {
      const v = m.get(p);
      if (p === BASE_PCT || !v) continue;
      const key = `${groupOf(ct)}|${p}`;
      const arr = samples.get(key) ?? [];
      arr.push(v / base);
      samples.set(key, arr);
    }
  }
  const out: Record<string, Record<number, number>> = JSON.parse(JSON.stringify(PRIOR_FALLBACK));
  for (const [key, arr] of samples) {
    if (arr.length < PRIOR_MIN_SAMPLES) continue;
    const [g, p] = key.split("|");
    (out[g] ??= {})[Number(p)] = median(arr);
  }
  return out;
}

const kstDate = (ms: number): string => new Date(ms + KST_OFFSET).toISOString().slice(0, 10);
const kstMinuteOfDay = (iso: string): number =>
  Math.floor(((new Date(iso).getTime() + KST_OFFSET) % 86400000) / 60000);

async function fetchDay(day: string, extra = ""): Promise<Row[]> {
  const out: Row[] = [];
  for (let offset = 0; offset < 6000; offset += 1000) {
    const res = await fetch(
      `${SB_URL}/rest/v1/league_cutoffs?league_date=eq.${day}&source=neq.canary${extra}&order=created_at.asc&limit=1000&offset=${offset}`,
      { headers: SB_HEADERS },
    );
    if (!res.ok) throw new Error(`Supabase ${res.status}`);
    const rows = (await res.json()) as Row[];
    if (!Array.isArray(rows)) break;
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

// 앵커 에코 제거 (원칙 3)
function dropAnchorEchoes(rows: Row[]): Row[] {
  const spread = new Map<string, Set<number>>();
  for (const r of rows) {
    const k = `${r.class_type}|${cutOf(r)}`;
    let s = spread.get(k);
    if (!s) { s = new Set(); spread.set(k, s); }
    s.add(Number(r.percentile));
  }
  const echo = new Set<string>();
  for (const [k, set] of spread) {
    if (set.size < ECHO_MIN_COUNT) continue;
    const arr = [...set];
    if (Math.max(...arr) - Math.min(...arr) >= ECHO_MIN_SPAN) echo.add(k);
  }
  return rows.filter((r) => !echo.has(`${r.class_type}|${cutOf(r)}`));
}

// 어제 intraday 성장곡선 (ct|pct → 시각순 누적최대)
function buildGrowth(yestRows: Row[]): Map<string, Array<{ min: number; cut: number }>> {
  const m = new Map<string, Array<{ min: number; cut: number }>>();
  for (const r of yestRows) {
    const k = `${r.class_type}|${r.percentile}`;
    let arr = m.get(k);
    if (!arr) { arr = []; m.set(k, arr); }
    arr.push({ min: kstMinuteOfDay(r.created_at), cut: cutOf(r) });
  }
  for (const arr of m.values()) {
    arr.sort((a, b) => a.min - b.min);
    let run = 0;
    for (const p of arr) { run = Math.max(run, p.cut); p.cut = run; }
  }
  return m;
}

function growthRatio(
  growth: Map<string, Array<{ min: number; cut: number }>>,
  ct: number, pct: number, fromMin: number, toMin: number,
): number | null {
  const arr = growth.get(`${ct}|${pct}`);
  if (!arr || arr.length < 2) return null;
  const at = (min: number): number | null => {
    let v: number | null = null;
    for (const p of arr) { if (p.min <= min) v = p.cut; else break; }
    return v;
  };
  const a = at(fromMin), b = at(toMin);
  if (a == null || b == null || a <= 0) return null;
  const ratio = b / a;
  if (!Number.isFinite(ratio) || ratio < 1) return 1;
  return Math.min(ratio, 50);
}

// 어제 곡선 형태 — 캐논 MAX + 비캐논 이웃 보간 + 단조 강제
function yestShape(ct: number, yestRows: Row[]): Record<number, number> | null {
  const canon = canonOf(ct);
  const byP = new Map<number, number>();
  for (const r of yestRows) {
    if (r.class_type !== ct) continue;
    const p = Number(r.percentile), c = cutOf(r);
    if (!Number.isFinite(c) || c <= 0) continue;
    byP.set(p, Math.max(byP.get(p) ?? 0, c));
  }
  if (!byP.size) return null;
  const m: Record<number, number> = {};
  for (const p of canon) { const v = byP.get(p); if (v) m[p] = v; }
  const sorted = [...byP].map(([p, c]) => ({ p, c })).sort((a, b) => a.p - b.p);
  for (const p of canon) {
    if (m[p]) continue;
    const lo = sorted.filter((x) => x.p < p).sort((a, b) => b.p - a.p)[0];
    const hi = sorted.filter((x) => x.p > p).sort((a, b) => a.p - b.p)[0];
    if (lo && hi) {
      const t = (p - lo.p) / (hi.p - lo.p);
      m[p] = Math.round(lo.c + t * (hi.c - lo.c));
    }
  }
  let run = 0;
  for (const p of [...canon].sort((a, b) => b - a)) {
    if (m[p] == null) continue;
    run = Math.max(m[p], run);
    m[p] = run;
  }
  return Object.keys(m).length ? m : null;
}

// 어제 곡선을 임의 %로 보간 조회
function interpAt(shape: Record<number, number> | null, pct: number): number | null {
  if (!shape) return null;
  const pts = Object.entries(shape).map(([p, c]) => ({ p: Number(p), c })).sort((a, b) => a.p - b.p);
  if (!pts.length) return null;
  if (pct <= pts[0].p) return pts[0].c;
  if (pct >= pts[pts.length - 1].p) return pts[pts.length - 1].c;
  for (let i = 1; i < pts.length; i++) {
    if (pct <= pts[i].p) {
      const t = (pct - pts[i - 1].p) / (pts[i].p - pts[i - 1].p);
      return Math.round(pts[i - 1].c + t * (pts[i].c - pts[i - 1].c));
    }
  }
  return null;
}

// 리그 1개의 오늘 곡선 재구성
function reconstruct(
  ct: number, todayRows: Row[], yestRows: Row[],
  growth: Map<string, Array<{ min: number; cut: number }>>, nowMin: number,
  prior: Record<string, Record<number, number>>,
): Entry[] | null {
  const canon = canonOf(ct);
  if (!canon.length) return null;
  const rows = todayRows.filter((r) => r.class_type === ct);
  if (!rows.length) return null;
  // 고정 맵 우선 — 수집 라벨은 변종/빈값이 섞인다
  const tier = TIER_BY_CLASS[ct] ?? rows.find((r) => r.league_tier_id)?.league_tier_id ?? "";
  const shape = yestShape(ct, yestRows);

  // (1)(2)(4) 정규화 + 이상치 배제 + MAX 채택
  const best = new Map<number, { cut: number; estimated: boolean }>();
  for (const r of rows) {
    const pct = Number(r.percentile);
    const raw = cutOf(r);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    const cap = interpAt(shape, pct);
    if (cap != null && raw > cap * OUTLIER_X) continue;
    const ratio = growthRatio(growth, ct, pct, kstMinuteOfDay(r.created_at), nowMin);
    let norm = ratio ? Math.round(raw * ratio) : raw;
    if (cap != null && norm > cap * OUTLIER_X) norm = raw;
    // 순위 미등재 앵커 행은 값은 남기되 저신뢰로 표시 — 곡선 비율이 교정할 수 있게 한다.
    // 버리면 D 리그처럼 이 행이 유일한 실측인 곳이 통째로 빈다(D5 20%=24는 외부와 정확히 일치).
    const lowTrust = isUnrankedAnchorRow(r);
    const cur = best.get(pct);
    if (!cur || norm > cur.cut) best.set(pct, { cut: norm, estimated: lowTrust || (ratio != null && ratio > 1.01) });
  }

  // (4-b) 라운드 잔재 제거 — 리그 리셋 직후에는 새 라운드 값(거의 0)과 이전 라운드 잔재(어제 규모)가
  // 같은 시각 수집분에 섞인다. 최댓값을 쓰면 잔재가 실시간 값으로 둔갑한다.
  // 컷은 라운드 안에서 상승만 하므로 잔재는 항상 위쪽에 있다 → 곡선 기준으로 환산한 값이
  // 최솟값 대비 지나치게 큰 항목을 버린다. 정상적인 날은 항목 간 편차가 2배 안쪽이라 영향이 없다.
  {
    const gg = groupOf(ct);
    const ratio = (p: number): number => (p === BASE_PCT ? 1 : prior[gg]?.[p] ?? 0);
    const implied: Array<{ pct: number; base: number }> = [];
    for (const [pct, v] of best) {
      const rt = ratio(pct);
      if (rt > 0 && v.cut > 0) implied.push({ pct, base: v.cut / rt });
    }
    if (implied.length >= 2) {
      const minBase = Math.min(...implied.map((x) => x.base));
      for (const x of implied) {
        if (x.base > minBase * STALE_ROUND_X) best.delete(x.pct);
      }
    }
  }

  // (5) 리그 진행률로 결측/부실 캐논 추정
  const ratios: number[] = [];
  for (const [pct, v] of best) {
    const y = interpAt(shape, pct);
    if (y && y > 0) ratios.push(v.cut / y);
  }
  ratios.sort((a, b) => a - b);
  const progress = ratios.length ? ratios[Math.floor(ratios.length / 2)] : null;
  if (progress != null) {
    for (const p of canon) {
      const y = interpAt(shape, p);
      if (!y) continue;
      const est = Math.round(y * progress);
      if (est <= 0) continue;
      // 실측이 있으면 절대 덮지 않는다. 예전엔 "부실 표본"으로 판정해 추정으로 교체했는데,
      // 어제 곡선이 오염되면 정확한 실측(A1 10% 224,560 = 외부 대조 일치)이 998,559로 둔갑했다.
      if (!best.has(p)) best.set(p, { cut: est, estimated: true });
    }
  }

  // (5-b) 리그 곡선 비율로 결측 캐논 채우기 — 실측 한 칸만 있어도 나머지를 형태에 맞게 복원한다.
  // 이게 없으면 마지막 단조 리프트가 결측 칸을 이웃 값 그대로 복사해 1%/10%가 20%와 같아진다.
  // 곡선 비율은 "어제 같은 시각"의 형태를 우선한다. 하루 전체 평균 비율은 라운드 초반에 맞지 않는다
  // (리셋 직후엔 상위 컷만 빠르게 오르고 유지컷은 0 근처라, 전체 평균을 쓰면 상위 컷이 1/50로 나온다).
  const g = groupOf(ct);
  const sameMinShape: Record<number, number> = {};
  for (const p of canon) {
    const arr = growth.get(`${ct}|${p}`);
    if (!arr?.length) continue;
    let v: number | null = null;
    for (const pt of arr) { if (pt.min <= nowMin) v = pt.cut; else break; }
    if (v != null && v > 0) sameMinShape[p] = v;
  }
  const sameMinBase = sameMinShape[BASE_PCT];
  // 시각이 맞는 형태가 없으면 채우지 않는다(0 반환). 모르는 구간을 하루 평균으로 메우면
  // 라운드 초반에 상위 컷이 실제의 1/50로 나가 "완전히 틀린 숫자"가 된다. 빈칸이 낫다.
  const ratioAt = (p: number): number => {
    if (p === BASE_PCT) return 1;
    if (sameMinBase && sameMinShape[p]) return sameMinShape[p] / sameMinBase;
    return 0;
  };
  // 기준은 20% 실측을 그대로 쓴다. 다른 퍼센타일에서 비율로 역산하면 그 비율의 오차가
  // 기준값에 그대로 증폭돼(유지컷 비율이 특히 취약) 나머지 칸이 통째로 부풀었다.
  const solid = (p: number): number | null => {
    const v = best.get(p);
    return v && !v.estimated && v.cut > 0 ? v.cut : null;
  };
  let base = solid(BASE_PCT);
  if (base == null) {
    const implied: number[] = [];
    for (const p of canon) {
      const v = solid(p);
      const rt = ratioAt(p);
      if (v != null && rt > 0) implied.push(v / rt);
    }
    base = implied.length ? median(implied) : null;
  }
  if (base != null) {
    for (const p of canon) {
      const rt = ratioAt(p);
      if (rt <= 0) continue;
      const est = Math.round(base * rt);
      if (est <= 0) continue;
      const cur = best.get(p);
      // 실측은 건드리지 않는다. 결측이거나 추정치일 때만 곡선 비율로 채운다.
      if (!cur) best.set(p, { cut: est, estimated: true });
      else if (cur.estimated) best.set(p, { cut: est, estimated: true });
    }
  }

  // 캐논 결측 → 비캐논 이웃 보간 (±12%p)
  const pts = [...best].map(([pct, v]) => ({ pct, ...v })).sort((a, b) => a.pct - b.pct);
  for (const p of canon) {
    if (best.has(p)) continue;
    const lo = pts.filter((x) => x.pct < p && p - x.pct <= 12).sort((a, b) => b.pct - a.pct)[0];
    const hi = pts.filter((x) => x.pct > p && x.pct - p <= 12).sort((a, b) => a.pct - b.pct)[0];
    if (!lo || !hi) continue;
    const t = (p - lo.pct) / (hi.pct - lo.pct);
    best.set(p, { cut: Math.round(lo.cut + t * (hi.cut - lo.cut)), estimated: true });
  }

  // (6) 단조 하한 리프트
  const out: Entry[] = [];
  let run = 0;
  for (const p of [...canon].sort((a, b) => b - a)) {
    const v = best.get(p);
    // 값이 없는 칸은 만들어내지 않는다. 예전엔 아래 구간 값을 그대로 복사해 하한을 채웠는데,
    // 라운드 초반엔 유지컷(28)이 상위 컷(32.3K) 자리에 그대로 찍혀 완전히 틀린 숫자가 됐다.
    if (!v) continue;
    const lifted = Math.max(v.cut, run);
    run = lifted;
    const est = v.estimated || lifted > v.cut;
    out.push({ class_type: ct, percentile: p, cutoff_score: lifted, league_tier_id: tier, ...(est ? { estimated: true } : {}) });
  }
  return out.sort((a, b) => a.percentile - b.percentile);
}

// 어제 마감값 = intraday MAX + 단조.
// history_yn='Y' 스냅샷은 외부 미러 동기화 산물이고 2026-06-28에 끊겨(상류 키 만료) 이후 전부 0행 →
// 그 경로에 의존하면 "어제" 칸이 영구 공백이 된다. intraday 최대가 곧 마감값이므로 그걸 쓴다.
function yesterdayFinal(ct: number, yestRows: Row[]): Entry[] {
  const canon = canonOf(ct);
  const shape = yestShape(ct, yestRows);
  if (!shape) return [];
  const tier = TIER_BY_CLASS[ct] ?? yestRows.find((r) => r.class_type === ct && r.league_tier_id)?.league_tier_id ?? "";
  const out: Entry[] = [];
  for (const p of [...canon].sort((a, b) => a - b)) {
    const v = shape[p];
    if (v == null) continue;
    out.push({ class_type: ct, percentile: p, cutoff_score: v, league_tier_id: tier });
  }
  return out;
}

async function fetchFromSupabase(): Promise<string> {
  const now = Date.now();
  const today = kstDate(now);
  const yesterday = kstDate(now - 86400000);

  const [todayRaw, yestRaw] = await Promise.all([fetchDay(today), fetchDay(yesterday)]);
  // 순위 목표 행 배제가 먼저다 — 이걸 남기면 어제 곡선과 진행률이 통째로 오염된다
  const todayRows = dropAnchorEchoes(todayRaw.filter((r) => !isRankTargetRow(r)));
  const yestRows = dropAnchorEchoes(yestRaw.filter((r) => !isRankTargetRow(r)));

  const prior = buildPrior([...todayRows, ...yestRows]);
  const growth = buildGrowth(yestRows);
  const nowMin = Math.floor(((now + KST_OFFSET) % 86400000) / 60000);

  // 어제 같은 시각 = 어제 곡선의 그 시각까지 누적 최대(컷은 하루 중 상승만 하므로 이게 곧 그 시점 값).
  // 예전엔 "현재 시각과 가장 가까운 created_at 하나"를 골라 그 값과 정확히 일치하는 행만 추렸는데,
  // 수집은 앵커마다 제각기 다른 순간에 한 건씩 쓰이므로 그 묶음에 사실상 한 행밖에 없었다.
  // 결과적으로 18리그 전부 0칸이 되어 화면에서 '전날 동시간' 줄이 통째로 사라졌다.
  const sameTimeOf = (ct: number): Entry[] => {
    const out: Entry[] = [];
    for (const p of canonOf(ct)) {
      const arr = growth.get(`${ct}|${p}`);
      if (!arr?.length) continue;
      let v: number | null = null;
      for (const pt of arr) { if (pt.min <= nowMin) v = pt.cut; else break; }
      if (v == null || v <= 0) continue;
      out.push({ class_type: ct, percentile: p, cutoff_score: v, league_tier_id: TIER_BY_CLASS[ct] ?? "" });
    }
    return out;
  };

  // 18리그를 항상 내보낸다 — 데이터가 없는 리그도 키와 tier를 주어야 소비자가
  // 라벨을 숫자로 폴백하지 않는다(D1이 "500"으로 표시된 원인).
  const classTypes = Object.keys(TIER_BY_CLASS).map(Number).sort((a, b) => b - a);

  const result: Record<string, unknown> = {};
  for (const ct of classTypes) {
    const canon = canonOf(ct);
    // 오늘 실측이 하나도 없으면 빈칸으로 둔다. 어제 값을 진행률로 깎아 채우면
    // 리셋 직후 어제 규모의 숫자가 '실시간'으로 표시된다(A1 1%에 463,709가 뜬 원인).
    const today = reconstruct(ct, todayRows, yestRows, growth, nowMin, prior) ?? [];
    result[String(ct)] = {
      tier: TIER_BY_CLASS[ct],
      today,
      yesterday: yesterdayFinal(ct, yestRows),
      yesterdaySameTime: sameTimeOf(ct),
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
