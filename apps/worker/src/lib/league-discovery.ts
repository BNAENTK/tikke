// uniqueId → 현재 라이브 roomId 해석 (헤드리스, 무서명). api-live/user/room 은 서명 불필요한 공개 GET.
// 워커가 데스크탑(tiktok-live-connector) 없이 스스로 라이브 앵커를 발견하기 위한 조각.
// liveRoom.status===2 = 현재 라이브. roomId 는 status 무관하게 스테일 값이 올 수 있으니 status 필터 필수.

const APILIVE_BASE = "https://www.tiktok.com/api-live/user/room/";

export interface RoomResolve {
  uniqueId: string;
  isLive: boolean;
  roomId?: string;
  anchorId?: string; // user.id (rank 조회 anchor_id)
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

// ── 앵커 리그 상태 (배지용) — 틱두처럼 서버사이드 상시 갱신 ──────────────
// 틱두는 연결 호스트의 리그상태(score/class_type/tier)를 rank_type=16 owner_rank에서 서버가 계산해 반환.
// tikke도 같은 owner_rank에서 추출 → user_league_data에 merge upsert. 배지가 이 행을 읽음.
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
    if (!res.ok) return off;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("json")) return off; // 챌린지/HTML 방어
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
