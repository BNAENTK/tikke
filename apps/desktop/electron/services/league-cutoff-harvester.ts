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
const SEEDS_PER_LEAGUE = 12;             // 리그당 시도할 시드 후보 상한 (점수 분포 전체서 분산 샘플)
const LIVE_ANCHORS_PER_LEAGUE = 4;       // 리그당 유지할 라이브 앵커 수 — 다른 순위 앵커 = 다른 퍼센타일 커버

interface Seed { unique_id: string; user_id: string; class_type: number; score: number }
interface LiveRoom { roomId: string; anchorId: string; uniqueId: string }

// 앵커 1명 = 퍼센타일 1개(owner_rank.gap의 targetPercentile). 리그당 여러 앵커를 다른 순위 위치에서
// 잡아야 1/10/20/60(/70/80) 퍼센타일을 두루 커버 → live[ct]는 앵커 배열.
const live = new Map<number, Array<{ room: LiveRoom; checkedAt: number }>>();
let sessionId = "";
let running = false;
let discoveryTimer: ReturnType<typeof setInterval> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// 정렬된 리스트에서 균등 위치로 n개 뽑음(상위~하위 분산). 중복 위치는 user_id로 제거.
// 점수 top만 뽑으면 앵커가 전부 최상위 → 1% 퍼센타일만 수집됨. 분산해야 하위 퍼센타일도 커버.
function stratifiedSample(sorted: Seed[], n: number): Seed[] {
  if (sorted.length <= n) return sorted;
  const picked = new Map<string, Seed>();
  for (let i = 0; i < n; i++) {
    const idx = Math.round((i / (n - 1)) * (sorted.length - 1));
    const s = sorted[idx];
    if (s && !picked.has(s.user_id)) picked.set(s.user_id, s);
  }
  return [...picked.values()];
}

// 한국 방송인 집합 — broadcaster_rank_snapshots에서 region='kr'로 확인된 사람만.
// 리그 순위표·컷은 지역별로 갈리는데 user_league_data 시드에는 과거 수확분으로 해외 앵커가 섞여 있다.
// 해외 앵커를 찌르면 그 지역 컷이 한국 컷으로 league_cutoffs에 들어간다(워커에서 실제 발생,
// A1 1%에 실제 1위 점수보다 높은 842,769가 저장됐다). 그래서 시드를 kr 확인분으로 거른다.
async function fetchKrDisplayIds(): Promise<Set<string>> {
  const out = new Set<string>();
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    for (let offset = 0; offset < 8000; offset += 1000) {
      const res = await net.fetch(
        `${SB_URL}/rest/v1/broadcaster_rank_snapshots?snapshot_date=gte.${today}&region=eq.kr&display_id=neq.&select=display_id&limit=1000&offset=${offset}`,
        { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } },
      );
      if (!res.ok) break;
      const rows = (await res.json()) as Array<{ display_id: string }>;
      if (!Array.isArray(rows) || rows.length === 0) break;
      for (const r of rows) if (r.display_id) out.add(r.display_id);
      if (rows.length < 1000) break;
    }
  } catch (e) {
    console.warn("[harvester] 한국 앵커 조회 실패:", String(e).slice(0, 120));
  }
  return out;
}

// user_league_data에서 리그별 시드를 가져옴. class별 점수 분포 전체에서 분산 샘플(top 편중 방지).
async function fetchSeeds(): Promise<Map<number, Seed[]>> {
  const byClass = new Map<number, Seed[]>();
  try {
    const krIds = await fetchKrDisplayIds();
    // kr 목록을 못 받았으면(네트워크 실패 등) 수집을 건너뛴다 — 거르지 않고 진행하면
    // 해외 컷이 그대로 들어간다. 값을 못 채우는 쪽이 틀린 값을 채우는 쪽보다 낫다.
    if (krIds.size === 0) {
      console.warn("[harvester] 한국 앵커 집합이 비어 시드 수집을 건너뜀");
      return byClass;
    }
    const res = await net.fetch(
      `${SB_URL}/rest/v1/user_league_data?select=unique_id,user_id,class_type,score&class_type=not.is.null&order=score.desc&limit=4000`,
      { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } },
    );
    if (!res.ok) return byClass;
    const rows = (await res.json()) as Seed[];
    // class별 전체 수집(점수 desc 정렬 유지)
    const full = new Map<number, Seed[]>();
    for (const r of rows) {
      if (typeof r.class_type !== "number" || !r.unique_id || !r.user_id) continue;
      if (!krIds.has(r.unique_id)) continue; // 한국 확인 안 된 앵커는 시드로 쓰지 않는다
      const arr = full.get(r.class_type) ?? [];
      arr.push(r); full.set(r.class_type, arr);
    }
    // class별 분산 샘플링 → 다양한 순위(=퍼센타일) 후보
    for (const [ct, list] of full) byClass.set(ct, stratifiedSample(list, SEEDS_PER_LEAGUE));
  } catch (e) {
    console.warn("[harvester] seed fetch 실패:", String(e).slice(0, 120));
  }
  return byClass;
}

