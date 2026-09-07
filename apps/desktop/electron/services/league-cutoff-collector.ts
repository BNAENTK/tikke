// rank_type=16(ClassRank) 응답의 owner_rank.gap을 파싱해 리그 컷오프를 Tikke Supabase에 보고 (크라우드소싱 자체 수집)
import { app, net } from "electron";
import { join } from "path";
import { mkdirSync, writeFileSync } from "fs";
import { isStorablePct } from "@tikke/shared";
import { captureRankRaw } from "./rank-browser";

const WORKER_BASE = "https://api.tikke.kr";

const TIKKE_SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const TIKKE_SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

interface CutoffRecord {
  class_type: number;
  percentile: number;
  cutoff_score: number;
  league_tier_id: string;
  league_date: string;
  created_at: string;
  history_yn: null;
  /**
   * 누가 넣었는지. 앱(사용자 실측)은 'user', 워커 크론은 'tikke'.
   *
   * 예전에는 둘 다 기본값 'tikke' 로 들어가 구분이 안 됐다. 그래서 "사용자가 켜면
   * 커버리지가 얼마나 오르나" 를 물어도 답할 근거가 없었다(2026-08-27 실측: 하루 58칸이
   * 전부 같은 라벨).
   *
   * upsert 충돌 키에 source 가 들어 있어 라벨을 나누면 같은 칸이라도 앱 행과 크론 행이
   * 따로 남는다. 서빙은 그날 행 중 최댓값을 쓰므로 값은 달라지지 않는다 —
   * 다만 둘 중 더 최근에 잰 쪽이 살아남아 오히려 덜 묵는다.
   */
  source: string;
  // 진단용 원본 입력 — 과대값(예: A1에서 14%가 1%보다 큼)의 정체를 사후 특정하기 위해 함께 저장.
  owner_score: number;
  gap_amount: number;
  gap_variant: string | null;  // gap_description의 i18n key — 어떤 변종이 이상값을 만드는지 식별
  anchor_rank: number | null;
  snapshot_at: string;
  // 라운드 종료 시각 — 리셋 직후 이전 회차 잔재를 구분하는 유일한 단서.
  // 이게 없던 시절엔 같은 시각 수집분에 두 회차가 섞여 어제 값이 실시간으로 표시됐다.
  round_end_at: string | null;
}

