// 리그 조각컷 능동 수집기 — 리그별 라이브 앵커를 스스로 찾아 컷오프를 주기 수집.
// 기존엔 "사용자가 연결한 방 1개"만 수집해 앱 닫으면 정지(stale)했음. 이 모듈은 user_league_data 시드로
// 18리그 전부를 커버. 호스트 무관(데스크탑/상시 서버 공용). 상세 설계: context-notes-league-harvester.md
import { net, session } from "electron";
import { getSetting, setSetting } from "./settings";
import { fetchRoomSnapshot } from "./room-observer";
import { canonPctsOf } from "@tikke/shared";
import { collectLeagueCutoff } from "./league-cutoff-collector";

const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

const DISCOVERY_TTL_MS = 25 * 60 * 1000; // 리그별 라이브 앵커 재확인 주기
const POLL_INTERVAL_MS = 4 * 60 * 1000;  // known-live 방 컷오프 폴링 주기
const CALL_SPACING_MS = 700;             // TikTok 호출 간격 (room-observer 위생 — 봇/429 방지)
// 리그당 시도할 시드 후보 상한 (점수 분포 전체서 분산 샘플).
// 12 → 30 (2026-08-07): 라이브 적중률이 10~40%라 12명으로는 목표 4앵커를 자주 못 채운다.
// 재발견은 TTL(25분) 만료 리그만 도므로 매 회차 18리그를 다 훑지는 않는다.
const SEEDS_PER_LEAGUE = 30;
const LIVE_ANCHORS_PER_LEAGUE = 4;       // 리그당 유지할 라이브 앵커 수 — 다른 순위 앵커 = 다른 퍼센타일 커버

interface Seed { unique_id: string; user_id: string; class_type: number; score: number; rank: number | null }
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

// ── 낡은 칸 겨냥 ─────────────────────────────────────────────────────────
// 균등 샘플만 쓰면 상위권 앵커가 먼저 잡히고(목록이 점수 내림차순이라 발견 루프가 위에서 끊긴다),
// 70/80% 같은 하위 칸은 종일 안 채워진다. 2026-09-07 외부(틱두) 대조에서 이게 드러났다 —
// 벌어진 16칸이 전부 오래된 값이었고 그중 다수가 70/80% 칸이었다.
//
// 겨냥 방법은 **순위 위치**다. 컷 값으로 겨냥하려면 지금 컷을 알아야 하는데, 낡은 칸은 그 값이
// 없거나 낡았다(낡은 임계로 겨냥하면 계속 빗나간다 — 워커 쪽에 같은 실측 기록이 있다).
// 반면 "상위 p% 선은 명단의 p% 지점"은 값이 필요 없다. 그 지점 앵커를 찌르면 TikTok 이
// 그 사람에게 그 선을 안내한다.
const CELL_STALE_MS = 3 * 3600 * 1000; // 워커 CUTOFF_STALE_MS 와 같은 창

/**
 * 오늘 신선하게 채워진 칸 + 칸별 겨냥 순위.
 *
 * **겨냥 순위(anchor_rank)가 핵심이다.** 상위 p% 선이 몇 위인지는 계산으로 못 낸다 —
 * broadcaster_rank_snapshots 는 리그 전체 명단이 아니라 상위 보드 + 산발 관측이라
 * 행 수를 인원으로 쓰면 특히 70/80% 겨냥이 통째로 빗나간다(실측: 행 200~420개인데 관측 순위는 1,001위까지).
 * 대신 그 칸을 실제로 물어온 앵커가 몇 위였는지는 league_cutoffs.anchor_rank 에 남아 있다.
 * 그 근처를 다시 찌르면 같은 안내가 나온다.
 *
 * 조회가 실패하면 null 을 돌려준다 — 빈 값으로 처리하면 "전 리그가 낡음"이 되어 호출이 폭증한다.
 */
