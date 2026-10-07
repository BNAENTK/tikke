// 앵커 리그 상태 계산 — 조각/유지 판정 규칙을 서버에 둔다.
// 오버레이가 직접 계산하면 캐논 퍼센타일 표와 판정 우선순위가 브라우저 소스에 그대로 노출된다.
// 오버레이는 이 결과를 받아 그리기만 한다.
import type { Env } from "../lib/auth";
import { servedPctsOf, classTypeOfTier } from "../../../../packages/shared/src/league";

// 캐논/유지 퍼센타일 표는 packages/shared/src/league.ts 하나로 모았다.
// 여기 사본이 남아 있던 동안 D1(500)은 서빙이 [10,20,80] 로 보고 배지는 [10,20] 으로 봐서
// 같은 리그의 유지컷이 화면마다 달랐다(2026-09-07 코덱스 리뷰에서 발견).
const maintPctsOf = (ct: number): number[] => (ct >= 1800 ? [50, 60] : [Math.max(...servedPctsOf(ct))]);

const FRESH_MS = 15 * 60_000; // 공식 수치가 이보다 오래되면 컷 계산으로 되돌린다
const DAY_MS = 24 * 3600_000;

// 지금 진행 중인 라운드의 종료 시각. 라운드는 매일 KST 자정(= 15:00 UTC)에 끝난다
// (user_league_data.round_end_at 실측값이 전부 15:00 UTC).
function currentRoundEnd(now: number): string {
  const d = new Date(now);
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 15);
  return new Date(end > now ? end : end + DAY_MS).toISOString();
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET,OPTIONS",
};

function json(body: unknown, status = 200, cacheSec = 0): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": cacheSec ? `public, max-age=${cacheSec}` : "no-store",
      ...CORS,
    },
  });
}

