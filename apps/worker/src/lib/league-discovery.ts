// uniqueId → 현재 라이브 roomId 해석 (헤드리스, 무서명). api-live/user/room 은 서명 불필요한 공개 GET.
// 워커가 데스크탑(tiktok-live-connector) 없이 스스로 라이브 앵커를 발견하기 위한 조각.
// liveRoom.status===2 = 현재 라이브. roomId 는 status 무관하게 스테일 값이 올 수 있으니 status 필터 필수.

const APILIVE_BASE = "https://www.tiktok.com/api-live/user/room/";

export interface RoomResolve {
  uniqueId: string;
  isLive: boolean;
  roomId?: string;
  anchorId?: string; // user.id (rank 조회 anchor_id)
  /** TikTok 이 차단(HTML 챌린지/비정상 응답)한 경우. "오프라인"과 구분해야 호출부가 백오프할 수 있다 */
  blocked?: boolean;
}

// api-live 는 서명 없이 공개. 필수 파라미터만 최소로.
function apiLiveUrl(uniqueId: string): string {
  const p = new URLSearchParams({
    aid: "1988",
    app_name: "tiktok_web",
    device_platform: "web_pc",
    uniqueId,
    sourceType: "54",
  });
  return `${APILIVE_BASE}?${p.toString()}`;
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export interface Seed { unique_id: string; user_id: string; class_type: number; score: number }

// ── 앵커 리그 상태 (배지용) — 서버사이드 상시 갱신 ──────────────
// 리그상태(score/class_type/tier)를 rank_type=16 owner_rank에서 추출 →
// user_league_data에 merge upsert. 배지가 이 행을 읽음.
interface AnchorState { class_type: number; score: number; league_tier_id: string }

export function parseAnchorState(rankView: Record<string, unknown>): AnchorState | null {
  const classType = (((rankView?.rank_extra_info as Record<string, unknown>)?.class_extra) as { class_type?: number })?.class_type;
  if (typeof classType !== "number") return null;
  const ownerRank = rankView?.owner_rank as Record<string, unknown> | undefined;
  const score = Number(ownerRank?.score ?? 0) || 0;
  const gap = ownerRank?.gap as Record<string, unknown> | undefined;
  const tier = (((((gap?.gap_extra as Record<string, unknown>)?.class_rank_extra as Record<string, unknown>)?.class_title as Record<string, unknown>)?.class_label as Record<string, unknown>)?.tip_text) as string | undefined;
  return { class_type: classType, score, league_tier_id: tier ?? "" };
}

// 앵커 본인 행 merge upsert. tier 빈값이면 제외(기존 tier 안 덮음).
export async function upsertAnchorState(supabaseUrl: string, supabaseKey: string, displayId: string, rankView: Record<string, unknown>): Promise<void> {
  const state = parseAnchorState(rankView);
  if (!state) return;
  const { league_tier_id, ...rest } = state;
  const row: Record<string, unknown> = { unique_id: displayId, ...rest, updated_at: new Date().toISOString() };
  if (league_tier_id) row.league_tier_id = league_tier_id;
  try {
    await fetch(`${supabaseUrl}/rest/v1/user_league_data`, {
      method: "POST",
      headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify([row]),
    });
  } catch { /* 앵커 상태 실패 무시 */ }
}

// rankView.ranks에서 anchor_id(user_id=id_str)에 해당하는 display_id 찾기 (앵커 상태 merge upsert용).
export function resolveDisplayId(rankView: Record<string, unknown>, anchorId: string): string | null {
  const ranks = rankView?.ranks as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(ranks)) return null;
  for (const r of ranks) {
    const u = r.user as Record<string, unknown> | undefined;
    if (String(u?.id_str ?? "") === anchorId) { const d = String(u?.display_id ?? ""); return d || null; }
  }
  return null;
}

// rank_view.ranks(같은 리그 상위 방송인)를 시드로 수확 — thin 고리그 자가치유(발견 후보 확대).
// ignore-duplicates로 신규만 추가(기존 앵커 상태 안 덮음).
export async function harvestRanksAsSeeds(supabaseUrl: string, supabaseKey: string, rankView: Record<string, unknown>, classType: number): Promise<void> {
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
    await fetch(`${supabaseUrl}/rest/v1/user_league_data`, {
      method: "POST",
      headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates" },
      body: JSON.stringify(rows),
    });
  } catch { /* 시드 수확 실패 무시 */ }
}