async function fetchCellState(): Promise<{ fresh: Map<number, Set<number>>; aimRank: Map<string, number> } | null> {
  const fresh = new Map<number, Set<number>>();
  const aimRank = new Map<string, number>();
  const kst = (d: number): string => new Date(Date.now() + 9 * 3600 * 1000 + d * 86400000).toISOString().slice(0, 10);
  const since = new Date(Date.now() - CELL_STALE_MS).toISOString();
  try {
    // 겨냥 순위는 어제 것도 쓸 수 있다 — 리그 구조는 하루 만에 크게 안 변한다.
    const res = await net.fetch(
      `${SB_URL}/rest/v1/league_cutoffs?league_date=in.(${kst(-1)},${kst(0)})&source=in.(tikke,user)` +
      `&select=class_type,percentile,anchor_rank,created_at,league_date&order=created_at.desc&limit=2000`,
      { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ class_type: number; percentile: number; anchor_rank: number | null; created_at: string; league_date: string }>;
    for (const r of rows) {
      const key = `${r.class_type}|${r.percentile}`;
      // 내림차순이라 먼저 만나는 쪽이 최신이다. 순위 0(순위표 밖)은 겨냥에 못 쓴다.
      if (!aimRank.has(key) && r.anchor_rank != null && Number(r.anchor_rank) > 0) aimRank.set(key, Number(r.anchor_rank));
      if (r.league_date === kst(0) && r.created_at >= since) {
        let set = fresh.get(r.class_type);
        if (!set) { set = new Set(); fresh.set(r.class_type, set); }
        set.add(Number(r.percentile));
      }
    }
    return { fresh, aimRank };
  } catch (e) {
    console.warn("[harvester] 칸 상태 조회 실패:", String(e).slice(0, 100));
    return null;
  }
}

/**
 * 낡은 칸들을 **번갈아** 찌르도록 시드 순서를 짠다.
 *
 * 한 칸의 후보를 연달아 놓으면 안 된다 — 발견 루프는 라이브 앵커 목표치를 채우면 멈추므로,
 * 앞 칸에서 다 채워지면 뒤 칸(대개 70/80%)은 시도조차 못 한다. 그래서 칸별 후보 줄을 만들고
 * 라운드로빈으로 뽑는다.
 *
 * 각 칸의 후보는 그 칸의 겨냥 순위 근처(순위 차 오름차순)다. 겨냥 순위를 모르는 칸은
 * 점수 내림차순 위치로 근사한다 — 정확하진 않지만 아무 데나 찌르는 것보다 낫다.
 */
function orderSeedsForStaleCells(
  sorted: Seed[], stalePcts: number[], aimRankOf: (pct: number) => number | undefined, n: number,
): Seed[] {
  if (sorted.length <= 1) return sorted;
  const queues: Seed[][] = [];
  for (const pct of [...stalePcts].sort((a, b) => a - b)) {
    const aim = aimRankOf(pct);
    let ranked: Seed[];
    // 대체 시드(fetchCollectedSeeds)는 순위가 없다 — 그때는 명단 위치로 겨냥한다
    if (aim != null && sorted.some((s) => s.rank != null && s.rank > 0)) {
      ranked = sorted
        .filter((s) => s.rank != null && s.rank > 0)
        // 겨냥 순위 **아래쪽**(순위 숫자가 큰 쪽)을 살짝 우대한다. 그 선에 못 미친 사람이
        // "여기까지 얼마 남음" 안내를 받기 때문이다. 위쪽은 이미 통과해 다음 목표를 본다.
        .sort((a, b) => (Math.abs((a.rank ?? 0) - aim) + ((a.rank ?? 0) < aim ? 3 : 0))
                      - (Math.abs((b.rank ?? 0) - aim) + ((b.rank ?? 0) < aim ? 3 : 0)));
    } else {
      const at = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length * pct) / 100)));
      ranked = sorted.slice(at).concat(sorted.slice(0, at));
    }
    queues.push(ranked.slice(0, 8));
  }
  const picked = new Map<string, Seed>();
  for (let round = 0; round < 8 && picked.size < n; round++) {
    for (const q of queues) {
      const s = q[round];
      if (s && !picked.has(s.user_id)) picked.set(s.user_id, s);
      if (picked.size >= n) break;
    }
  }
  for (const s of stratifiedSample(sorted, n)) {
    if (picked.size >= n) break;
    if (!picked.has(s.user_id)) picked.set(s.user_id, s);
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
  // 스냅샷이 끊긴 날에도 매치 상대 수집이 통째로 멈추지 않게, 최근 직접 수집한 앵커도 한국으로 인정한다
  // (같은 근거 — fetchCollectedSeeds 주석 참고)
  for (const list of (await fetchCollectedSeeds()).values()) for (const s of list) out.add(s.unique_id);
  return out;
}

