// 한국 앵커 인증 집합 — "기준선을 새로 세울 자격"을 판단하는 근원
//
// 왜 필요한가: 예전엔 `broadcaster_rank_snapshots`에서 `region='kr'`인 행을 읽어 한국 앵커로
// 삼았다. 그런데 `saveLeagueRanks`는 저장할 때 `region:"kr"`을 무조건 박는다.
// **우리가 찍은 도장을 우리가 근거로 읽는 순환**이라, 해외 보드가 한 번 들어오면 거기 있던
// 99명이 전부 한국 앵커로 승격돼 다음 해외 보드를 정당화했다
// (2026-08-03 실측: A1 명단이 외부 순위 자료와 100개 중 4개만 겹침).
//
// 그래서 인증은 **바깥에서 온 근거로만** 쌓는다. 순위표에 들어 있다는 사실은 근거가 아니다.
//   (a) KR_BOOTSTRAP_HOSTS — K가 직접 확인해 준 계정
//   (b) 한국 라이브 목록 발견 — TikTok이 지역으로 골라 준 방
//
// 적용 범위는 일부러 좁게 잡았다. 이 집합은 **수립(기준선 생성)** 자격에만 쓴다.
// 기존 리그의 갱신까지 막으면 지금 96~99% 정확도로 잘 도는 리그가 인증이 쌓이기 전에
// 통째로 멈춘다. 오염은 수립 순간에 들어오므로 거기부터 막는 것이 비용 대비 효과가 크다.
import type { Env } from "./auth";

const KEY = "kr:verified_anchors";
const MAX_ANCHORS = 5000;   // KV 값 크기 방어. 넘치면 오래된 것부터 버린다

export interface VerifiedAnchors {
  /** anchor_id(숫자 문자열) → 마지막 인증 시각(ms) */
  ids: Record<string, number>;
}

export async function loadVerifiedAnchors(env: Env): Promise<VerifiedAnchors> {
  try {
    const raw = await env.TIKKE_SETTINGS.get(KEY);
    if (!raw) return { ids: {} };
    const j = JSON.parse(raw) as Partial<VerifiedAnchors>;
    return { ids: j.ids && typeof j.ids === "object" ? j.ids : {} };
  } catch {
    // KV 손상 시 cron이 죽지 않게. 빈 집합이면 수립이 막힐 뿐 오염은 안 된다(안전한 실패).
    return { ids: {} };
  }
}

/**
 * 인증 집합에 앵커를 더한다. 호출부는 반드시 (a)·(b) 경로에서만 불러야 한다.
 * 여러 개를 한 번에 받아 KV 쓰기를 줄인다.
 */
export async function addVerifiedAnchors(env: Env, anchorIds: string[]): Promise<number> {
  const clean = anchorIds.map(String).filter((s) => /^\d{5,25}$/.test(s));
  if (!clean.length) return 0;
  const cur = await loadVerifiedAnchors(env);
  const now = Date.now();
  let added = 0;
  for (const id of clean) {
    if (cur.ids[id] === undefined) added++;
    cur.ids[id] = now;
  }
  let entries = Object.entries(cur.ids);
  if (entries.length > MAX_ANCHORS) entries = entries.sort((a, b) => b[1] - a[1]).slice(0, MAX_ANCHORS);
  await env.TIKKE_SETTINGS.put(KEY, JSON.stringify({ ids: Object.fromEntries(entries) }));
  return added;
}
