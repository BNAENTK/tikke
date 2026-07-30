// league_cutoffs 보존 정책 — 오늘+어제는 전량, 그 이전 7일만 남기고 삭제.
//
// 왜 필요한가: 과거에 UNIQUE 제약이 없어 merge-duplicates가 충돌 대상을 못 찾고 매번 INSERT →
// 285만 행/533MB로 Supabase 무료 한도를 넘긴 사고가 있었다. 제약은 복구됐지만(하루 250~300행 수준),
// 날짜가 무한정 누적되는 것 자체는 그대로여서 상한을 둔다.
//
// 카나리 행(source='canary', league_date=2099-12-31, class_type=99999)은 경쟁사 raw DB 도용 탐지
// 트랩이므로 **절대 삭제하지 않는다**. 미래 날짜라 기간 조건에는 안 걸리지만 source로 한 번 더 막는다.
// league_date가 1716 등으로 손상된 행도 함께 정리한다(과거 파싱 사고 잔재).
import type { Env } from "./auth";

const RETAIN_DAYS = 8; // 오늘(D0) + 어제(D1) + 그 이전 7일(D2~D8)
const KST_OFFSET = 9 * 3600 * 1000;
const STAMP_KEY = "cutoff:last_prune";

function kstToday(): string {
  return new Date(Date.now() + KST_OFFSET).toISOString().slice(0, 10);
}

function kstDateMinus(days: number): string {
  return new Date(Date.now() + KST_OFFSET - days * 86400000).toISOString().slice(0, 10);
}

/**
 * 하루 1회만 실제 삭제를 수행한다(KV에 마지막 실행 날짜 기록). cron이 5분마다 돌아도 부담 없음.
 * force=true면 날짜 가드를 무시(관리자 수동 트리거용).
 */
export async function pruneLeagueCutoffs(env: Env, force = false): Promise<{ ran: boolean; deleted?: number; error?: string }> {
  const today = kstToday();
  if (!force) {
    const last = await env.TIKKE_SETTINGS.get(STAMP_KEY);
    if (last === today) return { ran: false };
  }

  const supabaseUrl = (env.SUPABASE_URL || "https://ihdubmvdpggiecnmhpsu.supabase.co").replace(/^﻿/, "");
  const supabaseKey = (env.SUPABASE_ANON_KEY ?? "").replace(/^﻿/, "");
  if (!supabaseKey) return { ran: false, error: "SUPABASE_ANON_KEY missing" };

  const cutoff = kstDateMinus(RETAIN_DAYS);
  const headers = {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    Prefer: "count=exact",
  };

  try {
    // ① 보존 기간 초과 (카나리/미래 날짜 제외)
    const oldRes = await fetch(
      `${supabaseUrl}/rest/v1/league_cutoffs?league_date=lt.${cutoff}&league_date=gte.2026-01-01&source=neq.canary`,
      { method: "DELETE", headers },
    );
    if (!oldRes.ok) return { ran: false, error: `delete old ${oldRes.status}` };
    const oldCount = Number(oldRes.headers.get("content-range")?.split("/")?.[1] ?? 0);

    // ② 손상 날짜 (2026 이전). 카나리는 2099라 여기 안 걸린다.
    const badRes = await fetch(
      `${supabaseUrl}/rest/v1/league_cutoffs?league_date=lt.2026-01-01&source=neq.canary`,
      { method: "DELETE", headers },
    );
    const badCount = badRes.ok ? Number(badRes.headers.get("content-range")?.split("/")?.[1] ?? 0) : 0;

    await env.TIKKE_SETTINGS.put(STAMP_KEY, today);
    const deleted = oldCount + badCount;
    console.log(`[cutoff-retention] pruned ${deleted} rows (older than ${cutoff}, corrupt=${badCount})`);
    return { ran: true, deleted };
  } catch (err) {
    return { ran: false, error: err instanceof Error ? err.message : String(err) };
  }
}