// 하루치 순위표 스냅샷을 리그별로 읽는다. 페이지네이션 필수 — 하루 4,000행이 넘어
// limit 1000 한 번이면 뒤쪽(하위) 리그가 통째로 잘린다.
async function fetchSnapshotSeeds(day: string): Promise<Map<number, Seed[]>> {
  const full = new Map<number, Seed[]>();
  for (let offset = 0; offset < 20000; offset += 1000) {
    const res = await net.fetch(
      `${SB_URL}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${day}&region=eq.kr&class_type=not.is.null` +
      `&display_id=neq.&select=display_id,broadcaster_unique_id,class_type,score,rank&order=score.desc&limit=1000&offset=${offset}`,
      { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } },
    );
    if (!res.ok) break;
    const rows = (await res.json()) as Array<{ display_id: string; broadcaster_unique_id: string; class_type: number; score: number; rank: number | null }>;
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const r of rows) {
      if (typeof r.class_type !== "number" || !r.display_id || !r.broadcaster_unique_id) continue;
      const arr = full.get(r.class_type) ?? [];
      arr.push({ unique_id: r.display_id, user_id: String(r.broadcaster_unique_id), class_type: r.class_type, score: Number(r.score) || 0, rank: r.rank == null ? null : Number(r.rank) });
      full.set(r.class_type, arr);
    }
    if (rows.length < 1000) break;
  }
  return full;
}

// 스냅샷이 비었을 때의 대체 시드 — 최근 14일 안에 실제로 리그 상태를 수집한 앵커.
//
// 스냅샷(region='kr')은 워커 크론만 쓴다. 그런데 TikTok 이 워커 요청을 20003 으로 거부하면
// 스냅샷이 끊기고, 7일 보존 정리로 표가 통째로 비어 하베스터가 찌를 앵커를 하나도 못 고른다
// (2026-09-29 이후 실측: 하루 갱신 앵커 2,000명 → 150명, 스냅샷 0행). 워커가 막혀도
// 앱 수집이 스스로 이어지도록 우리가 직접 모은 앵커로 시드를 대신한다.
//
// owned_fragments 가 채워진 행만 쓴다 — 그 값은 한국 시드·사용자 본인 방을 실제로 수집했을 때만
// 써지므로 해외 앵커가 섞이지 않는다(해외 순위표 오염 사고가 시드 경로로 들어왔었다).
// 리그는 마지막 수집 시점 값이라 승급·강등이 반영 안 됐을 수 있지만, 수집 결과의 리그는
// TikTok 응답에서 읽으므로 데이터가 틀리지는 않고 겨냥만 조금 빗나간다.
const COLLECTED_SEED_DAYS = 14;
const COLLECTED_SEED_CACHE_MS = 10 * 60 * 1000; // 매치마다 부르는 경로가 있어 최대 8회 조회를 반복하지 않게
let collectedSeedCache: { at: number; data: Map<number, Seed[]> } | null = null;
async function fetchCollectedSeeds(): Promise<Map<number, Seed[]>> {
  if (collectedSeedCache && Date.now() - collectedSeedCache.at < COLLECTED_SEED_CACHE_MS) return collectedSeedCache.data;
  const out = new Map<number, Seed[]>();
  const since = new Date(Date.now() - COLLECTED_SEED_DAYS * 86400000).toISOString();
  const seen = new Set<string>();
  try {
    for (let offset = 0; offset < 8000; offset += 1000) {
      const res = await net.fetch(
        `${SB_URL}/rest/v1/user_league_data?owned_fragments=not.is.null&class_type=not.is.null&user_id=not.is.null` +
        `&updated_at=gte.${since}&select=unique_id,user_id,class_type,score&order=updated_at.desc&limit=1000&offset=${offset}`,
        { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } },
      );
      if (!res.ok) break;
      const rows = (await res.json()) as Array<{ unique_id: string; user_id: string | number; class_type: number; score: number | null }>;
      if (!Array.isArray(rows) || rows.length === 0) break;
      for (const r of rows) {
        if (typeof r.class_type !== "number" || !r.unique_id || seen.has(r.unique_id)) continue;
        seen.add(r.unique_id);
        const arr = out.get(r.class_type) ?? [];
        arr.push({ unique_id: r.unique_id, user_id: String(r.user_id), class_type: r.class_type, score: Number(r.score) || 0, rank: null });
        out.set(r.class_type, arr);
      }
      if (rows.length < 1000) break;
    }
  } catch (e) {
    console.warn("[harvester] 대체 시드 조회 실패:", String(e).slice(0, 120));
  }
  // 스냅샷 명단과 같은 순서(점수 내림차순) — 분산 샘플·순위 겨냥이 이 순서를 전제로 한다
  for (const list of out.values()) list.sort((a, b) => b.score - a.score);
  if (out.size) collectedSeedCache = { at: Date.now(), data: out }; // 실패(빈 결과)는 캐시하지 않는다
  return out;
}