// 한 리그의 시드를 순회하며 라이브 앵커를 최대 LIVE_ANCHORS_PER_LEAGUE개 찾아 등록(다른 순위 = 다른 퍼센타일).
async function discoverLeague(ct: number, seeds: Seed[]): Promise<void> {
  const found: Array<{ room: LiveRoom; checkedAt: number }> = [];
  for (const s of seeds) {
    if (!running) break;
    if (found.length >= LIVE_ANCHORS_PER_LEAGUE) break;
    const snap = await fetchRoomSnapshot(s.unique_id);
    await sleep(CALL_SPACING_MS);
    if (snap?.isLive && snap.roomId) {
      found.push({ room: { roomId: snap.roomId, anchorId: s.user_id, uniqueId: s.unique_id }, checkedAt: Date.now() });
      console.log(`[harvester] ct=${ct} live anchor=@${s.unique_id} room=${snap.roomId} (${found.length}/${LIVE_ANCHORS_PER_LEAGUE})`);
    }
  }
  if (found.length) live.set(ct, found); else live.delete(ct);
}

// 발견 루프 — 라이브 앵커가 목표 수 미만이거나 TTL 만료된 리그만 재탐색.
async function runDiscovery(): Promise<void> {
  if (!running) return;
  const seeds = await fetchSeeds();
  const now = Date.now();
  for (const [ct, list] of seeds) {
    if (!running) return;
    const cur = live.get(ct);
    const freshest = cur && cur.length ? Math.max(...cur.map((a) => a.checkedAt)) : 0;
    if (cur && cur.length >= LIVE_ANCHORS_PER_LEAGUE && now - freshest < DISCOVERY_TTL_MS) continue;
    await discoverLeague(ct, list);
  }
}

// 폴링 루프 — 리그별 known-live 앵커 전부 컷오프 수집. 죽은 앵커만 제거(생존 앵커 유지).
async function runPoll(): Promise<void> {
  if (!running || !sessionId) return;
  for (const [ct, anchors] of [...live.entries()]) {
    const survivors: Array<{ room: LiveRoom; checkedAt: number }> = [];
    for (const entry of anchors) {
      if (!running) return;
      const ok = await collectLeagueCutoff(sessionId, entry.room.roomId, entry.room.anchorId, entry.room.uniqueId);
      if (ok) survivors.push(entry);
      await sleep(CALL_SPACING_MS);
    }
    if (survivors.length) live.set(ct, survivors);
    else { live.delete(ct); console.log(`[harvester] ct=${ct} 모든 앵커 종료 추정 → 재발견 대상`); }
  }
}

// ── 매치 상대 수집 ────────────────────────────────────────────────────────
// 매치 참가자는 "지금 확실히 라이브"인 앵커라 발견 단계가 통째로 필요 없다.
// 수집이 성공하면 collectLeagueCutoff가 user_league_data에 앵커 상태도 남겨
// 다음 회차 시드 풀이 스스로 늘어난다.
const matchSeen = new Map<string, number>();     // uniqueId → 마지막 수집 시각
const MATCH_RECOLLECT_MS = 4 * 60 * 1000;        // 같은 상대 재수집 최소 간격
let matchBusy = false;

export async function collectFromMatchHosts(
  hosts: Array<{ anchorId: string; uniqueId: string }>,
): Promise<void> {
  const sid = sessionId || String(getSetting("tiktokSessionId") ?? "");
  if (!sid || matchBusy) return;
  // 매치 상대엔 외국인이 섞인다(한국 방송인이 해외 방송인과 PK). 외국 상대 room 을 찌르면
  // 그 지역 순위표(스케일 10배+)가 league_cutoffs / broadcaster_rank_snapshots 에 kr 로 저장돼
  // 오염된다(실측 원인). 시드 경로와 동일하게 한국 확인 앵커(krIds)만 수집한다.
  // 신규 한국 방송인은 자기 방송이 순위표에 잡혀 krIds 에 오르면 이후 매치부터 수집된다.
  const krIds = await fetchKrDisplayIds();
  if (krIds.size === 0) return; // kr 집합을 못 받으면 수집 스킵 — 틀린 값을 채우는 것보다 빈 편이 낫다
  const now = Date.now();
  const targets = hosts.filter((h) =>
    h.anchorId && h.uniqueId && krIds.has(h.uniqueId) &&
    now - (matchSeen.get(h.uniqueId) ?? 0) > MATCH_RECOLLECT_MS);
  if (!targets.length) return;

  matchBusy = true;
  try {
    for (const h of targets) {
      matchSeen.set(h.uniqueId, Date.now());
      // 매치 참가자는 라이브가 보장되지만 roomId는 따로 얻어야 한다
      const snap = await fetchRoomSnapshot(h.uniqueId);
      await sleep(CALL_SPACING_MS);
      if (!snap?.isLive || !snap.roomId) continue;
      const ok = await collectLeagueCutoff(sid, snap.roomId, h.anchorId, h.uniqueId);
      console.log(`[harvester] 매치 상대 수집 @${h.uniqueId} → ${ok ? "성공" : "실패"}`);
      await sleep(CALL_SPACING_MS);
    }
  } catch (e) {
    console.warn("[harvester] 매치 상대 수집 실패:", String(e).slice(0, 120));
  } finally {
    matchBusy = false;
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
