// 리그 조각컷 능동 수집기 — 리그별 라이브 앵커를 스스로 찾아 컷오프를 주기 수집.
// 기존엔 "사용자가 연결한 방 1개"만 수집해 앱 닫으면 정지(stale)했음. 이 모듈은 user_league_data 시드로
// 18리그 전부를 커버. 호스트 무관(데스크탑/상시 서버 공용). 상세 설계: context-notes-league-harvester.md
import { net } from "electron";
import { getSetting } from "./settings";
import { fetchRoomSnapshot } from "./room-observer";
import { collectLeagueCutoff } from "./league-cutoff-collector";

const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

const DISCOVERY_TTL_MS = 25 * 60 * 1000; // 리그별 라이브 앵커 재확인 주기
const POLL_INTERVAL_MS = 4 * 60 * 1000;  // known-live 방 컷오프 폴링 주기
const CALL_SPACING_MS = 700;             // TikTok 호출 간격 (room-observer 위생 — 봇/429 방지)
const SEEDS_PER_LEAGUE = 6;              // 리그당 시도할 시드 상한 (전수 탐색 금지)

interface Seed { unique_id: string; user_id: string; class_type: number; score: number }
interface LiveRoom { roomId: string; anchorId: string; uniqueId: string }

const live = new Map<number, { room: LiveRoom; checkedAt: number }>();
let sessionId = "";
let running = false;
let discoveryTimer: ReturnType<typeof setInterval> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// user_league_data에서 리그별 상위 시드(점수순)를 가져옴. 작은 테이블이라 한 번에 읽고 클라이언트 그룹.
async function fetchSeeds(): Promise<Map<number, Seed[]>> {
  const byClass = new Map<number, Seed[]>();
  try {
    const res = await net.fetch(
      `${SB_URL}/rest/v1/user_league_data?select=unique_id,user_id,class_type,score&class_type=not.is.null&order=score.desc&limit=2000`,
      { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } },
    );
    if (!res.ok) return byClass;
    const rows = (await res.json()) as Seed[];
    for (const r of rows) {
      if (typeof r.class_type !== "number" || !r.unique_id || !r.user_id) continue;
      const arr = byClass.get(r.class_type) ?? [];
      if (arr.length < SEEDS_PER_LEAGUE) { arr.push(r); byClass.set(r.class_type, arr); }
    }
  } catch (e) {
    console.warn("[harvester] seed fetch 실패:", String(e).slice(0, 120));
  }
  return byClass;
}

// 한 리그의 시드를 순회하며 첫 라이브 앵커를 찾아 등록(찾으면 중단).
async function discoverLeague(ct: number, seeds: Seed[]): Promise<void> {
  for (const s of seeds) {
    if (!running) return;
    const snap = await fetchRoomSnapshot(s.unique_id);
    await sleep(CALL_SPACING_MS);
    if (snap?.isLive && snap.roomId) {
      live.set(ct, { room: { roomId: snap.roomId, anchorId: s.user_id, uniqueId: s.unique_id }, checkedAt: Date.now() });
      console.log(`[harvester] ct=${ct} live anchor=@${s.unique_id} room=${snap.roomId}`);
      return;
    }
  }
}

// 발견 루프 — known-live 방 없거나 TTL 만료된 리그만 재탐색.
async function runDiscovery(): Promise<void> {
  if (!running) return;
  const seeds = await fetchSeeds();
  const now = Date.now();
  for (const [ct, list] of seeds) {
    if (!running) return;
    const cur = live.get(ct);
    if (cur && now - cur.checkedAt < DISCOVERY_TTL_MS) continue;
    await discoverLeague(ct, list);
  }
}

// 폴링 루프 — known-live 방마다 컷오프 수집. 실패(방 죽음) → 제거해 다음 발견에서 재탐색.
async function runPoll(): Promise<void> {
  if (!running || !sessionId) return;
  for (const [ct, entry] of [...live.entries()]) {
    if (!running) return;
    const ok = await collectLeagueCutoff(sessionId, entry.room.roomId, entry.room.anchorId, entry.room.uniqueId);
    if (!ok) { live.delete(ct); console.log(`[harvester] ct=${ct} 방 종료 추정 → 재발견 대상`); }
    await sleep(CALL_SPACING_MS);
  }
}

export function startCutoffHarvester(): void {
  if (running) return;
  sessionId = String(getSetting("tiktokSessionId") ?? "");
  if (!sessionId) { console.log("[harvester] sessionId 없음 — 미기동"); return; }
  running = true;
  void (async () => { await runDiscovery(); await runPoll(); })();
  discoveryTimer = setInterval(() => void runDiscovery(), DISCOVERY_TTL_MS);
  pollTimer = setInterval(() => void runPoll(), POLL_INTERVAL_MS);
  console.log("[harvester] started");
}

export function stopCutoffHarvester(): void {
  running = false;
  if (discoveryTimer) { clearInterval(discoveryTimer); discoveryTimer = null; }
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  live.clear();
}