// 리그별 시드. class별 점수 분포 전체에서 분산 샘플(top 편중 방지).
//
// 출처를 user_league_data 에서 broadcaster_rank_snapshots 로 바꿨다(2026-08-07).
// user_league_data 는 과거 수확분이라 **승급하면 옛 리그로 남는다** — D5 후보를 달라 하면
// 어제 D5(=오늘 D4)를 준다. 실측: 어제 D5 상위 14명이 오늘 전원 D4 였고, 그들을 찌르는 동안
// D5 는 종일 0행이었다. 스냅샷은 class_type 을 TikTok 응답에서 읽어 저장하므로 항상 현재 리그다.
// region='kr' 이 쿼리에 걸려 있어 별도 한국 필터도 필요 없다(fetchKrDisplayIds 는 매치 경로 전용).
async function fetchSeeds(): Promise<Map<number, Seed[]>> {
  const byClass = new Map<number, Seed[]>();
  try {
    const kst = (offsetDays: number): string =>
      new Date(Date.now() + 9 * 3600 * 1000 + offsetDays * 86400000).toISOString().slice(0, 10);
    const today = await fetchSnapshotSeeds(kst(0));
    // 오늘 0행인 리그는 어제 명단으로 채운다 — 자정 승급으로 명단이 갈리면 오늘 데이터가
    // 없어서 후보를 못 고르고, 후보가 없어서 데이터가 안 쌓이는 교착에 빠진다(D5 실측).
    // 어제 명단에도 그 리그에 남아 있는 사람이 있고, 없더라도 시도 자체는 해야 풀린다.
    const yesterday = await fetchSnapshotSeeds(kst(-1));
    // 스냅샷이 없는 리그는 우리가 직접 수집한 앵커로 채운다(fetchCollectedSeeds 주석 참고)
    const collected = await fetchCollectedSeeds();
    const classes = new Set([...today.keys(), ...yesterday.keys(), ...collected.keys()]);
    let fallbackClasses = 0;
    for (const ct of classes) {
      let list = today.get(ct)?.length ? today.get(ct)! : (yesterday.get(ct) ?? []);
      if (!list.length) { list = collected.get(ct) ?? []; if (list.length) fallbackClasses++; }
      // 여기서 자르지 않는다 — 낡은 칸 겨냥이 순위 위치(명단의 p% 지점)를 쓰기 때문에
      // 전체 명단이 있어야 그 지점을 찍을 수 있다. 자르는 건 discoverLeague 가 한다.
      if (list.length) byClass.set(ct, list);
    }
    if (fallbackClasses) console.log(`[harvester] 스냅샷 없는 ${fallbackClasses}개 리그는 수집 앵커로 시드 대체`);
    if (byClass.size === 0) console.warn("[harvester] 시드가 비어 이번 회차 발견을 건너뜀");
  } catch (e) {
    console.warn("[harvester] seed fetch 실패:", String(e).slice(0, 120));
  }
  return byClass;
}