// 정렬된 리스트에서 균등 위치로 n개 추출(상위~하위 분산). 앵커 순위 다양화 → 다양한 퍼센타일 커버.
// 점수 top만 뽑으면 전부 최상위 → 1%만 수집됨. 데스크탑 harvester와 동일 전략.
export function stratifiedSample(sorted: Seed[], n: number): Seed[] {
  if (sorted.length <= n) return sorted;
  const picked = new Map<string, Seed>();
  for (let i = 0; i < n; i++) {
    const idx = Math.round((i / (n - 1)) * (sorted.length - 1));
    const s = sorted[idx];
    if (s && !picked.has(s.user_id)) picked.set(s.user_id, s);
  }
  return [...picked.values()];
}

// ── 임계 타겟 시드 선정 ────────────────────────────────────────────────────
// 컷오프는 "앵커가 목표 %까지 얼마 남았나"(gap_description)로만 읽을 수 있고, 틱톡은 앵커마다
// 그 사람 위치에 맞는 목표 하나만 보여준다. 따라서 상위 1%컷을 알려면 1% 임계 **바로 아래**에
// 있는 앵커를 폴링해야 한다. 점수 분포 균등 샘플(stratifiedSample)로는 대부분 하위권이 뽑혀
// 유지컷(B=70/C=80/D=20%)만 반복 수집되고 1/10/20%는 영구 공백이 된다 — 실측 대조에서 확인된 결함.
//
// 전략: 리그별로 캐논 임계 T_p를 알고(오늘 실측 우선, 없으면 어제), 점수가 T_p 바로 밑인 앵커를 고른다.
// 너무 멀리 아래면 틱톡이 더 쉬운 목표를 보여주므로 [T_p * NEAR_LO, T_p) 구간만 후보로 본다.
const NEAR_LO = 0.45;

// A 유지컷은 2026-08-27 부터 50% 다(그전 60%). 여기는 **수집 겨냥**용이라 지금 실제로 오는 쪽만 둔다 —
// 안 오는 60% 자리 앵커를 찾는 건 낭비고, `maint = Math.max(canon)` 계산도 50 으로 맞아야 한다.
// 서빙(routes/cutoffs.ts)은 되돌아갈 때를 대비해 50·60 둘 다 캐논으로 받는다.
const CANON_GROUPS: Array<{ min: number; max: number; pcts: number[] }> = [
  { min: 1800, max: 2000, pcts: [1, 10, 20, 50] },
  { min: 1100, max: 1500, pcts: [1, 10, 20, 70] },
  { min: 600, max: 1000, pcts: [10, 20, 80] },
  { min: 100, max: 500, pcts: [10, 20] },
];
export const canonPctsOf = (ct: number): number[] =>
  CANON_GROUPS.find((g) => ct >= g.min && ct <= g.max)?.pcts ?? [];

/** 리그별 캐논 임계값 — 오늘 수집분 우선, 비면 어제값으로 대체. */
/**
 * 앵커 선정에 쓸 캐논 임계값.
 *
 * sinceMs 를 주면 그 이후에 수집된 행만 쓴다. 낡은 임계로 앵커를 고르면 **계속 빗나간다** —
 * 컷은 하루 내내 오르므로 자정 값(예: B4 10% = 14,373) 바로 아래 앵커는 지금 기준으로는
 * 20% 구간에 있고, TikTok 은 그 사람에게 20% 안내를 준다. 실제로 2026-08-05 10:30 크론에서
 * B4 는 p=20 만 반복 수집하고 p=10 은 한 번도 못 쟀다.
 * 임계가 낡았으면 아예 넘기지 않는 편이 낫다 — 그러면 아래에서 순위 위치 기반으로 겨냥한다.
 */
export async function fetchCanonThresholds(
  supabaseUrl: string, supabaseKey: string, sinceMs?: number,
): Promise<Map<number, Map<number, number>>> {
  const KST = 9 * 3600 * 1000;
  const today = new Date(Date.now() + KST).toISOString().slice(0, 10);
  const yest = new Date(Date.now() + KST - 86400000).toISOString().slice(0, 10);
  const out = new Map<number, Map<number, number>>();
  const headers = { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` };
  const freshFilter = sinceMs ? `&created_at=gte.${new Date(sinceMs).toISOString()}` : "";
  // 신선 조건을 걸면 어제 행은 어차피 다 걸러지므로 오늘만 본다
  const days = sinceMs ? [today] : [yest, today];
  for (const day of days) { // today를 나중에 넣어 덮어쓰게
    try {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/league_cutoffs?league_date=eq.${day}&source=neq.canary${freshFilter}&select=class_type,percentile,cutoff_score&limit=2000`,
        { headers },
      );
      if (!res.ok) continue;
      const rows = (await res.json()) as Array<{ class_type: number; percentile: number; cutoff_score: number }>;
      for (const r of rows) {
        if (!canonPctsOf(r.class_type).includes(Number(r.percentile))) continue;
        let m = out.get(r.class_type);
        if (!m) { m = new Map(); out.set(r.class_type, m); }
        const cur = m.get(Number(r.percentile));
        const v = Number(r.cutoff_score);
        if (!Number.isFinite(v) || v <= 0) continue;
        if (cur == null || v > cur) m.set(Number(r.percentile), v);
      }
    } catch { /* 무시 — 임계 없으면 균등 샘플로 폴백 */ }
  }
  return out;
}

