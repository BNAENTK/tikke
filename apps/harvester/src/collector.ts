// rank_type=16 응답의 owner_rank.gap 파싱 → league_cutoffs 보고.
//
// apps/desktop/electron/services/league-cutoff-collector.ts 의 상시 호스트 이식본이다.
// 파싱 규칙(parseCutoff/parseAnchorState)을 고칠 땐 데스크탑 원본·워커
// (rank-cron.ts parseCutoffFromRankView)와 함께 고친다 — 셋이 같은 응답을 본다.
// 데스크탑 전용 경로(히든 브라우저 캡처, rank_view 덤프, !리그 채팅 요약)는 뺐고,
// TikTok 호출은 tiktok.ts 의 순수 fetch(fetchClassRankRaw)로 대체했다.
import { isStorablePct } from "@tikke/shared";
import { fetchClassRankRaw } from "./tiktok";
import type { HarvesterConfig } from "./config";

interface CutoffRecord {
  class_type: number;
  percentile: number;
  cutoff_score: number;
  league_tier_id: string;
  league_date: string;
  created_at: string;
  history_yn: null;
  // RLS 가 'tikke'/'ext'/'user' 만 허용한다. 상시 호스트는 앱 하베스터와 같은 실측 경로라
  // 'user' 를 쓴다 — 새 라벨을 만들면 RLS·서빙·수집 감시(fetchCollectionHealth)를 전부
  // 같이 바꿔야 하고, 하나라도 빠뜨리면 조용히 배제된다.
  source: string;
  owner_score: number;
  gap_amount: number;
  gap_variant: string | null;
  anchor_rank: number | null;
  snapshot_at: string;
  round_end_at: string | null;
}

// 리그 날짜 = KST(UTC+9) 기준 날짜.
function leagueDateKST(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// TikTok 표시 숫자 파싱 — "66.2K"/"1.2M" 축약과 "49,365" 콤마 모두 처리. 불가면 NaN.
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
  // beNumberX = "몇 위가 되려면" — 순위 목표라 퍼센타일 컷이 아니다 (데스크탑 원본 주석 참조).
  if (gapVariantKey && /beNumberX/i.test(gapVariantKey)) return null;

  const nums = pieceInts(gap.gap_description);
  const diamondsNeeded = nums[0];
  const targetPercentile = nums[1];
  if (!Number.isFinite(diamondsNeeded) || !Number.isFinite(targetPercentile)) return null;
  if (targetPercentile < 1 || targetPercentile > 99) return null;
  if (!isStorablePct(classType, targetPercentile)) return null;

  const ownerScore = Number(ownerRank?.score ?? 0) || 0;
  const cutoffScore = ownerScore + diamondsNeeded;

  const tier = (((((gap.gap_extra as Record<string, unknown>)?.class_rank_extra as Record<string, unknown>)?.class_title as Record<string, unknown>)?.class_label as Record<string, unknown>)?.tip_text) as string | undefined;
  const anchorRank = Number((ownerRank as Record<string, unknown>)?.rank);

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
    gap_variant: gapVariantKey,
    anchor_rank: Number.isFinite(anchorRank) ? anchorRank : null,
    snapshot_at: now,
    round_end_at: roundEndAt,
  };
}

