// 시청자 CRM 누적 카드 수집 — member(입장)/gift 이벤트 누적 → Supabase viewer_crm 저장
import { net } from "electron";
import { getSetting } from "./settings";
import { getSupabaseClient } from "./supabase";

const TIKKE_SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const TIKKE_SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

export type CrmTier = "new" | "regular" | "vip" | "legend";

export interface CrmCard {
  broadcaster_id: string;
  unique_id: string;
  user_id?: string;
  nickname?: string;
  profile_pic_url?: string;
  total_diamond: number;
  visit_count: number;
  gift_count: number;
  first_seen: string;
  last_seen: string;
  last_gift_at?: string;
  notes?: string;
  tags: string[];
  tier: CrmTier;
  sec_uid?: string;
  follower_count?: number;
  following_count?: number;
  is_verified?: boolean;
  signature?: string;
  region?: string;
  last_profile_fetch?: string;
}

interface VisitDelta {
  unique_id: string;
  user_id?: string;
  nickname?: string;
  profile_pic_url?: string;
  visit_delta: number;
  diamond_delta: number;
  gift_delta: number;
  last_seen: string;
  last_gift_at?: string;
}

// 방문 집계 단위 = KST 하루. 자정을 넘겨 다시 오면 +1이고, 같은 날 몇 번을 드나들어도 1회다.
// 예전엔 3시간 창이었는데 두 가지가 어긋났다:
//  - 같은 날이라도 3시간 넘게 비우고 돌아오면 또 세어 하루에 2~3회가 붙었다
//  - 판정 기준이 메모리에만 있어 앱을 재시작하면 같은 날 사람도 다시 세었다
// 그래서 메모리(같은 세션 중복 방지)와 카드의 last_seen(재시작 후에도 남는 근거)을 함께 본다.
const visitDayKey = new Map<string, string>();