// 상위 400명 밖(=유지컷 자리)의 앵커는 따로 떠 온다. offset 조회 한 번.
async function fetchSeedsAt(
  supabaseUrl: string, headers: Record<string, string>, ct: number, at: number, picked: Map<string, Seed>,
): Promise<Seed[]> {
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/user_league_data?select=unique_id,user_id,class_type,score&class_type=eq.${ct}&score=gt.0&order=score.desc&offset=${at}&limit=3`,
      { headers },
    );
    if (!res.ok) return [];
    return ((await res.json()) as Seed[])
      .filter((s) => s.unique_id && s.user_id && Number(s.score) > 0 && !picked.has(s.user_id));
  } catch { return []; }
}

/**
 * 임계 타겟 시드. 각 캐논 퍼센타일마다 그 임계 바로 아래 앵커를 골라 반환한다.
 * missingByClass가 주어지면 그 퍼센타일만 노린다(이미 오늘 실측된 구간은 재수집 안 함).
 * 임계를 모르는 리그는 균등 샘플로 폴백.
 */
export async function fetchTargetedSeeds(
  supabaseUrl: string, supabaseKey: string,
  classTypes: number[],
  thresholds: Map<number, Map<number, number>>,
  missingByClass: Map<number, number[]>,
  perClass: number,
  // 유지컷 전용 임계 — 신선도를 따지지 않은 값(오늘 없으면 어제).
  maintThresholds?: Map<number, Map<number, number>>,
): Promise<Map<number, Seed[]>> {
  const byClass = new Map<number, Seed[]>();
  const headers = { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` };
  for (const ct of classTypes) {
    try {
      // 리그별로 조회 — 전역 score.desc + limit으로는 상위 리그가 결과를 독점해 D리그 시드가 안 나온다.
      const res = await fetch(
        `${supabaseUrl}/rest/v1/user_league_data?select=unique_id,user_id,class_type,score&class_type=eq.${ct}&score=gt.0&order=score.desc&limit=400`,
        { headers: { ...headers, Prefer: "count=exact" } },
      );
      if (!res.ok) continue;
      const list = ((await res.json()) as Seed[])
        .filter((s) => s.unique_id && s.user_id && Number.isFinite(Number(s.score)));
      if (!list.length) continue;
      // 리그 전체 인원 — 위치 겨냥에 필요하다. Content-Range: 0-399/3429 의 뒷부분.
      const total = Number(res.headers.get("content-range")?.split("/")[1]) || list.length;

      const canon = canonPctsOf(ct);
      const want = missingByClass.get(ct) ?? canon;
      const th = thresholds.get(ct);
      const picked = new Map<string, Seed>();
      // 유지컷 = 그룹에서 가장 쉬운(= % 가 가장 큰) 캐논 구간.
      const maint = canon.length ? Math.max(...canon) : -1;

      if (want.length) {
        for (const p of want) {
          // 낡은 임계의 실패 모드는 "앵커가 더 쉬운 구간으로 밀려 그쪽 안내를 받는다"이다.
          // 유지컷은 이미 가장 쉬운 캐논이라 밀릴 곳이 강등선(A 리그 99%)뿐이고 그건 캐논 밖이라
          // 서빙이 무시한다. 그래서 유지컷에 한해 낡은 임계도 쓴다 — 위치 겨냥보다 훨씬 정확하다
          // (실측 2026-08-07 A2: 실제 60%컷 22,747 은 풀의 41.6% 자리인데 풀 60% 자리는 5,388 이다).
          const T = th?.get(p) ?? (p === maint ? maintThresholds?.get(ct)?.get(p) : undefined);
          if (T) {
            // T 바로 아래(가장 가까운 순)에서 최대 2명 — 1명이 오프라인일 수 있어 여유를 둔다.
            const near = list
              .filter((s) => Number(s.score) < T && Number(s.score) >= T * NEAR_LO && !picked.has(s.user_id))
              .sort((a, b) => Number(b.score) - Number(a.score))
              .slice(0, 2);
            for (const s of near) picked.set(s.user_id, s);
            continue;
          }
          // 임계를 모르는 구간은 예전엔 통째로 건너뛰었다. 그런데 채우려는 게 바로 그 구간이라
          // 닭-달걀이 된다 — 유지컷(60~80%)은 임계가 없어 영영 겨냥되지 않았다
          // (2026-08-04 외부 대조: C1·C4·C5 80% 가 자정값에 묶여 최대 -96%).
          //
          // 임계 대신 **점수 분포에서의 위치**로 겨냥한다. 컷은 앵커가 받는 안내에서 나오고
          // 그 퍼센타일은 앵커의 위치로 정해지므로, "상위 P% 자리에 있는 사람"이면 된다.
          //
          // 그냥 최하위를 고르면 안 된다 — TikTok 은 앵커에게 **다음 목표**를 안내하므로
          // 이미 그 구간을 넘긴 사람은 더 위 구간을 받는다(실측: C4 20% 컷이 5,681 인데
          // 점수 5,346 앵커를 넣었더니 80% 가 아니라 20% 가 나왔다). 문턱 **바로 아래**여야 한다.
          //
          // list 는 score.desc 라 인덱스가 곧 순위다. P% 위치 = 전체 인원 * P/100.
          //
          // **list.length 로 나누면 안 된다** — list 는 상위 400명뿐이라 p=60 이 400*0.6=240위,
          // 즉 전체 3,429명 중 7% 자리를 가리켰다. 그 사람은 이미 10%컷 위라 TikTok 이 1% 목표를
          // 안내한다(실측 2026-08-07 A2: 240위 점수 88,983 > 10%컷 63,456). 유지컷(60~80%)이
          // 만성 공백이던 진짜 원인. 전체 인원 기준 60% 자리는 2,057위(5,388점)로 문턱 아래다.
          const at = Math.min(total - 1, Math.max(0, Math.floor((total * p) / 100)));
          const near = at < list.length
            ? list.slice(at, at + 3).filter((s) => !picked.has(s.user_id) && Number(s.score) > 0)
            : await fetchSeedsAt(supabaseUrl, headers, ct, at, picked);
          for (const s of near) picked.set(s.user_id, s);
        }
      }
      // 부족분은 균등 샘플로 채움(임계 미확보 리그 폴백 포함)
      if (picked.size < perClass) {
        for (const s of stratifiedSample(list, perClass - picked.size)) {
          if (!picked.has(s.user_id)) picked.set(s.user_id, s);
        }
      }
      if (picked.size) byClass.set(ct, [...picked.values()]);
    } catch { /* 리그 단위 실패는 건너뜀 */ }
  }
  return byClass;
}

