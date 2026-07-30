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
const CACHE_KEY = "https://tikke-worker.tikke.workers.dev/league/cutoffs?v=5";
const CACHE_TTL = 180;

const SB_HEADERS = { "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}` };

const KST_OFFSET = 9 * 3600 * 1000;
const OUTLIER_X = 3;          // 어제 동일 % 대비 배수 상한
const ECHO_MIN_COUNT = 4;     // 에코 판정: 동일 score가 몇 개 % 이상에 걸쳐야
const ECHO_MIN_SPAN = 25;     // 에코 판정: 퍼센타일 스팬(%p)
const WEAK_RATIO = 0.25;      // 실측이 추정의 이 비율 미만이면 표본 부실로 보고 추정 채택

interface Row {
  class_type: number;
  percentile: number;
  cutoff_score: number;
  league_tier_id: string;
  created_at: string;
  source: string;
}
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
    const k = `${r.class_type}|${r.cutoff_score}`;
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
  return rows.filter((r) => !echo.has(`${r.class_type}|${r.cutoff_score}`));
}

// 어제 intraday 성장곡선 (ct|pct → 시각순 누적최대)
function buildGrowth(yestRows: Row[]): Map<string, Array<{ min: number; cut: number }>> {
  const m = new Map<string, Array<{ min: number; cut: number }>>();
  for (const r of yestRows) {
    const k = `${r.class_type}|${r.percentile}`;
    let arr = m.get(k);
    if (!arr) { arr = []; m.set(k, arr); }
    arr.push({ min: kstMinuteOfDay(r.created_at), cut: Number(r.cutoff_score) });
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
    const p = Number(r.percentile), c = Number(r.cutoff_score);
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
    const raw = Number(r.cutoff_score);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    const cap = interpAt(shape, pct);
    if (cap != null && raw > cap * OUTLIER_X) continue;
    const ratio = growthRatio(growth, ct, pct, kstMinuteOfDay(r.created_at), nowMin);
    let norm = ratio ? Math.round(raw * ratio) : raw;
    if (cap != null && norm > cap * OUTLIER_X) norm = raw;
    const cur = best.get(pct);
    if (!cur || norm > cur.cut) best.set(pct, { cut: norm, estimated: ratio != null && ratio > 1.01 });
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
      const cur = best.get(p);
      if (!cur) best.set(p, { cut: est, estimated: true });
      else if (cur.cut < est * WEAK_RATIO) best.set(p, { cut: est, estimated: true });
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
    if (!v) {
      if (run > 0) out.push({ class_type: ct, percentile: p, cutoff_score: run, league_tier_id: tier, estimated: true });
      continue;
    }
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
  const todayRows = dropAnchorEchoes(todayRaw);
  const yestRows = dropAnchorEchoes(yestRaw);

  const growth = buildGrowth(yestRows);
  const nowMin = Math.floor(((now + KST_OFFSET) % 86400000) / 60000);

  // 어제 동시간 — 현재 시각에 가장 가까운 수집 묶음
  const groups = [...new Set(yestRows.map((r) => r.created_at))];
  let closestTs = groups[0] ?? "";
  for (const ts of groups) {
    if (Math.abs(kstMinuteOfDay(ts) - nowMin) < Math.abs(kstMinuteOfDay(closestTs) - nowMin)) closestTs = ts;
  }
  const sameTime = yestRows.filter((r) => r.created_at === closestTs);

  // 18리그를 항상 내보낸다 — 데이터가 없는 리그도 키와 tier를 주어야 소비자가
  // 라벨을 숫자로 폴백하지 않는다(D1이 "500"으로 표시된 원인).
  const classTypes = Object.keys(TIER_BY_CLASS).map(Number).sort((a, b) => b - a);

  const result: Record<string, unknown> = {};
  for (const ct of classTypes) {
    const canon = canonOf(ct);
    result[String(ct)] = {
      tier: TIER_BY_CLASS[ct],
      today: reconstruct(ct, todayRows, yestRows, growth, nowMin) ?? [],
      yesterday: yesterdayFinal(ct, yestRows),
      yesterdaySameTime: sameTime
        .filter((r) => r.class_type === ct && canon.includes(Number(r.percentile)))
        .map((r) => ({ class_type: r.class_type, percentile: r.percentile, cutoff_score: r.cutoff_score, league_tier_id: r.league_tier_id })),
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
