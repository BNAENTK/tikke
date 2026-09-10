// 리그 조각컷 능동 수집기 — 상시 호스트(Node)판.
//
// apps/desktop/electron/services/league-cutoff-harvester.ts 의 이식본이다.
// 발견/폴링 2루프, 낡은 칸 겨냥, 예산 상한 등 수집 로직은 그대로이고 호스트 의존만 갈았다:
//   Electron net.fetch → 전역 fetch / getSetting → env(config.ts) /
//   앱 쿠키 세션 → SessionSource(워커 KV) / 히든 브라우저 수집 → tiktok.ts 순수 fetch.
// 루프 파라미터·겨냥 규칙을 바꿀 땐 데스크탑 원본과 함께 바꾼다.
// 매치 상대 수집(collectFromMatchHosts)은 데스크탑 전용이라 이식하지 않았다.
import { canonPctsOf } from "@tikke/shared";
import type { HarvesterConfig } from "./config";
import { SessionSource } from "./session";
import { fetchRoomSnapshot } from "./tiktok";
import { collectLeagueCutoff } from "./collector";

const DISCOVERY_TTL_MS = 25 * 60 * 1000; // 리그별 라이브 앵커 재확인 주기
const POLL_INTERVAL_MS = 4 * 60 * 1000;  // known-live 방 컷오프 폴링 주기
const CALL_SPACING_MS = 700;             // TikTok 호출 간격 (봇/429 방지)
const SEEDS_PER_LEAGUE = 30;             // 리그당 시도할 시드 후보 상한
const LIVE_ANCHORS_PER_LEAGUE = 4;       // 리그당 유지할 라이브 앵커 수
const CELL_STALE_MS = 3 * 3600 * 1000;   // 워커 CUTOFF_STALE_MS 와 같은 창
const DISCOVERY_CALL_BUDGET = 120;       // 한 회차 전체 조회 상한

interface Seed { unique_id: string; user_id: string; class_type: number; score: number; rank: number | null }
interface LiveRoom { roomId: string; anchorId: string; uniqueId: string }

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// 정렬된 리스트에서 균등 위치로 n개 뽑음(상위~하위 분산). 중복 위치는 user_id로 제거.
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

export class CutoffHarvester {
  private live = new Map<number, Array<{ room: LiveRoom; checkedAt: number }>>();
  private running = false;
  private discoveryBusy = false;
  private discoveryTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  /** 마지막 성공 upsert 시각 — 하트비트 로그용 */
  lastSuccessAt = 0;

  constructor(private cfg: HarvesterConfig, private session: SessionSource) {}

  status(): { leagues: number; anchors: number } {
    let anchors = 0;
    for (const list of this.live.values()) anchors += list.length;
    return { leagues: this.live.size, anchors };
  }