// 리그 날짜 = KST(UTC+9) 기준 날짜. 외부 미러 데이터와 동일 규칙.
function leagueDateKST(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// TikTok 표시 숫자 파싱 — "66.2K"/"1.2M" 축약과 "49,365" 콤마 모두 처리. 불가면 NaN.
// parseInt만 쓰면 콤마/소수점에서 끊겨(49,365→49, 66.2K→66) gap/컷오프가 통째로 오염됨.
function pieceNum(s: unknown): number {
  const t = String(s ?? "").replace(/[,\s]/g, "").toUpperCase();
  const m = t.match(/^(\d+(?:\.\d+)?)([KM]?)$/);
  if (!m) return NaN;
  const mult = m[2] === "M" ? 1e6 : m[2] === "K" ? 1e3 : 1;
  return Math.round(parseFloat(m[1]) * mult);
}

function pieceInts(gapDesc: unknown): number[] {
  const pieces = (gapDesc as { pieces?: Array<{ string_value?: string }> })?.pieces ?? [];
  return pieces.map((p) => pieceNum(p?.string_value));
}

// rank_view에서 컷오프 1점 추출. 리그 미참가/데이터 없으면 null.
export function parseCutoff(rankView: Record<string, unknown>): CutoffRecord | null {
  const classType = (((rankView?.rank_extra_info as Record<string, unknown>)?.class_extra) as { class_type?: number })?.class_type;
  if (typeof classType !== "number") return null;

  const ownerRank = rankView?.owner_rank as Record<string, unknown> | undefined;
  const gap = ownerRank?.gap as Record<string, unknown> | undefined;
  if (!gap) return null;

  const gapVariantKey = ((gap.gap_description as Record<string, unknown>)?.key as string | undefined) ?? null;
  // beNumberX = "몇 위가 되려면" — 두 번째 숫자가 목표 '순위'다(항상 앵커순위-1).
  // 이걸 퍼센타일로 저장하면 상위 앵커의 자기 점수가 컷으로 둔갑해 값이 폭등한다.
  // 실측: 전체 수집분의 89%가 이 변종이었고 컷오프 표시를 통째로 망가뜨렸다.
  if (gapVariantKey && /beNumberX/i.test(gapVariantKey)) return null;

  // gap_description: "{0} more Diamonds needed to make the top {1}% ..." → pieces[0]=다이아, pieces[1]=목표%
  const nums = pieceInts(gap.gap_description);
  const diamondsNeeded = nums[0];
  const targetPercentile = nums[1];
  if (!Number.isFinite(diamondsNeeded) || !Number.isFinite(targetPercentile)) return null;
  if (targetPercentile < 1 || targetPercentile > 99) return null;
  // 캐논 밖 퍼센타일은 서빙이 어차피 버린다. 저장 단계에서 막아 쓰레기를 안 쌓는다
  // (2026-09-07 외부 대조에서 B3 에 p3·p92~94 행이 쌓여 있는 걸 발견).
  if (!isStorablePct(classType, targetPercentile)) return null;

  const ownerScore = Number(ownerRank?.score ?? 0) || 0;
  const cutoffScore = ownerScore + diamondsNeeded;


  const tier = (((((gap.gap_extra as Record<string, unknown>)?.class_rank_extra as Record<string, unknown>)?.class_title as Record<string, unknown>)?.class_label as Record<string, unknown>)?.tip_text) as string | undefined;

  const gapVariant = gapVariantKey;
  const anchorRank = Number((ownerRank as Record<string, unknown>)?.rank);

  // 라운드 종료 시각 — 최상위 next_period_time_stamp(절대 epoch초)
  const nextPeriod = Number(rankView?.next_period_time_stamp);
  const roundEndAt = Number.isFinite(nextPeriod) && nextPeriod > 0
    ? new Date(nextPeriod * 1000).toISOString()
    : null;

  const now = new Date().toISOString();
  return {
    class_type: classType,
    percentile: targetPercentile,
    cutoff_score: cutoffScore,
    league_tier_id: tier ?? "",
    league_date: leagueDateKST(),
    created_at: now,
    history_yn: null,
    source: "user",
    owner_score: ownerScore,
    gap_amount: diamondsNeeded,
    gap_variant: gapVariant,
    anchor_rank: Number.isFinite(anchorRank) ? anchorRank : null,
    snapshot_at: now,
    round_end_at: roundEndAt,
  };
}

async function upsert(rec: CutoffRecord): Promise<boolean> {
  // on_conflict 필수 — merge-duplicates는 기본 PK(id, 대리키)만 봐서 UNIQUE 키 충돌 시 409
  const res = await net.fetch(`${TIKKE_SB_URL}/rest/v1/league_cutoffs?on_conflict=class_type,percentile,league_tier_id,league_date,source`, {
    method: "POST",
    headers: {
      apikey: TIKKE_SB_KEY,
      Authorization: `Bearer ${TIKKE_SB_KEY}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify([rec]),
  });
  // 응답을 안 보면 RLS 거부(source='user' 가 정책에 없던 기간)처럼 조용한 전멸을 몇 주 동안 못 잡는다.
  // 로그에 "reported" 만 찍혀 성공처럼 보였다.
  if (!res.ok) console.error(`[league-cutoff] upsert 실패 ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return res.ok;
}

// 앵커 본인 현재 리그 상태 (배지용). gap 없어도 class_type+score는 추출 → parseCutoff null과 독립.
interface AnchorState {
  class_type: number;
  score: number;
  league_tier_id: string;
  round_end_at?: string; // 리그 라운드 종료 시각 (count_down 필드 발견 시에만)
  // 틱톡 공식 gap — "top {N}%까지 다이아 {M} 더 필요". 배지가 계산값 대신 이 값을 우선 표시.
  // gap 없으면 명시적 null로 덮어씀(스테일 값이 fresh updated_at을 달고 남는 것 방지).
  gap_amount: number | null;
  gap_percentile: number | null;
  current_percentile: number | null; // IndexDescription "Top {0}%" — 앵커 현재 상위 %
  owned_tiles: number | null;        // rank_extra_info.tile_extra.tiles_available — 보유 타일 (조각과 별개)
  // 누적 보유 조각 — class_rank_extra.class_title.get_star_number/total_star_number (덤프 확인 완료).
  // 틱톡 젬 UI와 동일 의미(라운드 종료 시 갱신). 배지 젬 표시가 이 값을 우선 사용.
  owned_fragments: number | null;
  total_fragments: number | null;
  gap_fragments: number | null; // gap_description pieces[2] — 목표 % 도달 시 획득 조각 수 ("get {2} fragment")
}

// rank_view에서 라운드 남은 초를 딥스캔 — 정확한 필드명 미확정(라이브 캡처 전)이라
// count_down 계열 키를 탐색. 0 < 값 < 8일(초)만 유효로 간주. 발견 경로는 로그로 확인.
function findCountdownSec(o: unknown, path = "", depth = 0): { sec: number; path: string } | null {
  if (!o || typeof o !== "object" || depth > 6) return null;
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    if (/count_?down/i.test(k)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0 && n < 8 * 86400) return { sec: n, path: `${path}/${k}` };
    }
    if (v && typeof v === "object") {
      const r = findCountdownSec(v, `${path}/${k}`, depth + 1);
      if (r) return r;
    }
  }
  return null;
}

// rank_view 원본 1회 덤프(앱 실행당) — 조각 획득 상태(class_rank_extra 추정)와 라운드
// 카운트다운 필드의 실제 위치/이름 확인용. userData/logs/rank-view-dump-*.json.
// ranks 배열은 2개로 잘라 저장(용량 절약 — 필드 shape 확인엔 충분).
let rankViewDumped = false;
function dumpRankViewOnce(rankView: Record<string, unknown>): void {
  if (rankViewDumped) return;
  rankViewDumped = true;
  try {
    const clone = JSON.parse(JSON.stringify(rankView)) as Record<string, unknown>;
    if (Array.isArray(clone.ranks)) clone.ranks = (clone.ranks as unknown[]).slice(0, 2);
    const dir = join(app.getPath("userData"), "logs");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `rank-view-dump-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify(clone, null, 2));
    console.log(`[league-cutoff] rank_view raw dumped: ${file}`);
  } catch { /* 덤프 실패해도 수집 계속 */ }
}

export function parseAnchorState(rankView: Record<string, unknown>): AnchorState | null {
  const classType = (((rankView?.rank_extra_info as Record<string, unknown>)?.class_extra) as { class_type?: number })?.class_type;
  if (typeof classType !== "number") return null;

  const ownerRank = rankView?.owner_rank as Record<string, unknown> | undefined;
  const score = Number(ownerRank?.score ?? 0) || 0;

  // tier: gap 있으면 gap_extra 경로에서 직접. 없으면 빈 문자열.
  const gap = ownerRank?.gap as Record<string, unknown> | undefined;
  const tier = (((((gap?.gap_extra as Record<string, unknown>)?.class_rank_extra as Record<string, unknown>)?.class_title as Record<string, unknown>)?.class_label as Record<string, unknown>)?.tip_text) as string | undefined;

  const state: AnchorState = {
    class_type: classType, score, league_tier_id: tier ?? "",
    gap_amount: null, gap_percentile: null, current_percentile: null, owned_tiles: null,
    owned_fragments: null, total_fragments: null, gap_fragments: null,
  };
  // 누적 보유 조각 — gap_extra.class_rank_extra.class_title.get_star_number / total_star_number
  const classTitle = (gap?.gap_extra as Record<string, unknown>)?.class_rank_extra as Record<string, unknown> | undefined;
  const title = classTitle?.class_title as { get_star_number?: number; total_star_number?: number } | undefined;
  if (Number.isFinite(Number(title?.get_star_number))) state.owned_fragments = Number(title!.get_star_number);
  if (Number.isFinite(Number(title?.total_star_number)) && Number(title?.total_star_number) > 0) state.total_fragments = Number(title!.total_star_number);
  // 공식 gap 파싱 — parseCutoff와 동일한 pieces 규칙 ([0]=다이아, [1]=목표 %)
  const nums = pieceInts(gap?.gap_description);
  if (nums.length >= 2 && nums[0] > 0 && nums[1] >= 1 && nums[1] <= 99) {
    state.gap_amount = nums[0];
    state.gap_percentile = nums[1];
    // pieces[2] = 목표 도달 시 획득 조각 수 (덤프: "... top {1}% and get {2} fragment")
    if (nums.length >= 3 && nums[2] >= 1 && nums[2] <= 10) state.gap_fragments = nums[2];
  }
  // 현재 상위 % — gap.IndexDescription "Top\n{0}%"
  const idx = pieceInts(gap?.IndexDescription);
  if (idx.length >= 1 && idx[0] >= 1 && idx[0] <= 99) state.current_percentile = idx[0];
  // 보유 타일 — rank_extra_info.tile_extra.tiles_available
  const tiles = Number((((rankView?.rank_extra_info as Record<string, unknown>)?.tile_extra) as { tiles_available?: number })?.tiles_available);
  if (Number.isFinite(tiles) && tiles >= 0) state.owned_tiles = tiles;
  // 라운드 종료 — 최상위 next_period_time_stamp(절대 epoch초, 덤프 확인: countdown초와 합치) 우선.
  // 없으면 count_down 계열 딥스캔 폴백(상대초 → 절대 변환).
  const nextPeriod = Number(rankView?.next_period_time_stamp);
  if (Number.isFinite(nextPeriod) && nextPeriod * 1000 > Date.now() && nextPeriod * 1000 < Date.now() + 8 * 86400_000) {
    state.round_end_at = new Date(nextPeriod * 1000).toISOString();
  } else {
    const cd = findCountdownSec(rankView);
    if (cd) {
      state.round_end_at = new Date(Date.now() + cd.sec * 1000).toISOString();
      console.log(`[league-cutoff] round countdown found at ${cd.path} = ${cd.sec}s`);
    }
  }
  return state;
}

// user_league_data에 앵커 본인 행(unique_id=displayId) merge upsert. 배지가 이 행을 읽음.
async function upsertAnchorState(displayId: string, state: AnchorState): Promise<void> {
  // tier 빈값이면 제외 — 컷오프 미수집 시 기존에 저장된 tier를 ""로 덮어쓰지 않도록.
  const { league_tier_id, ...rest } = state;
  const row: Record<string, unknown> = { unique_id: displayId, ...rest, updated_at: new Date().toISOString() };
  if (league_tier_id) row.league_tier_id = league_tier_id;
  await net.fetch(`${TIKKE_SB_URL}/rest/v1/user_league_data`, {
    method: "POST",
    headers: {
      apikey: TIKKE_SB_KEY,
      Authorization: `Bearer ${TIKKE_SB_KEY}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify([row]),
  });
}

// 정밀 상위 % — 틱톡 리그 상세 패널의 핀과 동일: 인접 구간 컷 사이 점수 선형 보간.
// IndexDescription("Top N%")은 확보 구간 라벨(유지=70% 등)이라 실제 위치와 다름.
// anchor-badge.html pinPercent와 동일 로직 — 수정 시 양쪽 함께.
function computePinPercent(score: number, input: Array<{ pct: number; cut: number }>): number | null {
  if (!input.length) return null;
  let brackets = [...input].sort((x, y) => x.cut - y.cut);
  brackets = brackets.filter((x, i, arr) => i === 0 || x.pct < arr[i - 1].pct);
  const lo0 = brackets[0], hiN = brackets[brackets.length - 1];
  if (score >= hiN.cut) return hiN.pct;
  if (score < lo0.cut) {
    if (lo0.cut <= 0) return 99;
    return Math.min(99, Math.floor(lo0.pct + (lo0.cut - score) / lo0.cut * (99 - lo0.pct)));
  }
  for (let i = brackets.length - 1; i > 0; i--) {
    const hi = brackets[i], lo = brackets[i - 1];
    if (score >= lo.cut && score < hi.cut)
      return Math.floor(hi.pct + (hi.cut - score) / (hi.cut - lo.cut) * (lo.pct - hi.pct));
  }
  return null;
}

// !리그 채팅 명령용 — 앵커 현재 리그 상태를 한국어 한 문장으로. 데이터 없으면 null.
export async function getAnchorLeagueSummary(displayId: string): Promise<string | null> {
  try {
    const res = await net.fetch(
      `${TIKKE_SB_URL}/rest/v1/user_league_data?unique_id=eq.${encodeURIComponent(displayId)}&order=updated_at.desc&limit=1`,
      { headers: { apikey: TIKKE_SB_KEY, Authorization: `Bearer ${TIKKE_SB_KEY}` } },
    );
    if (!res.ok) return null;
    const rows = await res.json() as Array<Record<string, unknown>>;
    const lr = rows[0];
    if (!lr) return null;
    const tier = String(lr.league_tier_id ?? "");
    if (!tier) return null;
    const updatedAt = lr.updated_at ? new Date(String(lr.updated_at)).getTime() : 0;
    const isFresh = Date.now() - updatedAt < 15 * 60_000;
    const curPct = lr.current_percentile != null ? Number(lr.current_percentile) : null;
    // 정밀 상위 % — 컷 보간(배지 pinPercent와 동일). 실패 시 공식 IndexDescription 폴백.
    let pin: number | null = null;
    const classType = lr.class_type != null ? Number(lr.class_type) : null;
    const score = lr.score != null ? Number(lr.score) : null;
    if (isFresh && classType != null && score != null) {
      try {
        // A 유지컷은 2026-08-27 에 60% → 50% 로 바뀌었다. 되돌아갈 때를 대비해 둘 다 받는다(worker CANON_GROUPS 와 동일).
        const CANON: Record<string, number[]> = { A: [1, 10, 20, 50, 60], B: [1, 10, 20, 70], C: [10, 20, 80], D: [10, 20] };
        const canon = CANON[tier.charAt(0).toUpperCase()] ?? [];
        const cRes = await net.fetch(
          `${TIKKE_SB_URL}/rest/v1/league_cutoffs?class_type=eq.${classType}&league_date=eq.${leagueDateKST()}&order=created_at.desc&limit=200`,
          { headers: { apikey: TIKKE_SB_KEY, Authorization: `Bearer ${TIKKE_SB_KEY}` } },
        );
        if (cRes.ok) {
          const rows = await cRes.json() as Array<{ percentile: number; cutoff_score: number; owner_score?: number; gap_amount?: number }>;
          const byPct = new Map<number, number>();
          for (const r of rows) {
            // 컷 = 앵커 점수 + 남은 다이아. 저장된 cutoff_score 는 옛 관측이 섞여 부풀려질 수 있다.
            const raw = Number(r.owner_score ?? 0) + Number(r.gap_amount ?? 0);
            const p = Number(r.percentile), c = raw > 0 ? raw : Number(r.cutoff_score);
            if (!canon.includes(p) || !Number.isFinite(c)) continue;
            if (!byPct.has(p) || c > (byPct.get(p) ?? 0)) byPct.set(p, c); // MAX 채택 (serve와 동일)
          }
          const brackets = [...byPct].map(([pct, cut]) => ({ pct, cut }));
          const gp = lr.gap_percentile != null ? Number(lr.gap_percentile) : null;
          const ga = lr.gap_amount != null ? Number(lr.gap_amount) : null;
          if (gp != null && ga != null && ga > 0) {
            // 공식 gap이 있으면 그 목표 컷은 정확값(점수 + gap)으로 교체
            const i = brackets.findIndex((b) => b.pct === gp);
            if (i >= 0) brackets[i] = { pct: gp, cut: score + ga };
            else brackets.push({ pct: gp, cut: score + ga });
          }
          pin = computePinPercent(score, brackets);
        }
      } catch { /* 폴백 */ }
    }
    const shownPct = pin ?? curPct;
    let text = (isFresh && shownPct != null)
      ? `현재 ${tier} 리그 상위 ${shownPct}%입니다.`
      : `현재 ${tier} 리그입니다.`;
    // 누적 보유 조각 (틱톡 젬과 동일)
    const owned = lr.owned_fragments != null ? Number(lr.owned_fragments) : null;
    const totalFrag = lr.total_fragments != null ? Number(lr.total_fragments) : null;
    if (owned != null && totalFrag != null) text += ` 조각 ${owned}/${totalFrag} 보유.`;
    // 공식 gap이 15분 이내 fresh일 때만 부족분 문장 추가 (오버레이와 동일 규칙)
    const gapAmount = lr.gap_amount != null ? Number(lr.gap_amount) : null;
    if (gapAmount != null && gapAmount > 0 && Date.now() - updatedAt < 15 * 60_000) {
      // A 는 50(현행)·60(구형) 둘 다 유지선으로 인정한다 — 하나만 두면 전환 후 "유지" 문구가 사라진다.
      const KEEP_PCTS: Record<string, number[]> = { A: [50, 60], B: [70], C: [80], D: [20] };
      const keepPcts = KEEP_PCTS[tier.charAt(0).toUpperCase()] ?? [];
      const gp = Number(lr.gap_percentile);
      // TTLS 문구와 동일 정보: 목표 % + 유지/조각 획득
      const label = keepPcts.includes(gp)
        ? `상위 ${gp}% 유지`
        : `상위 ${gp}% 조각 +${lr.gap_fragments != null ? Number(lr.gap_fragments) : 1}`;
      text += ` ${label}까지 ${gapAmount.toLocaleString()} 다이아 남았습니다.`;
    }
    return text;
  } catch {
    return null;
  }
}

// 2b 시드 자가치유 — rank_view.ranks(같은 리그 상위 방송인)를 user_league_data 시드로 수확.
// 라이브 앵커 1명 수집이 그 리그 top-N 시드를 채워 thin 고리그를 점진 보강(harvester 발견 후보 확대).
// ignore-duplicates로 신규만 추가 — 기존 앵커 상태(배지용)는 절대 덮지 않음.
async function harvestSeeds(rankView: Record<string, unknown>, classType: number): Promise<void> {
  const ranks = rankView?.ranks as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(ranks) || ranks.length === 0) return;
  const now = new Date().toISOString();
  const rows: Record<string, unknown>[] = [];
  for (const r of ranks) {
    const u = r.user as Record<string, unknown> | undefined;
    const uniqueId = String(u?.display_id ?? "");
    const userId = String(u?.id_str ?? "");
    if (!uniqueId || !userId) continue;
    rows.push({ unique_id: uniqueId, user_id: userId, nickname: String(u?.nickname ?? ""), class_type: classType, score: Number(r.score ?? 0) || 0, updated_at: now });
  }
  if (rows.length === 0) return;
  try {
    await net.fetch(`${TIKKE_SB_URL}/rest/v1/user_league_data`, {
      method: "POST",
      headers: { apikey: TIKKE_SB_KEY, Authorization: `Bearer ${TIKKE_SB_KEY}`, "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates" },
      body: JSON.stringify(rows),
    });
    console.log(`[league-cutoff] harvested ${rows.length} seeds ct=${classType}`);
  } catch { /* 시드 수확 실패는 무시 */ }
}