function sb(env: Env, path: string): Promise<Response> {
  const key = (env.SUPABASE_ANON_KEY ?? "").replace(/^﻿/, "");
  const base = (env.SUPABASE_URL ?? "").replace(/^﻿/, "").replace(/\/$/, "");
  return fetch(`${base}/rest/v1/${path}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
}

async function rows<T>(res: Response): Promise<T[]> {
  if (!res.ok) return [];
  try { return (await res.json()) as T[]; } catch { return []; }
}

interface LeagueRow {
  class_type?: number; league_tier_id?: string; score?: number; updated_at?: string;
  current_percentile?: number; gap_percentile?: number; gap_amount?: number; gap_fragments?: number;
  owned_fragments?: number; total_fragments?: number; round_end_at?: string;
}
interface RankRow { score?: number; class_type?: number; league_tier_id?: string }
interface CutRow { percentile?: number; cutoff_score?: number; league_tier_id?: string; owner_score?: number; gap_amount?: number }

// 컷 = 앵커 점수 + 남은 다이아. cutoffs.ts 와 같은 규칙이다 — 두 경로가 다른 값을 쓰면
// 한쪽이 틀려도 안 드러난다(2026-08-06 실제로 그랬다: 서빙은 재계산해 정확했는데
// 배지는 저장값을 읽어 최대 3.2배 부풀려진 값을 방송인에게 보여주고 있었다).
function cutOf(r: CutRow): number {
  const raw = Number(r.owner_score ?? 0) + Number(r.gap_amount ?? 0);
  return raw > 0 ? raw : Number(r.cutoff_score);
}

export async function handleAnchorLeague(request: Request, env: Env): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url);
  const username = (url.searchParams.get("u") ?? "").trim();
  if (!username || username.length > 40 || /[^\w.\-]/.test(username)) {
    return json({ ok: false, error: "bad_username" }, 400);
  }

  // 시크릿이 비어 있으면 fetch가 예외를 던져 500이 난다 — 원인이 드러나는 응답으로 바꾼다
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    return json({ ok: false, error: "supabase_not_configured" }, 503);
  }

  // league_date·snapshot_date 는 KST 날짜다(수집기·cutoffs.ts 모두 KST). UTC 날짜를 쓰면
  // 매일 KST 0~9시에 어제 컷(하루 끝의 높은 값)을 오늘 점수에 대 갭이 부풀려졌다.
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  const uid = encodeURIComponent(username);
  const isNum = /^\d+$/.test(username);

  const lr = (await rows<LeagueRow>(
    await sb(env, `user_league_data?unique_id=eq.${uid}&order=updated_at.desc&limit=1`),
  ))[0] ?? null;

  const rankFilter = isNum ? `broadcaster_unique_id=eq.${uid}` : `display_id=eq.${uid}`;
  let rr = (await rows<RankRow>(
    await sb(env, `broadcaster_rank_snapshots?${rankFilter}&snapshot_date=eq.${today}&order=created_at.desc&limit=1`),
  ))[0] ?? null;
  const rrToday = !!rr;
  if (!rr) {
    rr = (await rows<RankRow>(
      await sb(env, `broadcaster_rank_snapshots?${rankFilter}&order=snapshot_date.desc,created_at.desc&limit=1`),
    ))[0] ?? null;
  }
  if (!lr && !rr) return json({ ok: true, found: false }, 200, 30);

  // 리그와 점수는 **반드시 같은 행**에서 읽는다.
  // 예전엔 리그는 user_league_data, 점수는 순위표에서 각각 골랐다. 두 출처가 어긋나면
  // "A리그인데 B리그 점수" 같은 조합이 그대로 화면에 나간다
  // (2026-08-04 실측: @kkk_ari 가 A3 인데 B1 Class 1500 / 37,979 점으로 잠깐 표시됨 —
  //  본인 실제 값은 9,311 점이라 점수도 자기 것이 아니었다).
  // 두 행이 같은 리그를 가리킬 때만 점수를 순위표에서 보강한다. 어긋나면 최신 행만 믿는다.
  const sameLeague = lr?.class_type != null && rr?.class_type != null
    && Number(lr.class_type) === Number(rr.class_type);
  const primary: { class_type?: number; league_tier_id?: string; score?: number } | null =
    lr ?? rr ?? null;
  const classType = primary?.class_type ?? null;
  let leagueTier = primary?.league_tier_id ?? null;
  // 지난 라운드 값인가. 라운드가 끝나면 점수는 0부터 다시 쌓이고 컷도 새로 잡힌다.
  // 끝난 라운드 점수를 오늘 컷에 대면 엉뚱한 %·갭이 나오고, 그렇다고 아무것도 안 보내면
  // 배지가 "B3 ●●● 리그" 한 줄만 남아 고장 난 것처럼 보였다(2026-10-07 실사례: B3 전원이 10/03 값).
  // 이 앵커를 수집하는 앱이 없으면(TikTok 로그인 없이 연결 등) 이 상태가 된다.
  const now = Date.now();
  const lrRoundEnd = lr?.round_end_at ? new Date(lr.round_end_at).getTime() : NaN;
  const lrUpdated = lr?.updated_at ? new Date(lr.updated_at).getTime() : NaN;
  const lrStale = Number.isFinite(lrRoundEnd) ? lrRoundEnd <= now : !(now - lrUpdated < DAY_MS);
  const stale = lr ? lrStale && !(sameLeague && rrToday) : !rrToday;
  // 같은 리그면 순위표 점수가 더 신선하므로 우선, 아니면 기준 행의 점수를 쓴다.
  const effScore = stale ? null : (sameLeague ? rr?.score : undefined) ?? primary?.score ?? null;

  // 같은 퍼센타일은 최신 1건만 — created_at desc라 처음 만난 것이 최신이다
  let latest: CutRow[] = [];
  if (classType != null && effScore != null) {
    const cutoffs = await rows<CutRow>(
      await sb(env, `league_cutoffs?class_type=eq.${classType}&league_date=eq.${today}&order=created_at.desc&limit=200`),
    );
    const seen = new Set<string>();
    for (const c of cutoffs) {
      const k = String(c.percentile);
      if (seen.has(k)) continue;
      seen.add(k);
      latest.push(c);
    }
    if (!leagueTier) leagueTier = latest.find((c) => c.league_tier_id)?.league_tier_id ?? null;
  }

  // 조각 시스템 — 최하위(최대 %) 컷 = 유지컷, 나머지 = 조각컷(쉬운 % 순).
  // 수확기가 모은 앵커별 임의 % 행이 섞이므로 그룹 캐논 퍼센타일만 쓴다.
  // 티어 문자열(A1·D1…)이 있으면 그걸로 리그를 정하고, 없으면 class_type 을 쓴다.
  const ctForCanon = classTypeOfTier(String(leagueTier ?? "")) ?? classType ?? 0;
  const canon = servedPctsOf(ctForCanon);
  const byPct = new Map(latest.map((c) => [Number(c.percentile), cutOf(c)]));
  const maintCands = maintPctsOf(ctForCanon).filter((p) => canon.includes(p));
  // 값이 실제로 있는 유지 퍼센타일을 쓴다. 없으면 현행(목록 첫 번째)을 그대로 보고한다.
  const keepPct = maintCands.find((p) => byPct.has(p)) ?? maintCands[0] ?? Math.max(...canon);
  const keepCut = byPct.has(keepPct) ? byPct.get(keepPct)! : null;
  const pieceCuts = canon.filter((p) => !maintCands.includes(p)).sort((a, b) => b - a)
    .map((p) => ({ pct: p, cut: byPct.get(p) }))
    .filter((x): x is { pct: number; cut: number } => x.cut != null);

  // 공식 수치가 fresh면 컷 계산보다 우선한다.
  // current_percentile이 가장 정확하고, 없으면 gap_percentile로 추론한다
  // (다음 목표보다 쉬운 = 큰 % 조각은 이미 획득한 것으로 본다).
  let officialGap: { amount: number; pct: number; isKeep: boolean; frag: number | null } | null = null;
  let piecesOfficial: boolean[] | null = null;
  let keepSecured = false;
  let curPctFresh: number | null = null;
  const fresh = !stale && !!lr?.updated_at && now - new Date(lr.updated_at).getTime() < FRESH_MS;
  if (fresh) {
    const canonPieces = canon.filter((p) => !maintCands.includes(p)).sort((a, b) => b - a);
    const curPct = lr?.current_percentile != null ? Number(lr.current_percentile) : null;
    const gp = lr?.gap_percentile != null ? Number(lr.gap_percentile) : null;
    curPctFresh = curPct;
    if (curPct != null) {
      piecesOfficial = canonPieces.map((p) => curPct <= p);
      keepSecured = curPct <= keepPct;
    } else if (gp != null) {
      piecesOfficial = canonPieces.map((p) => p > gp);
      keepSecured = !maintCands.includes(gp);
    }
    if (lr?.gap_amount != null && Number(lr.gap_amount) > 0 && gp != null) {
      officialGap = {
        amount: Number(lr.gap_amount), pct: gp, isKeep: gp === keepPct,
        frag: lr?.gap_fragments != null ? Number(lr.gap_fragments) : null,
      };
    }
  }

  // 누적 보유 조각 → 젬 배열. 총 개수는 공식 total_fragments 우선.
  let piecesOwned: boolean[] | null = null;
  if (lr?.owned_fragments != null) {
    const totalFrag = Number(lr?.total_fragments) > 0 ? Number(lr.total_fragments) : canon.length - maintCands.length;
    const owned = Math.max(0, Math.min(totalFrag, Number(lr.owned_fragments)));
    piecesOwned = Array.from({ length: totalFrag }, (_, i) => i < owned);
  }

  return json({
    ok: true,
    found: true,
    tier: leagueTier ?? "",
    score: effScore != null ? Number(effScore) : null,
    updatedAtMs: lr?.updated_at ? new Date(lr.updated_at).getTime() : Date.now(),
    keepCut, keepPct, pieceCuts, officialGap, piecesOfficial, piecesOwned, keepSecured,
    curPct: curPctFresh,
    // stale = 오늘 라운드 값이 없다. 젬(보유 조각)은 라운드를 넘어 이어지므로 마지막 값을 그대로 둔다.
    stale,
    roundEndAt: !stale && lr?.round_end_at ? lr.round_end_at : currentRoundEnd(now),
  }, 200, 20); // 20초 캐시 — 오버레이가 자주 물어봐도 Supabase까지 가지 않는다
}
