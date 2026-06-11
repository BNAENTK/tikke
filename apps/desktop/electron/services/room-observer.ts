// 다중 룸 관찰 (P2) — TikTok 라이브 여부 폴링. PK 상대 사전 정찰용.
import * as TikTokLiveLib from "tiktok-live-connector";
import { getSetting, setSetting } from "./settings";

// live-monitor.ts와 동일 패턴: 패키지 버전 혼재(root v1 / app v2)로 TS가 TikTokLiveConnection export를 못 봄.
// 런타임엔 실재 → 네임스페이스 import + cast. fetchIsLive/fetchRoomInfo는 v2 클래스 메서드.
interface RoomProbeConn {
  fetchIsLive(): Promise<boolean>;
  // api-live 소스: uniqueId 기반 리치 데이터(user/liveRoom/stats). webcast room/info는 params 에러(10011) 나서 안 씀.
  webClient: { fetchRoomInfoFromApiLive(params: { uniqueId: string }): Promise<unknown> };
}
const TikTokLiveConnection = (TikTokLiveLib as unknown as {
  TikTokLiveConnection: new (uniqueId: string, options?: Record<string, unknown>) => RoomProbeConn;
}).TikTokLiveConnection;

export interface WatchedRoom {
  uniqueId: string;
  nickname?: string;
  addedAt: number;
  source?: "manual" | "pk"; // pk = linkMicBattle 자동 감지. 없으면 수동(하위호환).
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
const PK_ROOM_TTL_MS = 24 * 60 * 60 * 1000; // PK 자동 등록 룸 만료 — 무한 누적 → 폴링 폭주/봇차단 방지
const snapshots = new Map<string, RoomSnapshot>();
let pollTimer: ReturnType<typeof setInterval> | null = null;
// 에러 로그 dedupe — 같은 계정 반복 실패는 1회만 출력, 성공하면 리셋
const loggedErrors = new Set<string>();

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
  const next: WatchedRoom[] = [...list, { uniqueId: clean, nickname, addedAt: Date.now(), source: "manual" }];
  saveList(next);
  void fetchRoomSnapshot(clean); // 즉시 한 번 페치
  return next;
}

// PK 배틀(linkMicBattle)에서 감지된 상대 자동 등록. 비파괴: 이미 있으면 source 안 덮고 스냅샷만 갱신.
export function addPkOpponent(uniqueId: string, nickname?: string): void {
  const clean = uniqueId.replace(/^@/, "").trim();
  if (!clean) return;
  const list = loadList();
  if (list.find((r) => r.uniqueId === clean)) {
    void fetchRoomSnapshot(clean); // 이미 관찰 중 — 최신화만
    return;
  }
  saveList([...list, { uniqueId: clean, nickname, addedAt: Date.now(), source: "pk" }]);
  void fetchRoomSnapshot(clean);
  console.log("[room-observer] PK 상대 자동 등록:", clean);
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
  const offline: RoomSnapshot = { uniqueId, isLive: false, viewerCount: 0, fetchedAt: Date.now() };
  try {
    // sessionId 설정 시 ttTargetIdc 필수 (라이브러리 요구). 저장된 idc 사용, 기본 alisg. live-monitor와 동일.
    const sessionId = String(getSetting("tiktokSessionId") ?? "");
    const ttTargetIdc = String(getSetting("tiktokTargetIdc") ?? "") || "alisg";
    const conn = new TikTokLiveConnection(uniqueId, sessionId ? { sessionId, ttTargetIdc } : {});

    // 라이브 여부는 fetchIsLive()만으로 판정. HTML→api-live→Euler 다중 소스 폴백(=TikFinity 방식, live-monitor 검증된 경로).
    // 통계 파싱 실패가 isLive를 절대 뒤집지 못하게 분리 — 기존 "&& viewerCount>0" 오프라인 오판 버그 방지.
    const live = await conn.fetchIsLive();
    loggedErrors.delete(`fetch:${uniqueId}`); // 성공 — 다음 실패는 다시 로그
    if (!live) {
      snapshots.set(uniqueId, offline);
      return offline;
    }

    // 라이브 확정 → 시청자/제목/닉네임/아바타 보강 (실패해도 LIVE 유지).
    let viewerCount = 0;
    let title: string | undefined;
    let roomId: string | undefined;
    let nickname: string | undefined;
    let avatarUrl: string | undefined;
    try {
      const info = await conn.webClient.fetchRoomInfoFromApiLive({ uniqueId });
      const data = ((info as Record<string, unknown>)?.data ?? {}) as Record<string, unknown>;
      const user = (data.user ?? {}) as Record<string, unknown>;
      const liveRoom = (data.liveRoom ?? {}) as Record<string, unknown>;
      const liveRoomStats = (liveRoom.liveRoomStats ?? {}) as Record<string, unknown>;
      viewerCount = Number(liveRoomStats.userCount ?? 0) || 0;
      if (typeof liveRoom.title === "string") title = liveRoom.title;
      if (user.roomId != null) roomId = String(user.roomId);
      if (typeof user.nickname === "string") nickname = user.nickname;
      if (typeof user.avatarThumb === "string") avatarUrl = user.avatarThumb;
      else if (typeof user.avatarLarger === "string") avatarUrl = user.avatarLarger;
      loggedErrors.delete(`info:${uniqueId}`);
    } catch (e) {
      if (!loggedErrors.has(`info:${uniqueId}`)) {
        loggedErrors.add(`info:${uniqueId}`);
        console.warn("[room-observer] roomInfo 보강 실패 (LIVE 유지):", uniqueId, String(e).slice(0, 80));
      }
    }

    const snap: RoomSnapshot = {
      uniqueId,
      nickname,
      isLive: true,
      viewerCount,
      title,
      roomId,
      avatarUrl,
      fetchedAt: Date.now(),
    };
    snapshots.set(uniqueId, snap);
    return snap;
  } catch (err) {
    // 진짜 에러/네트워크 실패 — 기존 스냅샷 있으면 깜빡임 방지로 유지, 없으면 오프라인 표시.
    if (!loggedErrors.has(`fetch:${uniqueId}`)) {
      loggedErrors.add(`fetch:${uniqueId}`);
      console.warn("[room-observer] fetch error:", uniqueId, String(err).slice(0, 120));
    }
    if (!snapshots.has(uniqueId)) snapshots.set(uniqueId, offline);
    return snapshots.get(uniqueId) ?? null;
  }
}

// PK 자동 등록 룸 만료 정리 — 24시간 지난 것 제거 (수동 등록은 유지)
function prunePkRooms(): WatchedRoom[] {
  const list = loadList();
  const now = Date.now();
  const kept = list.filter((r) => r.source !== "pk" || now - r.addedAt < PK_ROOM_TTL_MS);
  if (kept.length !== list.length) {
    for (const r of list) {
      if (!kept.includes(r)) {
        snapshots.delete(r.uniqueId);
        loggedErrors.delete(`fetch:${r.uniqueId}`);
        loggedErrors.delete(`info:${r.uniqueId}`);
      }
    }
    saveList(kept);
    console.log(`[room-observer] PK 룸 ${list.length - kept.length}개 만료 정리 (24시간 경과)`);
  }
  return kept;
}

async function tickAll(): Promise<void> {
  const list = prunePkRooms();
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
