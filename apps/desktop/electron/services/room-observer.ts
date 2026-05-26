// 다중 룸 관찰 (P2) — TikTok 웹 라이브 폴링. PK 상대 사전 정찰용.
import { net } from "electron";
import { getSetting, setSetting } from "./settings";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

export interface WatchedRoom {
  uniqueId: string;
  nickname?: string;
  addedAt: number;
}

export interface RoomSnapshot {
  uniqueId: string;
  nickname?: string;
  isLive: boolean;
  viewerCount: number;
  title?: string;
  roomId?: string;
  avatarUrl?: string;
  fetchedAt: number;
}

const POLL_INTERVAL_MS = 5 * 60 * 1000; // 5분
const snapshots = new Map<string, RoomSnapshot>();
let pollTimer: ReturnType<typeof setInterval> | null = null;

function loadList(): WatchedRoom[] {
  try {
    const raw = String(getSetting("watchedRooms" as never) ?? "[]");
    const arr = JSON.parse(raw) as WatchedRoom[];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function saveList(list: WatchedRoom[]): void {
  setSetting("watchedRooms" as never, JSON.stringify(list) as never);
}

export function listWatched(): WatchedRoom[] {
  return loadList();
}

export function addRoom(uniqueId: string, nickname?: string): WatchedRoom[] {
  const clean = uniqueId.replace(/^@/, "").trim();
  if (!clean) return loadList();
  const list = loadList();
  if (list.find((r) => r.uniqueId === clean)) return list;
  const next: WatchedRoom[] = [...list, { uniqueId: clean, nickname, addedAt: Date.now() }];
  saveList(next);
  void fetchRoomSnapshot(clean); // 즉시 한 번 페치
  return next;
}

export function removeRoom(uniqueId: string): WatchedRoom[] {
  const list = loadList().filter((r) => r.uniqueId !== uniqueId);
  saveList(list);
  snapshots.delete(uniqueId);
  return list;
}

export function getSnapshots(): RoomSnapshot[] {
  return Array.from(snapshots.values());
}

export async function fetchRoomSnapshot(uniqueId: string): Promise<RoomSnapshot | null> {
  try {
    // TikTok 웹 라이브 페이지 메타 (서버 사이드 렌더링 페이지에 JSON 임베드)
    const url = `https://www.tiktok.com/@${encodeURIComponent(uniqueId)}/live`;
    const res = await net.fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "ko-KR,ko;q=0.9",
      },
    });
    if (!res.ok) {
      const snap: RoomSnapshot = {
        uniqueId,
        isLive: false,
        viewerCount: 0,
        fetchedAt: Date.now(),
      };
      snapshots.set(uniqueId, snap);
      return snap;
    }
    const html = await res.text();
    // SIGI_STATE 또는 __UNIVERSAL_DATA_FOR_REHYDRATION__ JSON 추출
    let json: Record<string, unknown> | null = null;
    const m1 = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
    const m2 = html.match(/<script id="SIGI_STATE"[^>]*>([\s\S]*?)<\/script>/);
    try { if (m1) json = JSON.parse(m1[1]); } catch {}
    if (!json) { try { if (m2) json = JSON.parse(m2[1]); } catch {} }

    // 시청자 수 파싱 — 다양한 위치 시도
    let viewerCount = 0;
    let isLive = false;
    let title: string | undefined;
    let roomId: string | undefined;
    let nickname: string | undefined;
    let avatarUrl: string | undefined;

    if (json) {
      const flat = JSON.stringify(json);
      const vcMatch = flat.match(/"user_count":(\d+)/);
      if (vcMatch) viewerCount = Number(vcMatch[1]);
      const liveMatch = flat.match(/"status":2|"liveStatus":1|"live_room_status":1/);
      isLive = !!liveMatch && viewerCount > 0;
      const titleMatch = flat.match(/"title":"([^"]+)"/);
      if (titleMatch) title = titleMatch[1];
      const ridMatch = flat.match(/"room_id":"(\d+)"|"roomId":"(\d+)"/);
      if (ridMatch) roomId = ridMatch[1] ?? ridMatch[2];
      const nickMatch = flat.match(/"nickname":"([^"]+)"/);
      if (nickMatch) nickname = nickMatch[1];
      const avatarMatch = flat.match(/"avatar(?:_larger|Larger)?":\{"url_list":\["([^"]+)"/);
      if (avatarMatch) avatarUrl = avatarMatch[1];
    }

    // HTML fallback
    if (viewerCount === 0) {
      const fallback = html.match(/(\d[\d,]*)\s*(viewers|시청자|명)/i);
      if (fallback) viewerCount = Number(fallback[1].replace(/,/g, ""));
    }

    const snap: RoomSnapshot = {
      uniqueId,
      nickname,
      isLive,
      viewerCount,
      title,
      roomId,
      avatarUrl,
      fetchedAt: Date.now(),
    };
    snapshots.set(uniqueId, snap);
    return snap;
  } catch (err) {
    console.warn("[room-observer] fetch error:", uniqueId, err);
    return null;
  }
}

async function tickAll(): Promise<void> {
  const list = loadList();
  for (const r of list) {
    await fetchRoomSnapshot(r.uniqueId);
    await new Promise((r) => setTimeout(r, 500)); // rate limit 간격
  }
}

export function startRoomObserver(): void {
  void tickAll();
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => void tickAll(), POLL_INTERVAL_MS);
  console.log("[room-observer] started");
}

export function stopRoomObserver(): void {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

export async function refetchAll(): Promise<void> {
  await tickAll();
}
