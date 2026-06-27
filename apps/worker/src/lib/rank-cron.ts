// 일간 TikTok 랭킹 전수 수집 — Cloudflare Worker Cron용
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore — nodejs_compat 활성화 시 사용 가능
import { createHash } from "node:crypto";
import type { Env } from "./auth";

const STUDIO_DEVICE_ID = "7554000689589044756";
const STUDIO_INSTALL_ID = "7554001404097169173";

interface RankEntry {
  broadcaster_unique_id: string;
  display_id: string;
  nickname: string;
  rank: number;
  score: number;
  snapshot_date: string;
  period_end: number;
}

function md5Hex(text: string): string {
  return createHash("md5").update(text).digest("hex");
}

async function fetchRankList(
  sessionId: string,
  roomId: string,
  anchorId: string,
  gapInterval = -1,
): Promise<RankEntry[]> {
  const body = new URLSearchParams({
    room_id: roomId,
    rank_type: "8", // TypeDailyRank
    anchor_id: anchorId,
    gap_interval: String(gapInterval), // -1 = 전일 최종 데이터
  }).toString();

  const ssStub = md5Hex(body);
  const khronos = Math.floor(Date.now() / 1000).toString();

  const urlParams = new URLSearchParams({
    aid: "8311",
    app_name: "tiktok_live_studio",
    device_id: STUDIO_DEVICE_ID,
    install_id: STUDIO_INSTALL_ID,
    channel: "studio",
    version_code: "1.27.0",
    device_platform: "windows",
    timezone_name: "Asia/Seoul",
    language: "ko-KR",
    app_language: "ko-KR",
    webcast_language: "ko-KR",
    priority_region: "kr",
    webcast_sdk_version: "1270",
    live_mode: "6",
  }).toString();

  const url = `https://webcast22-normal-c-alisg.tiktokv.com/webcast/ranklist/list/v2/?${urlParams}`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json, text/plain, */*",
      Cookie: `sessionid=${sessionId}; sessionid_ss=${sessionId}; sid_tt=${sessionId}; store-idc=alisg; store-country-code=kr; tt-target-idc=alisg`,
      "x-ss-stub": ssStub,
      "x-khronos": khronos,
      "x-tt-store-region": "kr",
      "Sec-Fetch-Site": "cross-site",
    },
    body,
  });

  if (!res.ok) {
    console.error(`[rank-cron] ranklist API ${res.status}`);
    return [];
  }

  const json = (await res.json()) as Record<string, unknown>;
  const data = json?.data as Record<string, unknown>;
  const rankView = data?.rank_view as Record<string, unknown> | undefined;
  if (!rankView) {
    console.error("[rank-cron] rank_view missing", JSON.stringify(json).slice(0, 200));
    return [];
  }

  const today = new Date().toISOString().slice(0, 10);
  const periodEnd = (rankView.next_period_time_stamp as number) ?? 0;
  const ranks = (rankView.ranks as Record<string, unknown>[]) ?? [];
  const ownerRank = rankView.owner_rank as Record<string, unknown> | undefined;

  const entries: RankEntry[] = [];

  // 전체 랭킹 목록
  for (const r of ranks) {
    const u = r.user as Record<string, unknown> | undefined;
    if (!u?.id_str) continue;
    entries.push({
      broadcaster_unique_id: String(u.id_str),
      display_id: String(u.display_id ?? ""),
      nickname: String(u.nickname ?? ""),
      rank: Number(r.rank ?? 0),
      score: Number(r.score ?? 0),
      snapshot_date: today,
      period_end: periodEnd,
    });
  }

  // owner_rank (기준 방송의 앵커 — 랭킹 밖이어도 포함)
  if (ownerRank) {
    const u = ownerRank.user as Record<string, unknown> | undefined;
    const uid = String(u?.id_str ?? "");
    if (uid && !entries.find((e) => e.broadcaster_unique_id === uid)) {
      entries.push({
        broadcaster_unique_id: uid,
        display_id: String(u?.display_id ?? ""),
        nickname: String(u?.nickname ?? ""),
        rank: Number(ownerRank.rank ?? 0),
        score: Number(ownerRank.score ?? 0),
        snapshot_date: today,
        period_end: periodEnd,
      });
    }
  }

  return entries;
}

async function upsertToSupabase(
  entries: RankEntry[],
  supabaseUrl: string,
  supabaseKey: string,
): Promise<void> {
  const BATCH = 500;
  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = entries.slice(i, i + BATCH);
    const res = await fetch(`${supabaseUrl}/rest/v1/broadcaster_rank_snapshots`, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify(batch),
    });
    if (!res.ok) {
      const text = await res.text();
      console.error(`[rank-cron] upsert batch ${i} failed ${res.status}: ${text.slice(0, 200)}`);
    } else {
      console.log(`[rank-cron] upserted batch ${i}~${i + batch.length - 1}`);
    }
  }
}

export async function updateActiveRoom(env: Env, roomId: string, anchorId: string): Promise<void> {
  await env.TIKKE_SETTINGS.put("rank:active_room", JSON.stringify({ roomId, anchorId }));
}

// rank_type=16(ClassRank) 원본 JSON 반환 (export — 테스트 엔드포인트용)
export async function fetchClassRankRaw(sessionId: string, roomId: string, anchorId: string): Promise<Record<string, unknown> | null> {
  const body = new URLSearchParams({
    room_id: roomId,
    rank_type: "16",
    anchor_id: anchorId,
    gap_interval: "0",
  }).toString();

  const ssStub = md5Hex(body);
  const khronos = Math.floor(Date.now() / 1000).toString();

  const urlParams = new URLSearchParams({
    aid: "8311", app_name: "tiktok_live_studio",
    device_id: STUDIO_DEVICE_ID, install_id: STUDIO_INSTALL_ID,
    channel: "studio", version_code: "1.27.0",
    device_platform: "windows", timezone_name: "Asia/Seoul",
    language: "ko-KR", app_language: "ko-KR", webcast_language: "ko-KR",
    priority_region: "kr", webcast_sdk_version: "1270", live_mode: "6",
  }).toString();

  const url = `https://webcast22-normal-c-alisg.tiktokv.com/webcast/ranklist/list/v2/?${urlParams}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json, text/plain, */*",
      Cookie: `sessionid=${sessionId}; sessionid_ss=${sessionId}; sid_tt=${sessionId}; store-idc=alisg; store-country-code=kr; tt-target-idc=alisg`,
      "x-ss-stub": ssStub,
      "x-khronos": khronos,
      "x-tt-store-region": "kr",
    },
    body,
  });
  if (!res.ok) { console.error(`[cutoff-cron] rank_type=16 HTTP ${res.status}`); return null; }
  const json = await res.json() as Record<string, unknown>;
  const rankView = (json?.data as Record<string, unknown>)?.rank_view as Record<string, unknown> | undefined;
  if (!rankView) { console.error("[cutoff-cron] no rank_view", JSON.stringify(json).slice(0, 200)); return null; }
  return rankView;
}