function kstDayKey(ms: number): string {
  return new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// 오늘(KST) 이미 방문을 센 시청자인가
function countedToday(uniqueId: string, card: CrmCard | null): boolean {
  const today = kstDayKey(Date.now());
  if (visitDayKey.get(uniqueId) === today) return true;
  const seen = card?.last_seen ? Date.parse(card.last_seen) : NaN;
  return Number.isFinite(seen) && kstDayKey(seen) === today;
}
const pendingDeltas = new Map<string, VisitDelta>();
const cardCache = new Map<string, CrmCard>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let _broadcasterId = "";

export function setBroadcasterId(id: string): void {
  _broadcasterId = id.toLowerCase().trim();
}

function sbHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: TIKKE_SB_KEY,
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

// DB 장애 시 백오프. 예전엔 실패해도 입장/선물 이벤트마다 카드 조회를, 3초마다 배치 전체 재전송을 해서
// 앱 2대가 분당 수천 건을 쏟아 DB 회복을 막았다(2026-11-27 장애: 다운 중 viewer_crm GET 7,929건).
// 5xx·429·네트워크 오류가 나면 3초→6초→…→최대 5분 동안 요청 자체를 내보내지 않는다. 증분은 큐에 남는다.
const BACKOFF_BASE_MS = 3_000;
const BACKOFF_MAX_MS = 5 * 60_000;
let failStreak = 0;
let blockedUntil = 0;

class CrmBackoffError extends Error {
  constructor() { super("crm backoff"); }
}

function noteFailure(): void {
  failStreak += 1;
  const delay = Math.min(BACKOFF_BASE_MS * 2 ** (failStreak - 1), BACKOFF_MAX_MS);
  // 여러 PC 가 같은 순간에 몰려 재시도하지 않도록 ±20% 흔든다
  blockedUntil = Date.now() + delay * (0.8 + Math.random() * 0.4);
  if (failStreak === 1 || failStreak % 5 === 0) {
    console.warn(`[crm-collector] Supabase 오류 ${failStreak}회 연속 — ${Math.round(delay / 1000)}초 동안 요청 중지`);
  }
}

async function sbFetch(path: string, token: string, init: RequestInit & { headers?: Record<string, string> } = {}): Promise<Response> {
  if (Date.now() < blockedUntil) throw new CrmBackoffError();
  let res: Response;
  try {
    res = await net.fetch(`${TIKKE_SB_URL}${path}`, {
      ...init,
      headers: sbHeaders(token, init.headers ?? {}),
    });
  } catch (err) {
    noteFailure();
    throw err;
  }
  if (res.status >= 500 || res.status === 429) noteFailure();
  else failStreak = 0;
  return res;
}

// 소유권 확인 결과. 계정과 방송이 바뀌면 다시 확인해야 해서 "사용자|방송" 단위로 기억한다.
let claimKey = "";
let claimResult: boolean | null = null;

// 이 방송의 소유자로 확인된 토큰만 돌려준다. 시청자 카드는 방송인 본인만 읽고 쓴다.
// 예전엔 anon 키로 호출해 누구나 전 방송인의 카드를 읽고 고칠 수 있었다.
// 토큰이 없으면 호출하지 않는다 — 읽기만 실패한 채 쓰면 빈 카드 기준으로 누적값을 덮어쓴다.
async function ownerToken(): Promise<string | null> {
  if (!_broadcasterId) return null;
  try {
    const { data } = await getSupabaseClient().auth.getSession();
    const session = data.session;
    if (!session) return null;
    const key = `${session.user.id}|${_broadcasterId}`;
    if (key !== claimKey) {
      claimKey = key;
      claimResult = null;
    }
    if (claimResult === null) {
      const res = await sbFetch("/rest/v1/rpc/fn_crm_claim_broadcaster", session.access_token, {
        method: "POST",
        body: JSON.stringify({ p_broadcaster: _broadcasterId }),
      });
      if (!res.ok) {
        console.error("[crm-collector] 소유권 확인 실패:", res.status);
        return null;
      }
      claimResult = (await res.json()) === true;
      if (!claimResult) console.warn("[crm-collector] 다른 계정이 소유한 방송이라 CRM 을 쓰지 않습니다:", _broadcasterId);
    }
    return claimResult ? session.access_token : null;
  } catch (err) {
    if (!(err instanceof CrmBackoffError)) console.error("[crm-collector] 소유권 확인 오류:", String(err).slice(0, 160));
    return null;
  }
}

// 등급 기준은 사용자 설정 — 다이아/방문 둘 중 하나만 충족해도 승급, 0=조건 미사용
function tierMet(totalDiamond: number, visitCount: number, minDiamond: number, minVisits: number): boolean {
  return (minDiamond > 0 && totalDiamond >= minDiamond) || (minVisits > 0 && visitCount >= minVisits);
}

function computeTier(totalDiamond: number, visitCount: number): CrmTier {
  if (tierMet(totalDiamond, visitCount, getSetting("crmTierLegendDiamonds"), getSetting("crmTierLegendVisits"))) return "legend";
  if (tierMet(totalDiamond, visitCount, getSetting("crmTierVipDiamonds"), getSetting("crmTierVipVisits"))) return "vip";
  if (tierMet(totalDiamond, visitCount, getSetting("crmTierRegularDiamonds"), getSetting("crmTierRegularVisits"))) return "regular";
  return "new";
}

// 기준 변경 후 전체 카드 등급 재계산 — 바뀐 행만 PATCH
export async function recomputeAllTiers(): Promise<{ updated: number; total: number }> {
  const token = await ownerToken();
  if (!token) return { updated: 0, total: 0 };
  const bid = encodeURIComponent(_broadcasterId);
  let updated = 0;
  let total = 0;
  let offset = 0;
  const PAGE = 1000;
  for (;;) {
    const res = await sbFetch(
      `/rest/v1/viewer_crm?broadcaster_id=eq.${bid}&select=unique_id,total_diamond,visit_count,tier&order=unique_id.asc&limit=${PAGE}&offset=${offset}`,
      token,
      { method: "GET" },
    );
    if (!res.ok) throw new Error(`tier 재계산 조회 실패: HTTP ${res.status}`);
    const rows = (await res.json()) as Array<Pick<CrmCard, "unique_id" | "total_diamond" | "visit_count" | "tier">>;
    total += rows.length;
    for (const row of rows) {
      const next = computeTier(row.total_diamond ?? 0, row.visit_count ?? 0);
      if (next === row.tier) continue;
      const uid = encodeURIComponent(row.unique_id);
      const patch = await sbFetch(`/rest/v1/viewer_crm?broadcaster_id=eq.${bid}&unique_id=eq.${uid}`, token, {
        method: "PATCH",
        body: JSON.stringify({ tier: next }),
      });
      if (patch.ok) {
        updated += 1;
        const cached = cardCache.get(row.unique_id);
        if (cached) cardCache.set(row.unique_id, { ...cached, tier: next });
      }
    }
    if (rows.length < PAGE) break;
    offset += PAGE;
  }
  return { updated, total };
}

// 없는 카드는 null, 읽기 실패는 throw. 둘을 합치면 일시 오류가 "신규 시청자"가 되어 누적값을 덮어쓴다.
async function readCard(uniqueId: string, token: string): Promise<CrmCard | null> {
  const uid = encodeURIComponent(uniqueId);
  const bid = encodeURIComponent(_broadcasterId);
  const res = await sbFetch(`/rest/v1/viewer_crm?broadcaster_id=eq.${bid}&unique_id=eq.${uid}&limit=1`, token, { method: "GET" });
  if (!res.ok) throw new Error(`카드 조회 실패: HTTP ${res.status}`);
  const rows = (await res.json()) as CrmCard[];
  return rows[0] ?? null;
}

async function fetchCard(uniqueId: string): Promise<CrmCard | null> {
  const token = await ownerToken();
  if (!token) return null;
  try {
    return await readCard(uniqueId, token);
  } catch {
    return null;
  }
}

function scheduleFlush(): void {
  if (flushTimer) return;
  // 백오프 중이면 풀릴 때까지 기다린다 — 3초마다 깨어나 바로 실패하는 루프를 만들지 않는다
  const delay = Math.max(3_000, blockedUntil - Date.now());
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushDeltas();
  }, delay);
}