// user_league_data(Supabase)에서 class별 시드를 점수 분포 전체서 분산 샘플링.
export async function fetchLeagueSeeds(supabaseUrl: string, supabaseKey: string, perClass: number): Promise<Map<number, Seed[]>> {
  const byClass = new Map<number, Seed[]>();
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/user_league_data?select=unique_id,user_id,class_type,score&class_type=not.is.null&order=score.desc&limit=4000`,
      { headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` } },
    );
    if (!res.ok) return byClass;
    const rows = (await res.json()) as Seed[];
    const full = new Map<number, Seed[]>();
    for (const r of rows) {
      if (typeof r.class_type !== "number" || !r.unique_id || !r.user_id) continue;
      const arr = full.get(r.class_type) ?? [];
      arr.push(r); full.set(r.class_type, arr);
    }
    for (const [ct, list] of full) byClass.set(ct, stratifiedSample(list, perClass));
  } catch { /* 시드 실패 → 빈 맵(폴링만 진행) */ }
  return byClass;
}

export async function resolveRoomId(uniqueId: string): Promise<RoomResolve> {
  const off: RoomResolve = { uniqueId, isLive: false };
  try {
    const res = await fetch(apiLiveUrl(uniqueId), {
      headers: { "User-Agent": UA, Accept: "application/json", Referer: "https://www.tiktok.com/" },
    });
    // 차단은 오프라인과 다르다 — 로컬 실측(2026-08-04): 350ms 간격 연사 시 8번째부터
    // 전부 HTML 챌린지가 와서 "전원 오프라인"처럼 보였다. blocked 를 세워 호출부가 알게 한다.
    if (!res.ok) return { ...off, blocked: true };
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("json")) return { ...off, blocked: true }; // 챌린지/HTML 방어
    const j = (await res.json()) as {
      data?: { user?: { roomId?: unknown; id?: unknown }; liveRoom?: { status?: unknown } };
    };
    const user = j?.data?.user ?? {};
    const liveRoom = j?.data?.liveRoom ?? {};
    const isLive = Number(liveRoom.status) === 2;
    const roomId = user.roomId != null ? String(user.roomId) : undefined;
    const anchorId = user.id != null ? String(user.id) : undefined;
    return { uniqueId, isLive, roomId: isLive ? roomId : undefined, anchorId };
  } catch {
    return off;
  }
}