function parseCutoffFromRankView(rankView: Record<string, unknown>): { class_type: number; percentile: number; cutoff_score: number; league_tier_id: string; league_date: string; created_at: string; source: string } | null {
  const classExtra = ((rankView?.rank_extra_info as Record<string, unknown>)?.class_extra as Record<string, unknown> | undefined);
  const classType = classExtra?.class_type as number | undefined;
  if (typeof classType !== "number") return null;

  const ownerRank = rankView?.owner_rank as Record<string, unknown> | undefined;
  const gap = ownerRank?.gap as Record<string, unknown> | undefined;
  if (!gap) { console.log(`[cutoff-cron] no gap (owner already at top?) ct=${classType}`); return null; }

  const pieces = ((gap.gap_description as Record<string, unknown>)?.pieces as Array<{ string_value?: string }>) ?? [];
  const nums = pieces.map((p) => parseInt(String(p?.string_value ?? ""), 10));
  const diamondsNeeded = nums[0];
  const targetPercentile = nums[1];
  if (!Number.isFinite(diamondsNeeded) || !Number.isFinite(targetPercentile)) return null;
  if (targetPercentile < 1 || targetPercentile > 99) return null;

  const ownerScore = Number(ownerRank?.score ?? 0) || 0;
  const cutoffScore = ownerScore + diamondsNeeded;

  const tierTip = ((((gap.gap_extra as Record<string, unknown>)?.class_rank_extra as Record<string, unknown>)?.class_title as Record<string, unknown>)?.class_label as Record<string, unknown>)?.tip_text as string | undefined;

  const now = new Date().toISOString();
  const leagueDate = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  return { class_type: classType, percentile: targetPercentile, cutoff_score: cutoffScore, league_tier_id: tierTip ?? "", league_date: leagueDate, created_at: now, source: "tikke" };
}

async function upsertCutoff(rec: ReturnType<typeof parseCutoffFromRankView>, supabaseUrl: string, supabaseKey: string): Promise<void> {
  if (!rec) return;
  const res = await fetch(`${supabaseUrl}/rest/v1/league_cutoffs`, {
    method: "POST",
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify([rec]),
  });
  if (!res.ok) console.error(`[cutoff-cron] upsert failed ${res.status}: ${(await res.text()).slice(0, 200)}`);
  else console.log(`[cutoff-cron] upserted ct=${rec.class_type} p=${rec.percentile} cut=${rec.cutoff_score} tier=${rec.league_tier_id}`);
}

type RoomEntry = { room_id: string; anchor_id: string };
type RoomPool = Record<string, RoomEntry[]>; // class_type → rooms

export async function registerRoom(env: Env, classType: number, roomId: string, anchorId: string): Promise<void> {
  const key = "cutoff:rooms";
  const pool = (await env.TIKKE_SETTINGS.get(key, "json") as RoomPool | null) ?? {};
  const ct = String(classType);
  const rooms = pool[ct] ?? [];
  if (!rooms.find(r => r.room_id === roomId)) {
    rooms.unshift({ room_id: roomId, anchor_id: anchorId });
    if (rooms.length > 8) rooms.pop();
    pool[ct] = rooms;
    await env.TIKKE_SETTINGS.put(key, JSON.stringify(pool));
  }
}