async function reportRoomToWorker(classType: number, roomId: string, anchorId: string): Promise<void> {
  try {
    await net.fetch(`${WORKER_BASE}/league/report-room`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ class_type: classType, room_id: roomId, anchor_id: anchorId }),
    });
  } catch { /* 실패해도 무시 */ }
}

// 반환: cutoff를 실제로 수집·보고했으면 true. harvester가 방 죽음(false)을 감지해 재발견하는 데 사용.
// 기존 `void collectLeagueCutoff(...)` 호출처는 반환값을 무시하므로 영향 없음.
export async function collectLeagueCutoff(sessionId: string, roomId: string, anchorId: string, displayId?: string): Promise<boolean> {
  try {
    const res = await captureRankRaw(sessionId, roomId, anchorId, 16);
    const rankView = (((res?.raw as { data?: { data?: { rank_view?: Record<string, unknown> } } })?.data)?.data)?.rank_view;
    if (!rankView) return false;

    dumpRankViewOnce(rankView);

    // 앵커 본인 상태 저장(배지용) — cutoff 파싱 성공 여부와 독립.
    if (displayId) {
      const state = parseAnchorState(rankView);
      if (state) {
        await upsertAnchorState(displayId, state);
        console.log(`[league-cutoff] anchor state id=${displayId} ct=${state.class_type} score=${state.score} tier=${state.league_tier_id}`);
      }
    }

    const rec = parseCutoff(rankView);
    if (!rec) return false;
    const stored = await upsert(rec);
    console.log(`[league-cutoff] ${stored ? "reported" : "저장 실패"} ct=${rec.class_type} p=${rec.percentile} cut=${rec.cutoff_score} tier=${rec.league_tier_id}`);
    // Worker room pool에 등록 (30분 cron이 이 room으로 전체 클래스 수집)
    void reportRoomToWorker(rec.class_type, roomId, anchorId);
    // 2b — 같은 리그 상위 방송인을 시드로 수확 (harvester 발견 후보 확대, thin 고리그 자가치유)
    void harvestSeeds(rankView, rec.class_type);
    return stored; // 저장 실패를 성공으로 돌려주면 호출부 집계가 다시 조용한 실패를 가린다
  } catch (e) {
    console.error("[league-cutoff] collect error:", e);
    return false;
  }
}