  // ── 낡은 칸 겨냥 (데스크탑 fetchCellState 와 동일) ─────────────────────
  private async fetchCellState(): Promise<{ fresh: Map<number, Set<number>>; aimRank: Map<string, number> } | null> {
    const fresh = new Map<number, Set<number>>();
    const aimRank = new Map<string, number>();
    const kst = (d: number): string => new Date(Date.now() + 9 * 3600 * 1000 + d * 86400000).toISOString().slice(0, 10);
    const since = new Date(Date.now() - CELL_STALE_MS).toISOString();
    try {
      const res = await fetch(
        `${this.cfg.supabaseUrl}/rest/v1/league_cutoffs?league_date=in.(${kst(-1)},${kst(0)})&source=in.(tikke,user)` +
        `&select=class_type,percentile,anchor_rank,created_at,league_date&order=created_at.desc&limit=2000`,
        { headers: { apikey: this.cfg.supabaseKey, Authorization: `Bearer ${this.cfg.supabaseKey}` } },
      );
      if (!res.ok) return null;
      const rows = (await res.json()) as Array<{ class_type: number; percentile: number; anchor_rank: number | null; created_at: string; league_date: string }>;
      for (const r of rows) {
        const key = `${r.class_type}|${r.percentile}`;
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

  // 낡은 칸들을 번갈아 찌르도록 시드 순서를 짠다 (데스크탑 orderSeedsForStaleCells 와 동일).
  private orderSeedsForStaleCells(
    sorted: Seed[], stalePcts: number[], aimRankOf: (pct: number) => number | undefined, n: number,
  ): Seed[] {
    if (sorted.length <= 1) return sorted;
    const queues: Seed[][] = [];
    for (const pct of [...stalePcts].sort((a, b) => a - b)) {
      const aim = aimRankOf(pct);
      let ranked: Seed[];
      if (aim != null) {
        ranked = sorted
          .filter((s) => s.rank != null && s.rank > 0)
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

  // 하루치 순위표 스냅샷을 리그별로 읽는다. 페이지네이션 필수.
  private async fetchSnapshotSeeds(day: string): Promise<Map<number, Seed[]>> {
    const full = new Map<number, Seed[]>();
    for (let offset = 0; offset < 20000; offset += 1000) {
      const res = await fetch(
        `${this.cfg.supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${day}&region=eq.kr&class_type=not.is.null` +
        `&display_id=neq.&select=display_id,broadcaster_unique_id,class_type,score,rank&order=score.desc&limit=1000&offset=${offset}`,
        { headers: { apikey: this.cfg.supabaseKey, Authorization: `Bearer ${this.cfg.supabaseKey}` } },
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

  // 리그별 시드 — broadcaster_rank_snapshots(region='kr', 오늘→어제 폴백).
  private async fetchSeeds(): Promise<Map<number, Seed[]>> {
    const byClass = new Map<number, Seed[]>();
    try {
      const kst = (offsetDays: number): string =>
        new Date(Date.now() + 9 * 3600 * 1000 + offsetDays * 86400000).toISOString().slice(0, 10);
      const today = await this.fetchSnapshotSeeds(kst(0));
      const yesterday = await this.fetchSnapshotSeeds(kst(-1));
      const classes = new Set([...today.keys(), ...yesterday.keys()]);
      for (const ct of classes) {
        const list = today.get(ct)?.length ? today.get(ct)! : (yesterday.get(ct) ?? []);
        if (list.length) byClass.set(ct, list);
      }
      if (byClass.size === 0) console.warn("[harvester] 스냅샷 시드가 비어 이번 회차 발견을 건너뜀");
    } catch (e) {
      console.warn("[harvester] seed fetch 실패:", String(e).slice(0, 120));
    }
    return byClass;
  }

  // 한 리그의 시드를 순회하며 라이브 앵커를 최대 LIVE_ANCHORS_PER_LEAGUE개 찾아 등록.
  private async discoverLeague(
    ct: number, seeds: Seed[], stalePcts: number[], aimRank: Map<string, number>, budget: { left: number },
  ): Promise<void> {
    const found: Array<{ room: LiveRoom; checkedAt: number }> = [];
    const ordered = stalePcts.length
      ? this.orderSeedsForStaleCells(seeds, stalePcts, (p) => aimRank.get(`${ct}|${p}`), SEEDS_PER_LEAGUE)
      : stratifiedSample(seeds, SEEDS_PER_LEAGUE);
    if (stalePcts.length) console.log(`[harvester] ct=${ct} 낡은 칸 겨냥 ${stalePcts.join(",")}%`);
    for (const s of ordered) {
      if (!this.running || budget.left <= 0) break;
      if (found.length >= LIVE_ANCHORS_PER_LEAGUE) break;
      budget.left--;
      const snap = await fetchRoomSnapshot(s.unique_id, this.session.get(), this.cfg.ttTargetIdc);
      await sleep(CALL_SPACING_MS);
      if (snap?.isLive && snap.roomId) {
        found.push({ room: { roomId: snap.roomId, anchorId: s.user_id, uniqueId: s.unique_id }, checkedAt: Date.now() });
        console.log(`[harvester] ct=${ct} live anchor=@${s.unique_id} room=${snap.roomId} (${found.length}/${LIVE_ANCHORS_PER_LEAGUE})`);
      }
    }
    // 새로 찾은 앵커를 기존 목록에 합친다 (통째 교체 시 커버리지 후퇴 — 데스크탑 원본 주석 참조).
    const prev = this.live.get(ct) ?? [];
    if (!found.length) { if (!prev.length) this.live.delete(ct); return; }
    const merged = [...found];
    for (const e of prev) {
      if (merged.length >= LIVE_ANCHORS_PER_LEAGUE * 2) break;
      if (!merged.some((m) => m.room.anchorId === e.room.anchorId)) merged.push(e);
    }
    this.live.set(ct, merged);
  }

  // 발견 루프 — 라이브 앵커가 목표 수 미만이거나 TTL 만료, 또는 낡은 칸이 남은 리그만 재탐색.
  private async runDiscovery(): Promise<void> {
    if (!this.running || this.discoveryBusy) return;
    this.discoveryBusy = true;
    try {
      const seeds = await this.fetchSeeds();
      const state = await this.fetchCellState(); // null = 조회 실패 → 겨냥 없이 기존 TTL 규칙만
      const now = Date.now();
      const budget = { left: DISCOVERY_CALL_BUDGET };
      for (const [ct, list] of seeds) {
        if (!this.running || budget.left <= 0) break;
        const stalePcts = state ? canonPctsOf(ct).filter((p) => !state.fresh.get(ct)?.has(p)) : [];
        const cur = this.live.get(ct);
        const freshest = cur && cur.length ? Math.max(...cur.map((a) => a.checkedAt)) : 0;
        const enough = cur && cur.length >= LIVE_ANCHORS_PER_LEAGUE && now - freshest < DISCOVERY_TTL_MS;
        if (enough && stalePcts.length === 0) continue;
        await this.discoverLeague(ct, list, stalePcts, state?.aimRank ?? new Map(), budget);
      }
      if (budget.left <= 0) console.log("[harvester] 발견 예산 소진 — 다음 회차에 이어서");
    } finally {
      this.discoveryBusy = false;
    }
  }

  // 폴링 루프 — 리그별 known-live 앵커 전부 컷오프 수집. 죽은 앵커만 제거.
  private async runPoll(): Promise<void> {
    if (!this.running || !this.session.get()) return;
    for (const [ct, anchors] of [...this.live.entries()]) {
      const survivors: Array<{ room: LiveRoom; checkedAt: number }> = [];
      for (const entry of anchors) {
        if (!this.running) return;
        const ok = await collectLeagueCutoff(this.session.get(), entry.room.roomId, entry.room.anchorId, entry.room.uniqueId, this.cfg);
        if (ok) { survivors.push(entry); this.lastSuccessAt = Date.now(); }
        await sleep(CALL_SPACING_MS);
      }
      if (survivors.length) this.live.set(ct, survivors);
      else { this.live.delete(ct); console.log(`[harvester] ct=${ct} 모든 앵커 종료 추정 → 재발견 대상`); }
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void (async () => { await this.runDiscovery(); await this.runPoll(); })();
    this.discoveryTimer = setInterval(() => void this.runDiscovery(), DISCOVERY_TTL_MS);
    this.pollTimer = setInterval(() => void this.runPoll(), POLL_INTERVAL_MS);
    console.log("[harvester] started");
  }

  stop(): void {
    this.running = false;
    if (this.discoveryTimer) { clearInterval(this.discoveryTimer); this.discoveryTimer = null; }
    if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
    this.live.clear();
  }
}