// 한 리그의 시드를 순회하며 라이브 앵커를 최대 LIVE_ANCHORS_PER_LEAGUE개 찾아 등록(다른 순위 = 다른 퍼센타일).
async function discoverLeague(
  ct: number, seeds: Seed[], stalePcts: number[], aimRank: Map<string, number>, budget: { left: number },
): Promise<void> {
  const found: Array<{ room: LiveRoom; checkedAt: number }> = [];
  const ordered = stalePcts.length
    ? orderSeedsForStaleCells(seeds, stalePcts, (p) => aimRank.get(`${ct}|${p}`), SEEDS_PER_LEAGUE)
    : stratifiedSample(seeds, SEEDS_PER_LEAGUE);
  if (stalePcts.length) console.log(`[harvester] ct=${ct} 낡은 칸 겨냥 ${stalePcts.join(",")}%`);
  for (const s of ordered) {
    if (!running || budget.left <= 0) break;
    if (found.length >= LIVE_ANCHORS_PER_LEAGUE) break;
    budget.left--;
    const snap = await fetchRoomSnapshot(s.unique_id);
    await sleep(CALL_SPACING_MS);
    if (snap?.isLive && snap.roomId) {
      found.push({ room: { roomId: snap.roomId, anchorId: s.user_id, uniqueId: s.unique_id }, checkedAt: Date.now() });
      console.log(`[harvester] ct=${ct} live anchor=@${s.unique_id} room=${snap.roomId} (${found.length}/${LIVE_ANCHORS_PER_LEAGUE})`);
    }
  }
  // 새로 찾은 앵커를 기존 목록에 **합친다**. 통째로 교체하면 이번 회차에 덜 찾았을 때
  // 어제까지 잘 물어오던 앵커를 잃어 커버리지가 오히려 준다.
  const prev = live.get(ct) ?? [];
  if (!found.length) { if (!prev.length) live.delete(ct); return; }
  const merged = [...found];
  for (const e of prev) {
    if (merged.length >= LIVE_ANCHORS_PER_LEAGUE * 2) break;
    if (!merged.some((m) => m.room.anchorId === e.room.anchorId)) merged.push(e);
  }
  live.set(ct, merged);
}

// 발견 루프 — 라이브 앵커가 목표 수 미만이거나 TTL 만료, 또는 낡은 칸이 남은 리그만 재탐색.
let discoveryBusy = false;
// 한 회차 전체 조회 상한. 리그 18개 × 시드 30 = 540 까지 갈 수 있어 상한이 없으면
// 조회 실패로 "전 리그 낡음"이 됐을 때 한 번에 수백 번을 찌른다(봇 탐지·차단 위험).
const DISCOVERY_CALL_BUDGET = 120;