export async function runCutoffCron(env: Env): Promise<void> {
  const stripBom = (s: string) => s.replace(/^﻿/, "");
  const sessionId = stripBom(env.TIKTOK_SESSION_ID ?? "");
  const supabaseUrl = stripBom(env.SUPABASE_URL || "https://ihdubmvdpggiecnmhpsu.supabase.co");
  const supabaseKey = stripBom(env.SUPABASE_ANON_KEY ?? "");

  if (!sessionId) { console.error("[cutoff-cron] TIKTOK_SESSION_ID missing"); return; }

  // room pool + active room 합산
  const pool = (await env.TIKKE_SETTINGS.get("cutoff:rooms", "json") as RoomPool | null) ?? {};
  const stored = await env.TIKKE_SETTINGS.get("rank:active_room");
  let activeRoom: { roomId?: string; anchorId?: string } | null = null;
  try { if (stored) activeRoom = JSON.parse(stored); } catch { activeRoom = null; } // KV 손상 시 cron 죽지 않게
  const activeRoomId = activeRoom?.roomId || env.TIKTOK_ROOM_ID;
  const activeAnchorId = activeRoom?.anchorId || env.TIKTOK_ANCHOR_ID;

  // 조회할 room 목록 (class_type당 최대 3개)
  const toQuery: RoomEntry[] = [];
  for (const rooms of Object.values(pool)) {
    // 클래스당 후보 다수 조회 — harvester가 보고한 라이브 방 중 아직 살아있는 것을 최대한 잡아 24/7 폴링
    for (const r of rooms.slice(0, 8)) toQuery.push(r);
  }
  if (activeRoomId && activeAnchorId && !toQuery.find(r => r.room_id === activeRoomId)) {
    toQuery.push({ room_id: activeRoomId, anchor_id: activeAnchorId });
  }
  if (toQuery.length === 0) { console.error("[cutoff-cron] no rooms in pool"); return; }

  console.log(`[cutoff-cron] querying ${toQuery.length} rooms (${Object.keys(pool).length} classes in pool)`);

  // 병렬 조회 (max 10 동시)
  const CONCURRENCY = 10;
  let ok = 0;
  for (let i = 0; i < toQuery.length; i += CONCURRENCY) {
    const batch = toQuery.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async ({ room_id, anchor_id }) => {
      const rankView = await fetchClassRankRaw(sessionId, room_id, anchor_id);
      if (!rankView) return;
      const rec = parseCutoffFromRankView(rankView);
      await upsertCutoff(rec, supabaseUrl, supabaseKey);
      if (rec) ok++;
    }));
  }
  console.log(`[cutoff-cron] done — ${ok}/${toQuery.length} upserted`);
}

export async function runRankCron(env: Env): Promise<void> {
  const stripBom = (s: string) => s.replace(/^﻿/, "");
  const sessionId = stripBom(env.TIKTOK_SESSION_ID ?? "");
  const supabaseUrl = stripBom(env.SUPABASE_URL || "https://ihdubmvdpggiecnmhpsu.supabase.co");
  const supabaseKey = stripBom(env.SUPABASE_ANON_KEY ?? "");

  if (!sessionId) {
    console.error("[rank-cron] TIKTOK_SESSION_ID secret missing");
    return;
  }

  // KV에서 최근 활성 room 읽기 (데스크탑 연결 시 저장됨)
  const stored = await env.TIKKE_SETTINGS.get("rank:active_room");
  let activeRoom: { roomId?: string; anchorId?: string } | null = null;
  try { if (stored) activeRoom = JSON.parse(stored); } catch { activeRoom = null; } // KV 손상 시 cron 죽지 않게
  const roomId = activeRoom?.roomId || env.TIKTOK_ROOM_ID;
  const anchorId = activeRoom?.anchorId || env.TIKTOK_ANCHOR_ID;

  if (!roomId || !anchorId) {
    console.error("[rank-cron] room/anchor not found in KV or env secrets");
    return;
  }

  console.log(`[rank-cron] start — roomId=${roomId} anchorId=${anchorId} (from KV: ${!!stored})`);

  // gap_interval=-1: 전일 최종 데이터
  const entries = await fetchRankList(sessionId, roomId, anchorId, -1);

  if (entries.length === 0) {
    // 전일 데이터 없으면 당일 데이터로 재시도
    console.log("[rank-cron] gap_interval=-1 empty, retry with gap_interval=0");
    const fallback = await fetchRankList(sessionId, roomId, anchorId, 0);
    if (fallback.length === 0) {
      console.error("[rank-cron] no entries collected");
      return;
    }
    await upsertToSupabase(fallback, supabaseUrl, supabaseKey);
    console.log(`[rank-cron] done (fallback) — ${fallback.length} entries`);
    return;
  }

  await upsertToSupabase(entries, supabaseUrl, supabaseKey);
  console.log(`[rank-cron] done — ${entries.length} entries`);
}
