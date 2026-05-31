// rank_type=16(ClassRank) 응답의 owner_rank.gap을 파싱해 리그 컷오프를 Tikke Supabase에 보고 (크라우드소싱 자체 수집)
import { net } from "electron";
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
}

// 리그 날짜 = KST(UTC+9) 기준 날짜. tikdo 데이터와 동일 규칙.
function leagueDateKST(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function pieceInts(gapDesc: unknown): number[] {
  const pieces = (gapDesc as { pieces?: Array<{ string_value?: string }> })?.pieces ?? [];
  return pieces.map((p) => parseInt(String(p?.string_value ?? ""), 10));
}

// rank_view에서 컷오프 1점 추출. 리그 미참가/데이터 없으면 null.
export function parseCutoff(rankView: Record<string, unknown>): CutoffRecord | null {
  const classType = (((rankView?.rank_extra_info as Record<string, unknown>)?.class_extra) as { class_type?: number })?.class_type;
  if (typeof classType !== "number") return null;

  const ownerRank = rankView?.owner_rank as Record<string, unknown> | undefined;
  const gap = ownerRank?.gap as Record<string, unknown> | undefined;
  if (!gap) return null;

  // gap_description: "{0} more Diamonds needed to make the top {1}% ..." → pieces[0]=다이아, pieces[1]=목표%
  const nums = pieceInts(gap.gap_description);
  const diamondsNeeded = nums[0];
  const targetPercentile = nums[1];
  if (!Number.isFinite(diamondsNeeded) || !Number.isFinite(targetPercentile)) return null;
  if (targetPercentile < 1 || targetPercentile > 99) return null;

  const ownerScore = Number(ownerRank?.score ?? 0) || 0;
  const cutoffScore = ownerScore + diamondsNeeded;

  const tier = (((((gap.gap_extra as Record<string, unknown>)?.class_rank_extra as Record<string, unknown>)?.class_title as Record<string, unknown>)?.class_label as Record<string, unknown>)?.tip_text) as string | undefined;

  const now = new Date().toISOString();
  return {
    class_type: classType,
    percentile: targetPercentile,
    cutoff_score: cutoffScore,
    league_tier_id: tier ?? "",
    league_date: leagueDateKST(),
    created_at: now,
    history_yn: null,
  };
}

async function upsert(rec: CutoffRecord): Promise<void> {
  await net.fetch(`${TIKKE_SB_URL}/rest/v1/league_cutoffs`, {
    method: "POST",
    headers: {
      apikey: TIKKE_SB_KEY,
      Authorization: `Bearer ${TIKKE_SB_KEY}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify([rec]),
  });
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

export async function collectLeagueCutoff(sessionId: string, roomId: string, anchorId: string): Promise<void> {
  try {
    const res = await captureRankRaw(sessionId, roomId, anchorId, 16);
    const rankView = (((res?.raw as { data?: { data?: { rank_view?: Record<string, unknown> } } })?.data)?.data)?.rank_view;
    if (!rankView) return;
    const rec = parseCutoff(rankView);
    if (!rec) return;
    await upsert(rec);
    console.log(`[league-cutoff] reported ct=${rec.class_type} p=${rec.percentile} cut=${rec.cutoff_score} tier=${rec.league_tier_id}`);
    // Worker room pool에 등록 (30분 cron이 이 room으로 전체 클래스 수집)
    void reportRoomToWorker(rec.class_type, roomId, anchorId);
  } catch (e) {
    console.error("[league-cutoff] collect error:", e);
  }
}