async function runDiscovery(): Promise<void> {
  if (!running || discoveryBusy) return;   // 한 회차가 25분을 넘겨도 중첩 실행되지 않게
  discoveryBusy = true;
  try {
    const seeds = await fetchSeeds();
    const state = await fetchCellState();   // null = 조회 실패 → 겨냥 없이 기존 TTL 규칙만 쓴다
    const now = Date.now();
    const budget = { left: DISCOVERY_CALL_BUDGET };
    for (const [ct, list] of seeds) {
      if (!running || budget.left <= 0) break;
      const stalePcts = state ? canonPctsOf(ct).filter((p) => !state.fresh.get(ct)?.has(p)) : [];
      const cur = live.get(ct);
      const freshest = cur && cur.length ? Math.max(...cur.map((a) => a.checkedAt)) : 0;
      // 낡은 칸이 남아 있으면 TTL 이 안 지났어도 다시 찾는다 — 지금 앵커들이 그 칸을 못 주고 있다는 뜻이다.
      const enough = cur && cur.length >= LIVE_ANCHORS_PER_LEAGUE && now - freshest < DISCOVERY_TTL_MS;
      if (enough && stalePcts.length === 0) continue;
      await discoverLeague(ct, list, stalePcts, state?.aimRank ?? new Map(), budget);
    }
    if (budget.left <= 0) console.log("[harvester] 발견 예산 소진 — 다음 회차에 이어서");
  } finally {
    discoveryBusy = false;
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

// 앱이 이미 갖고 있는 TikTok 로그인 쿠키에서 sessionid 를 가져온다.
//
// 왜 필요한가: tiktokSessionId 설정은 사용자가 "TikTok 로그인" 버튼을 **직접 눌렀을 때만**
// 저장된다. 앱만 켜 두는 사용자는 값이 비어 harvester 가 아예 안 뜨고, 그 PC 는 앵커 수집에
// 한 번도 참여하지 못한다. TTS·순위 조회 등으로 이미 로그인해 쿠키가 있어도 마찬가지다.
// 쿠키는 주기적으로 갱신되므로 저장값보다 살아 있는 쿠키를 우선한다 — 저장값이 만료됐는데
// 쿠키는 멀쩡한 경우 예전엔 만료된 값으로 계속 실패했다.
const TIKTOK_PARTITIONS = ["persist:tiktok-auth", "persist:tiktok-tts", "persist:tiktok-rank", "persist:tiktok-userinfo"];
async function resolveSessionId(): Promise<string> {
  const saved = String(getSetting("tiktokSessionId") ?? "").trim();
  for (const part of TIKTOK_PARTITIONS) {
    try {
      const rows = await session.fromPartition(part).cookies.get({ domain: ".tiktok.com", name: "sessionid" });
      const v = String(rows?.[0]?.value ?? "").trim();
      if (!v) continue;
      if (v !== saved) {
        setSetting("tiktokSessionId", v);
        console.log(`[harvester] ${part} 쿠키에서 세션 확보 — 수집 참여`);
      }
      void pushCronSession(v);
      return v;
    } catch { /* 다음 파티션 */ }
  }
  return saved;
}

// 서버(크론) 수집 세션을 살아 있는 쿠키로 갱신한다.
//
// 왜 필요한가: 워커는 정적 시크릿(TIKTOK_SESSION_ID)으로 수집하는데, 그게 만료되면
// 재배포 전까지 18개 리그 수집이 통째로 멈춘다 — 단일 급소다.
// 앱은 로그인 쿠키를 늘 최신으로 들고 있으므로, 값이 바뀔 때마다 올려 두면 서버가 알아서 최신이 된다.
//
// **일반 사용자에게는 아무 일도 일어나지 않는다.** rankSessionSecret 이 비어 있으면 즉시 반환한다.
// 그 시크릿은 클라이언트에 하드코딩된 ADMIN_SECRET 과 별개이고, 운영자 설치본 설정에만 존재한다.
let lastPushedSession = "";
async function pushCronSession(sessionId: string): Promise<void> {
  const secret = String(getSetting("rankSessionSecret") ?? "").trim();
  if (!secret || !sessionId || sessionId === lastPushedSession) return;
  try {
    const res = await net.fetch("https://api.tikke.kr/admin/rank/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-rank-secret": secret },
      body: JSON.stringify({ session_id: sessionId }),
    });
    if (res.ok) { lastPushedSession = sessionId; console.log("[harvester] 서버 수집 세션 갱신 완료"); }
    else console.warn("[harvester] 서버 수집 세션 갱신 실패:", res.status);
  } catch (e) { console.warn("[harvester] 서버 수집 세션 갱신 오류:", String(e).slice(0, 80)); }
}

export function startCutoffHarvester(): void {
  if (running) return;
  void (async () => {
    sessionId = await resolveSessionId();
    if (!sessionId) { console.log("[harvester] 세션 없음(로그인 이력 없음) — 미기동"); return; }
    beginHarvest();
  })();
}

function beginHarvest(): void {
  if (running) return;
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