async function upsert(rec: CutoffRecord, cfg: HarvesterConfig): Promise<boolean> {
  // on_conflict 필수 — merge-duplicates는 기본 PK(id, 대리키)만 봐서 UNIQUE 키 충돌 시 409
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/league_cutoffs?on_conflict=class_type,percentile,league_tier_id,league_date,source`, {
    method: "POST",
    headers: {
      apikey: cfg.supabaseKey,
      Authorization: `Bearer ${cfg.supabaseKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify([rec]),
  });
  if (!res.ok) console.error(`[harvester] upsert 실패 ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return res.ok;
}

// 앵커 본인 현재 리그 상태 (배지용). 데스크탑 collector 와 동일 구조.
interface AnchorState {
  class_type: number;
  score: number;
  league_tier_id: string;
  round_end_at?: string;
  gap_amount: number | null;
  gap_percentile: number | null;
  current_percentile: number | null;
  owned_tiles: number | null;
  owned_fragments: number | null;
  total_fragments: number | null;
  gap_fragments: number | null;
}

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

export function parseAnchorState(rankView: Record<string, unknown>): AnchorState | null {
  const classType = (((rankView?.rank_extra_info as Record<string, unknown>)?.class_extra) as { class_type?: number })?.class_type;
  if (typeof classType !== "number") return null;

  const ownerRank = rankView?.owner_rank as Record<string, unknown> | undefined;
  const score = Number(ownerRank?.score ?? 0) || 0;

  const gap = ownerRank?.gap as Record<string, unknown> | undefined;
  const tier = (((((gap?.gap_extra as Record<string, unknown>)?.class_rank_extra as Record<string, unknown>)?.class_title as Record<string, unknown>)?.class_label as Record<string, unknown>)?.tip_text) as string | undefined;

  const state: AnchorState = {
    class_type: classType, score, league_tier_id: tier ?? "",
    gap_amount: null, gap_percentile: null, current_percentile: null, owned_tiles: null,
    owned_fragments: null, total_fragments: null, gap_fragments: null,
  };
  const classTitle = (gap?.gap_extra as Record<string, unknown>)?.class_rank_extra as Record<string, unknown> | undefined;
  const title = classTitle?.class_title as { get_star_number?: number; total_star_number?: number } | undefined;
  if (Number.isFinite(Number(title?.get_star_number))) state.owned_fragments = Number(title!.get_star_number);
  if (Number.isFinite(Number(title?.total_star_number)) && Number(title?.total_star_number) > 0) state.total_fragments = Number(title!.total_star_number);
  const nums = pieceInts(gap?.gap_description);
  if (nums.length >= 2 && nums[0] > 0 && nums[1] >= 1 && nums[1] <= 99) {
    state.gap_amount = nums[0];
    state.gap_percentile = nums[1];
    if (nums.length >= 3 && nums[2] >= 1 && nums[2] <= 10) state.gap_fragments = nums[2];
  }
  const idx = pieceInts(gap?.IndexDescription);
  if (idx.length >= 1 && idx[0] >= 1 && idx[0] <= 99) state.current_percentile = idx[0];
  const tiles = Number((((rankView?.rank_extra_info as Record<string, unknown>)?.tile_extra) as { tiles_available?: number })?.tiles_available);
  if (Number.isFinite(tiles) && tiles >= 0) state.owned_tiles = tiles;
  const nextPeriod = Number(rankView?.next_period_time_stamp);
  if (Number.isFinite(nextPeriod) && nextPeriod * 1000 > Date.now() && nextPeriod * 1000 < Date.now() + 8 * 86400_000) {
    state.round_end_at = new Date(nextPeriod * 1000).toISOString();
  } else {
    const cd = findCountdownSec(rankView);
    if (cd) state.round_end_at = new Date(Date.now() + cd.sec * 1000).toISOString();
  }
  return state;
}

// user_league_data에 앵커 본인 행(unique_id=displayId) merge upsert. 배지가 이 행을 읽음.
async function upsertAnchorState(displayId: string, state: AnchorState, cfg: HarvesterConfig): Promise<void> {
  const { league_tier_id, ...rest } = state;
  const row: Record<string, unknown> = { unique_id: displayId, ...rest, updated_at: new Date().toISOString() };
  if (league_tier_id) row.league_tier_id = league_tier_id;
  await fetch(`${cfg.supabaseUrl}/rest/v1/user_league_data`, {
    method: "POST",
    headers: {
      apikey: cfg.supabaseKey,
      Authorization: `Bearer ${cfg.supabaseKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify([row]),
  });
}

// 2b 시드 자가치유 — rank_view.ranks(같은 리그 상위 방송인)를 user_league_data 시드로 수확.
async function harvestSeeds(rankView: Record<string, unknown>, classType: number, cfg: HarvesterConfig): Promise<void> {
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
    await fetch(`${cfg.supabaseUrl}/rest/v1/user_league_data`, {
      method: "POST",
      headers: { apikey: cfg.supabaseKey, Authorization: `Bearer ${cfg.supabaseKey}`, "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates" },
      body: JSON.stringify(rows),
    });
  } catch { /* 시드 수확 실패는 무시 */ }
}

// Worker room pool에 등록 (30분 cron이 이 room으로 전체 클래스 수집)
async function reportRoomToWorker(classType: number, roomId: string, anchorId: string, cfg: HarvesterConfig): Promise<void> {
  try {
    await fetch(`${cfg.workerBase}/league/report-room`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ class_type: classType, room_id: roomId, anchor_id: anchorId }),
    });
  } catch { /* 실패해도 무시 */ }
}

// 반환: cutoff를 실제로 수집·보고했으면 true. harvester가 방 죽음(false)을 감지해 재발견하는 데 사용.
export async function collectLeagueCutoff(
  sessionId: string, roomId: string, anchorId: string, displayId: string | undefined, cfg: HarvesterConfig,
): Promise<boolean> {
  try {
    const { rankView } = await fetchClassRankRaw(sessionId, roomId, anchorId);
    if (!rankView) return false;

    if (displayId) {
      const state = parseAnchorState(rankView);
      if (state) await upsertAnchorState(displayId, state, cfg);
    }

    const rec = parseCutoff(rankView);
    if (!rec) return false;
    const stored = await upsert(rec, cfg);
    console.log(`[harvester] ${stored ? "reported" : "저장 실패"} ct=${rec.class_type} p=${rec.percentile} cut=${rec.cutoff_score} tier=${rec.league_tier_id}`);
    void reportRoomToWorker(rec.class_type, roomId, anchorId, cfg);
    void harvestSeeds(rankView, rec.class_type, cfg);
    return stored;
  } catch (e) {
    console.error("[harvester] collect error:", String(e).slice(0, 160));
    return false;
  }
}
