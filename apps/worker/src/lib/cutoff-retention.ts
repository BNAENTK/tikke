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

// 보존 기간(오늘+어제+이전 7일)은 DB 함수 prune_league_cutoffs() 안에 고정돼 있다.
const KST_OFFSET = 9 * 3600 * 1000;
const STAMP_KEY = "cutoff:last_prune";

function kstToday(): string {
  return new Date(Date.now() + KST_OFFSET).toISOString().slice(0, 10);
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

  try {
    // RLS 활성화 이후 anon 키로는 DELETE가 불가(정책/GRANT 차단) —
    // 삭제는 SECURITY DEFINER RPC prune_league_cutoffs()가 유일한 통로다.
    // 함수 로직이 고정돼 있어(8일 초과 + 손상 날짜, 카나리 제외) 누가 호출해도
    // 정해진 보존 정책 이상은 못 지운다.
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/prune_league_cutoffs`, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    if (!res.ok) return { ran: false, error: `rpc ${res.status}: ${(await res.text()).slice(0, 150)}` };
    const deleted = Number(await res.json()) || 0;

    // 순위 스냅샷도 같은 주기로 정리한다. 하루 1,782행(18리그×99명)씩 쌓이므로
    // 방치하면 league_cutoffs가 무료 한도를 넘겼던 것과 같은 일이 반복된다.
    try {
      const r2 = await fetch(`${supabaseUrl}/rest/v1/rpc/prune_rank_snapshots`, {
        method: "POST",
        headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, "Content-Type": "application/json" },
        body: "{}",
      });
      if (r2.ok) console.log(`[cutoff-retention] rank snapshots pruned ${Number(await r2.json()) || 0} rows`);
      else console.error(`[cutoff-retention] rank prune ${r2.status}`);
    } catch (e) {
      console.error("[cutoff-retention] rank prune 실패:", String(e).slice(0, 120));
    }

    await env.TIKKE_SETTINGS.put(STAMP_KEY, today);
    console.log(`[cutoff-retention] pruned ${deleted} rows via rpc`);
    return { ran: true, deleted };
  } catch (err) {
    return { ran: false, error: err instanceof Error ? err.message : String(err) };
  }
}