async function flushDeltas(): Promise<void> {
  if (pendingDeltas.size === 0 || !_broadcasterId) return;
  if (Date.now() < blockedUntil) {
    scheduleFlush();
    return;
  }

  // 로그인 전에는 보내지 않는다. 앱 시작 시 자동 연결이 세션 복원보다 먼저 붙으므로 큐에 남겨 둔다.
  // 남의 방송으로 확정되면 재시도해도 소용없어 버린다.
  const token = await ownerToken();
  if (!token) {
    if (claimResult === false) pendingDeltas.clear();
    else scheduleFlush();
    return;
  }

  const batch = Array.from(pendingDeltas.values());
  pendingDeltas.clear();

  for (const d of batch) {
    try {
      const current = cardCache.get(d.unique_id) ?? (await readCard(d.unique_id, token));
      const totalDiamond = (current?.total_diamond ?? 0) + d.diamond_delta;
      const visitCount = (current?.visit_count ?? 0) + d.visit_delta;
      const giftCount = (current?.gift_count ?? 0) + d.gift_delta;
      const firstSeen = current?.first_seen ?? d.last_seen;

      const payload = {
        broadcaster_id: _broadcasterId,
        unique_id: d.unique_id,
        user_id: d.user_id ?? current?.user_id,
        nickname: d.nickname ?? current?.nickname,
        profile_pic_url: d.profile_pic_url ?? current?.profile_pic_url,
        total_diamond: totalDiamond,
        visit_count: visitCount,
        gift_count: giftCount,
        first_seen: firstSeen,
        last_seen: d.last_seen,
        last_gift_at: d.last_gift_at ?? current?.last_gift_at,
        tier: computeTier(totalDiamond, visitCount),
      };

      const res = await sbFetch("/rest/v1/viewer_crm", token, {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const rows = (await res.json()) as CrmCard[];
        if (rows[0]) cardCache.set(d.unique_id, rows[0]);
      } else {
        console.error("[crm-collector] upsert failed:", res.status, await res.text());
        requeue(d);
      }
    } catch (err) {
      if (!(err instanceof CrmBackoffError)) console.error("[crm-collector] flush error:", err);
      requeue(d);
    }
  }
}

// 실패한 델타를 다시 큐에 합친다. 그냥 버리면 방송 중 네트워크가 잠깐 끊기는 것만으로
// 그 배치의 다이아/방문/선물 증분이 영구히 사라지고 누적값이 계속 낮게 유지된다.
function requeue(d: VisitDelta): void {
  // 되돌리기만 하고 타이머를 안 걸면, 다음 이벤트가 올 때까지 증분이 메모리에만 남는다.
  // 방송 끝 무렵 실패하면 그대로 유실된다 — 실패분은 스스로 다시 나가야 한다.
  scheduleFlush();
  const cur = pendingDeltas.get(d.unique_id);
  if (!cur) {
    pendingDeltas.set(d.unique_id, d);
    return;
  }
  cur.diamond_delta += d.diamond_delta;
  cur.visit_delta += d.visit_delta;
  cur.gift_delta += d.gift_delta;
  cur.nickname = cur.nickname ?? d.nickname;
  cur.user_id = cur.user_id ?? d.user_id;
  cur.profile_pic_url = cur.profile_pic_url ?? d.profile_pic_url;
  if (d.last_seen > cur.last_seen) cur.last_seen = d.last_seen;
  if (d.last_gift_at && (!cur.last_gift_at || d.last_gift_at > cur.last_gift_at)) cur.last_gift_at = d.last_gift_at;
}

export async function recordVisit(
  uniqueId: string,
  opts: { userId?: string; nickname?: string; profilePicUrl?: string } = {},
): Promise<CrmCard | null> {
  if (!uniqueId || !_broadcasterId) return null;
  // 판정은 last_seen을 덮어쓰기 전에 해야 한다 — 덮어쓰면 항상 "오늘 이미 셌음"이 된다
  const known = cardCache.get(uniqueId) ?? (await fetchCard(uniqueId));
  const isFirstToday = !countedToday(uniqueId, known);
  visitDayKey.set(uniqueId, kstDayKey(Date.now()));

  const now = new Date().toISOString();
  const existing = pendingDeltas.get(uniqueId) ?? {
    unique_id: uniqueId,
    visit_delta: 0,
    diamond_delta: 0,
    gift_delta: 0,
    last_seen: now,
  };

  if (isFirstToday) existing.visit_delta += 1;
  existing.last_seen = now;
  if (opts.userId) existing.user_id = opts.userId;
  if (opts.nickname) existing.nickname = opts.nickname;
  if (opts.profilePicUrl) existing.profile_pic_url = opts.profilePicUrl;

  pendingDeltas.set(uniqueId, existing);
  scheduleFlush();

  return withPending(known ?? cardCache.get(uniqueId) ?? null, uniqueId);
}

export async function recordGift(
  uniqueId: string,
  diamondCount: number,
  opts: { userId?: string; nickname?: string; profilePicUrl?: string } = {},
): Promise<void> {
  if (!uniqueId || diamondCount <= 0 || !_broadcasterId) return;

  // 입장 이벤트 없이 선물이 먼저 오는 시청자가 있다. 그대로 두면 4일 내내 와서 선물까지 준 사람이
  // 방문 0회로 남는다(실측 ssony223: 방문 0회 11명 전원이 선물 이력 보유).
  // 선물은 방문의 명백한 증거이므로 같은 날 기준으로 한 번 세어 준다.
  const known = cardCache.get(uniqueId) ?? (await fetchCard(uniqueId));
  const isFirstToday = !countedToday(uniqueId, known);
  visitDayKey.set(uniqueId, kstDayKey(Date.now()));

  const now = new Date().toISOString();
  const existing = pendingDeltas.get(uniqueId) ?? {
    unique_id: uniqueId,
    visit_delta: 0,
    diamond_delta: 0,
    gift_delta: 0,
    last_seen: now,
  };

  if (isFirstToday) existing.visit_delta += 1;
  existing.diamond_delta += diamondCount;
  existing.gift_delta += 1;
  existing.last_gift_at = now;
  existing.last_seen = now;
  if (opts.userId) existing.user_id = opts.userId;
  if (opts.nickname) existing.nickname = opts.nickname;
  if (opts.profilePicUrl) existing.profile_pic_url = opts.profilePicUrl;

  pendingDeltas.set(uniqueId, existing);
  scheduleFlush();
}

// 아직 flush되지 않은 증분을 얹어서 돌려준다.
// 증분은 3초 뒤에 DB로 나가는데, 방문 기록 직후 카드를 읽는 곳(레드카펫 판정, 단골 카드 화면)이
// 그 전에 조회하므로 예전엔 항상 "이번 방문이 빠진" 숫자와 갱신 전 등급이 나왔다.
// 그래서 이번 방문으로 단골이 된 시청자는 레드카펫이 아예 안 떴다.
function withPending(card: CrmCard | null, uniqueId: string): CrmCard | null {
  const d = pendingDeltas.get(uniqueId);
  if (!d) return card;
  if (!card) return null; // DB 행이 아직 없는 신규 — flush 후에 생긴다
  const totalDiamond = (card.total_diamond ?? 0) + d.diamond_delta;
  const visitCount = (card.visit_count ?? 0) + d.visit_delta;
  const giftCount = (card.gift_count ?? 0) + d.gift_delta;
  return {
    ...card,
    total_diamond: totalDiamond,
    visit_count: visitCount,
    gift_count: giftCount,
    last_seen: d.last_seen > (card.last_seen ?? "") ? d.last_seen : card.last_seen,
    tier: computeTier(totalDiamond, visitCount),
  };
}

export async function getCard(uniqueId: string): Promise<CrmCard | null> {
  if (!uniqueId) return null;
  return withPending(cardCache.get(uniqueId) ?? (await fetchCard(uniqueId)), uniqueId);
}

export async function listCards(opts: {
  orderBy?: "total_diamond" | "visit_count" | "last_seen" | "follower_count";
  limit?: number;
  tier?: CrmTier;
  search?: string;
} = {}): Promise<CrmCard[]> {
  const token = await ownerToken();
  if (!token) return [];
  try {
    const order = opts.orderBy ?? "total_diamond";
    const limit = opts.limit ?? 200;
    const bid = encodeURIComponent(_broadcasterId);
    const params = new URLSearchParams({
      broadcaster_id: `eq.${_broadcasterId}`,
      order: `${order}.desc`,
      limit: String(limit),
    });
    if (opts.tier) params.set("tier", `eq.${opts.tier}`);
    if (opts.search) {
      params.set("or", `(nickname.ilike.*${opts.search}*,unique_id.ilike.*${opts.search}*)`);
    }
    const res = await sbFetch(`/rest/v1/viewer_crm?broadcaster_id=eq.${bid}&${params.toString()}`, token, { method: "GET" });
    if (!res.ok) return [];
    const rows = (await res.json()) as CrmCard[];
    // 목록도 미반영 증분을 얹는다 — 방송 중 화면이 3초 뒤처져 보이던 원인
    return rows.map((r) => withPending(r, r.unique_id) ?? r);
  } catch {
    return [];
  }
}

export async function updateProfile(
  uniqueId: string,
  profile: {
    secUid?: string;
    followerCount?: number;
    followingCount?: number;
    isVerified?: boolean;
    signature?: string;
    region?: string;
    nickname?: string;
    avatarUrl?: string;
  },
): Promise<CrmCard | null> {
  if (!uniqueId || !_broadcasterId) return null;
  const token = await ownerToken();
  if (!token) return null;
  const payload: Record<string, unknown> = {
    last_profile_fetch: new Date().toISOString(),
  };
  if (profile.secUid !== undefined)         payload.sec_uid = profile.secUid;
  if (profile.followerCount !== undefined)  payload.follower_count = profile.followerCount;
  if (profile.followingCount !== undefined) payload.following_count = profile.followingCount;
  if (profile.isVerified !== undefined)     payload.is_verified = profile.isVerified;
  if (profile.signature !== undefined)      payload.signature = profile.signature;
  if (profile.region !== undefined)         payload.region = profile.region;
  if (profile.nickname !== undefined)       payload.nickname = profile.nickname;
  if (profile.avatarUrl !== undefined)      payload.profile_pic_url = profile.avatarUrl;

  try {
    const uid = encodeURIComponent(uniqueId);
    const bid = encodeURIComponent(_broadcasterId);
    const res = await sbFetch(`/rest/v1/viewer_crm?broadcaster_id=eq.${bid}&unique_id=eq.${uid}`, token, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      console.warn("[crm-collector] updateProfile failed:", res.status, await res.text());
      return null;
    }
    const rows = (await res.json()) as CrmCard[];
    if (rows[0]) cardCache.set(uniqueId, rows[0]);
    return rows[0] ?? null;
  } catch (err) {
    console.error("[crm-collector] updateProfile error:", err);
    return null;
  }
}

export async function updateCard(
  uniqueId: string,
  patch: { notes?: string; tags?: string[] },
): Promise<CrmCard | null> {
  const token = await ownerToken();
  if (!token) return null;
  try {
    const uid = encodeURIComponent(uniqueId);
    const bid = encodeURIComponent(_broadcasterId);
    const res = await sbFetch(`/rest/v1/viewer_crm?broadcaster_id=eq.${bid}&unique_id=eq.${uid}`, token, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as CrmCard[];
    if (rows[0]) cardCache.set(uniqueId, rows[0]);
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

// 연결이 끊길 때 호출된다. 예전엔 여기서 pendingDeltas를 그냥 버려서, 끊기기 직전 3초 안에 들어온
// 방문·선물 증분이 영구히 사라졌다(일시중지에도 끊김이 오므로 방송마다 반복됐다).
// 이제는 남은 증분을 먼저 저장하고, 중복 방지 기록은 시간 기준이라 지우지 않는다.
export function resetSession(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  void flushDeltas();
  cardCache.clear();
}

// 유케 후원자 집계 전송(yukke-donor-relay)도 같은 방송인 소유 확인을 쓴다 — 남의 방송 선물은 보내지 않는다.
export function crmBroadcasterId(): string {
  return _broadcasterId;
}
export { ownerToken as crmOwnerToken, TIKKE_SB_URL as crmSupabaseUrl, TIKKE_SB_KEY as crmSupabaseAnonKey };
