// DB 보존 정책 일괄 실행 — league_cutoffs / broadcaster_rank_snapshots는 오늘 포함 7일,
// viewer_crm은 날짜가 아니라 '쓸모' 기준으로 정리한다(아래 pruneViewerCrm 참고).
//
// 왜 필요한가: 과거에 UNIQUE 제약이 없어 merge-duplicates가 충돌 대상을 못 찾고 매번 INSERT →
// 285만 행/533MB로 Supabase 무료 한도를 넘긴 사고가 있었다. 제약은 복구됐지만(하루 250~300행 수준),
// 날짜가 무한정 누적되는 것 자체는 그대로여서 상한을 둔다.
//
// 카나리 행(source='canary', league_date=2099-12-31, class_type=99999)은 경쟁사 raw DB 도용 탐지
// 트랩이므로 **절대 삭제하지 않는다**. 미래 날짜라 기간 조건에는 안 걸리지만 source로 한 번 더 막는다.
// league_date가 1716 등으로 손상된 행도 함께 정리한다(과거 파싱 사고 잔재).
import type { Env } from "./auth";
import { adminKey } from "./auth";

// 보존 기간은 DB 함수 prune_league_cutoffs() 안에 고정돼 있다(sql/prune_league_cutoffs_v2.sql).
// source='final'(자정 확정 스냅샷)은 오늘 포함 15일, 그 외 원시 수집행은 7일.
// final 15일 보존으로 '저번주'/'저번주지금' 열의 지난주 같은 요일 기준선이 남는다.
// 원시행이 7일이어도 어제 데이터는 항상 남으므로 '전날 동시간'/'어제 최종' 기준선 계산에 영향 없다.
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
  // 삭제 RPC 는 관리자 키로 — 공개 키로 부를 수 있으면 누구나 부를 수 있다
  const supabaseKey = adminKey(env);
  if (!supabaseKey) return { ran: false, error: "supabase key missing" };

  try {
    // RLS 활성화 이후 anon 키로는 DELETE가 불가(정책/GRANT 차단) —
    // 삭제는 SECURITY DEFINER RPC prune_league_cutoffs()가 유일한 통로다.
    // 함수 로직이 고정돼 있어(7일 초과 + 손상 날짜, 카나리 제외) 누가 호출해도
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

    // 순위 스냅샷도 같은 7일 정책으로 정리한다. 하루 2,200행(18리그×99명 + 재측정)씩 쌓인다.
    // 지금 크기는 4MB로 한도와 무관하지만, 날짜가 무한정 누적되는 구조 자체를 막아둔다.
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

    // 시청자 롤업(일별/선물별/닉이력)도 같은 하루 1회 흐름에서 정리한다.
    // 원본 이벤트가 아니라 PK 단위 가산 행이라 증가가 완만하지만, 날짜가 무한 누적되는 구조는 막아둔다.
    try {
      const r4 = await fetch(`${supabaseUrl}/rest/v1/rpc/prune_viewer_rollups`, {
        method: "POST",
        headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ p_daily_days: 180, p_stale_days: 365 }),
      });
      if (r4.ok) console.log(`[cutoff-retention] viewer rollups pruned ${JSON.stringify(await r4.json())}`);
      else console.error(`[cutoff-retention] rollup prune ${r4.status}: ${(await r4.text()).slice(0, 150)}`);
    } catch (e) {
      console.error("[cutoff-retention] rollup prune 실패:", String(e).slice(0, 120));
    }

    await env.TIKKE_SETTINGS.put(STAMP_KEY, today);
    console.log(`[cutoff-retention] pruned ${deleted} rows via rpc`);
    return { ran: true, deleted };
  } catch (err) {
    return { ran: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// viewer_crm 은 5분 크론(실행 30초 제한)이 아니라 하루 1회 크론에서 나눠 정리한다.
// 날짜로 자르지 않는 이유: 시청자별 누적 상태라 잘라내면 visit_count/tier가 리셋돼
// 레드카펫과 단골 등급이 깨진다. 대신 (1) 오래된 프로필 URL 비우기 (2) 뜨내기 행만 삭제한다.
// DB 쪽 1회 상한 1,500행은 8초 제한 안에 끝나는 크기다(2,500행이 7.1초, 1만 행이 19초 걸렸다). 30회면 하루 4.5만 행이라
// 일일 증가분(약 7천 행)을 넘어 밀린 분량도 줄어든다.
const CRM_PRUNE_BATCH = 1500;
const CRM_PRUNE_ROUNDS = 30;

export async function pruneViewerCrm(env: Env): Promise<void> {
  const supabaseUrl = (env.SUPABASE_URL || "https://ihdubmvdpggiecnmhpsu.supabase.co").replace(/^﻿/, "");
  const supabaseKey = adminKey(env);
  if (!supabaseKey) return;
  let deleted = 0, cleared = 0;
  try {
    for (let i = 0; i < CRM_PRUNE_ROUNDS; i++) {
      const res = await fetch(`${supabaseUrl}/rest/v1/rpc/prune_viewer_crm`, {
        method: "POST",
        headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ p_stale_days: 7, p_driveby_days: 14, p_max_rows: CRM_PRUNE_BATCH }),
      });
      if (!res.ok) {
        console.error(`[cutoff-retention] crm prune ${res.status}: ${(await res.text()).slice(0, 150)}`);
        break;
      }
      const r = await res.json() as { deleted?: number; pics_cleared?: number };
      deleted += r.deleted ?? 0;
      cleared += r.pics_cleared ?? 0;
      if (!r.deleted && !r.pics_cleared) break;
    }
  } catch (e) {
    console.error("[cutoff-retention] crm prune 실패:", String(e).slice(0, 120));
  }
  console.log(`[cutoff-retention] viewer_crm pruned deleted=${deleted} pics_cleared=${cleared}`);
}
