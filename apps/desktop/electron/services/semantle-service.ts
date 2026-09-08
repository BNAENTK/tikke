// 시맨틀 라이브 게임 오케스트레이터 — 채팅 단어를 게임 어댑터로 채점, 캐시/throttle, 리더보드, 오버레이 브로드캐스트
import type { ChatEvent } from "@tikke/shared";
import { eventBus } from "./event-bus";
import { overlayServer } from "./overlay-server";
import { cloudOverlayService } from "./cloud-overlay";
import type { GameAdapter, Fetcher, NormalizedGuess } from "./semantle/types";
import { komantleAdapter } from "./semantle/komantle-adapter";
import { newmantleAdapter } from "./semantle/newmantle-adapter";
import { getSetting, setSetting } from "./settings";
import { tikLiveService } from "./tiklive";

// 참가 자격 판별 — followRole>=1=팔로워(2=맞팔), teamMemberLevel>=1=팀 멤버(tiklive가 chat raw에 주입)
// export: 초성퀴즈 등 다른 채팅 참여 게임도 동일 기준 사용
// 방송인 본인 채팅인지 — 연결된 계정 uniqueId와 대조 (@ 제거된 형태로 저장돼 있다)
export function isHostChat(e: ChatEvent): boolean {
  const self = (tikLiveService.getUsername() ?? "").trim().toLowerCase();
  if (!self) return false;
  const uid = String(e.user?.uniqueId ?? "").trim().toLowerCase();
  return !!uid && uid === self;
}

export function chatRoleEligible(e: ChatEvent, minRole: string): boolean {
  if (minRole === "follower" || minRole === "team") {
    // 참가 자격은 시청자를 거르기 위한 것 — 방송인은 자기 자신을 팔로우하지 않으므로 항상 통과시킨다
    if (isHostChat(e)) return true;
    const raw = (e.raw ?? {}) as Record<string, unknown>;
    const user = (e.user ?? {}) as unknown as Record<string, unknown>;
    const isFollower = Number(raw.followRole ?? user.followRole ?? 0) >= 1;
    const isTeam = Number(raw.teamMemberLevel ?? 0) >= 1;
    if (minRole === "team") return isTeam;
    return isFollower || isTeam; // follower: 팔로워 또는 팀 멤버
  }
  return true; // all
}

const KOREAN_WORD = /^[가-힣]+$/; // 공백 없는 순수 한글
const THROTTLE_MS = 200;         // 캐시 미스 네트워크 호출 간격 (5 req/s) — 인디 서버 보호와 반응성 균형
const BROADCAST_DEBOUNCE_MS = 50; // 결과 → 오버레이 갱신 지연 최소화
const TOP_N = 12;                // 보드에 노출할 상위 단어 수

interface LeaderEntry {
  word: string;
  simPct: number;
  rank: number | null;
  by: string;       // 추측한 시청자 닉네임 (호스트면 "호스트")
  isAnswer: boolean;
  ts: number;
}

class SemantleService {
  private adapters = new Map<string, GameAdapter>();
  private active: GameAdapter;
  private fetcher: Fetcher | null = null;

  private gameKey: string | null = null;
  private running = false;
  private solved = false;
  private answer: string | null = null;
  private revealed = false;   // 정답을 못 맞추고 공개(포기)한 경우

  private guesses = new Map<string, LeaderEntry>(); // word → entry (단어별 중복제거)
  private cache = new Map<string, NormalizedGuess>(); // `${gameId}:${num}:${word}` → 결과
  private totalGuesses = 0;
  private latest: LeaderEntry | null = null;

  private queue: Array<{ word: string; by: string }> = [];
  private draining = false;
  // 판 세대. 보드가 갈아엎어질 때마다 +1 한다.
  // drain 이 응답을 기다리는 동안 판이 바뀌면, 돌아온 결과는 이전 판의 것이므로 버려야 한다.
  private generation = 0;
  private broadcastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    for (const a of [komantleAdapter, newmantleAdapter]) this.adapters.set(a.id, a);
    this.active = newmantleAdapter;
    eventBus.subscribe("chat", (e) => this.handleChat(e as ChatEvent));
    // streamEnd 자동 stop 제거 — TikTok "방송 일시중지"도 WebcastControlMessage action=3이라
    // connector가 streamEnd를 쏨(오탐). 일시중지 한 번에 게임이 영구 정지하던 버그.
    // 진짜 종료면 채팅이 안 와서 추측이 자연히 멈춤. 종료는 수동(UI stop/reset)으로.
  }

  // ipc.ts의 browserFetch 주입 (net.fetch 직접 금지 규칙 준수)
  init(fetcher: Fetcher): void {
    this.fetcher = fetcher;
  }

  listGames(): Array<{ id: string; name: string }> {
    return [...this.adapters.values()].map((a) => ({ id: a.id, name: a.name }));
  }

  setActiveGame(id: string): boolean {
    const a = this.adapters.get(id);
    if (!a) return false;
    this.active = a;
    this.resetBoard();
    this.gameKey = null;
    this.broadcast();
    return true;
  }

  async start(): Promise<{ ok: boolean; gameKey?: string; error?: string }> {
    if (!this.fetcher) return { ok: false, error: "fetcher 미초기화" };
    try {
      // startGame 이 느린 동안 호스트가 게임을 바꾸거나 초기화할 수 있다(UI 는 busy 중에도 선택 가능).
      // 늦게 온 키를 그대로 쓰면 **뉴맨틀 어댑터에 꼬맨틀 키**가 붙는다.
      const gen = this.generation;
      const adapter = this.active;
      const key = await adapter.startGame(this.fetcher);
      if (gen !== this.generation || adapter !== this.active) {
        return { ok: false, error: "게임이 바뀌어 시작을 취소했다" };
      }
      this.gameKey = key;
      this.resetBoard();
      this.running = true;
      this.broadcast();
      return { ok: true, gameKey: this.gameKey };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  stop(): void {
    this.running = false;
    this.broadcast();
  }

  reset(): void {
    this.resetBoard();
    this.broadcast();
  }

  private resetBoard(): void {
    // 진행 중인 요청을 무효화한다. setActiveGame/start/reset 이 모두 여기를 거치므로 한 곳이면 된다.
    this.generation++;
    this.guesses.clear();
    this.queue = [];
    this.totalGuesses = 0;
    this.latest = null;
    this.solved = false;
    this.answer = null;
    this.revealed = false;
    // cache는 유지 — 같은 gameNumber면 재추측 시 네트워크 절약. setActiveGame/start에서 무관.
  }

  // 포기하고 정답 공개 — 아무도 못 맞췄을 때 호스트가 정답 확인용 (뉴맨틀 /give-up)
  async reveal(): Promise<{ ok: boolean; answer?: string; error?: string }> {
    if (this.solved) return { ok: true, answer: this.answer ?? undefined };
    if (!this.fetcher) return { ok: false, error: "fetcher 미초기화" };
    if (!this.gameKey) return { ok: false, error: "진행 중인 게임 없음" };
    if (!this.active.giveUp) return { ok: false, error: `${this.active.name}는 정답 공개 미지원` };
    // drain 과 같은 경합. giveUp 대기 중 reset 되면 초기화된 보드가 다시 solved 로 바뀐다.
    const gen = this.generation;
    const answer = await this.active.giveUp(this.gameKey, this.fetcher);
    if (!answer) return { ok: false, error: "정답 조회 실패" };
    if (gen !== this.generation) return { ok: false, error: "판이 바뀌어 정답 공개를 취소했다" };
    this.solved = true;       // 추측 접수 중단 (giveup 후 세션 종료됨)
    this.revealed = true;     // 오버레이 라벨 "정답 공개"용
    this.answer = answer;
    this.broadcast();
    return { ok: true, answer };
  }

  // 호스트 직접 추측
  async hostGuess(word: string): Promise<void> {
    this.submitGuess(String(word ?? "").trim(), "호스트");
  }

  // 배경 투명도 실시간 변경 — 저장 + 즉시 오버레이로 push
  setBgOpacity(v: number): void {
    const clamped = Math.max(0, Math.min(1, Number(v)));
    if (isNaN(clamped)) return;
    setSetting("semantleBgOpacity", clamped);
    this.broadcast();
  }

  private handleChat(e: ChatEvent): void {
    if (!this.running || this.solved) return;
    if (!chatRoleEligible(e, String(getSetting("semantleMinRole") ?? "all"))) return;
    const word = String(e.message ?? "").trim();
    const by = e.user?.nickname || e.user?.uniqueId || "익명";
    this.submitGuess(word, by);
  }

  private submitGuess(word: string, by: string): void {
    if (!this.running || this.solved || this.gameKey == null) return;
    if (!KOREAN_WORD.test(word)) return; // 순수 한글 단어만
    if (word.length > 20) return;
    this.totalGuesses++;

    // 이미 보드에 있는 단어면 스킵(중복제거). 단 최초 추측자 유지.
    if (this.guesses.has(word)) { this.broadcast(); return; }

    const key = this.cacheKey(word);
    const cached = this.cache.get(key);
    if (cached) { this.applyResult(cached, by); return; }

    // 중복 큐 방지
    if (this.queue.some((q) => q.word === word)) return;
    this.queue.push({ word, by });
    void this.drain();
  }

  private cacheKey(word: string): string {
    return this.cacheKeyOf(this.active.id, this.gameKey, word);
  }

  // 캡처한 값으로 키를 만든다. 응답 시점의 this.* 로 만들면 판이 바뀐 뒤 **다음 판 키에**
  // 이전 판 결과가 저장돼, 그 뒤로 그 단어는 네트워크를 안 타고 틀린 값을 캐시에서 받는다.
  private cacheKeyOf(adapterId: string, gameKey: string | null, word: string): string {
    return `${adapterId}:${gameKey}:${word}`;
  }

  private async drain(): Promise<void> {
    if (this.draining || !this.fetcher) return;
    this.draining = true;
    try {
      while (this.queue.length > 0 && this.running && !this.solved) {
        const item = this.queue.shift()!;
        // 큐 대기 중 이미 처리됐을 수 있음
        if (this.guesses.has(item.word)) continue;
        // 요청을 보내기 전에 판을 캡처한다. 응답이 오는 사이 호스트가 새 게임을 시작하거나
        // 초기화하면 this.active/gameKey 가 바뀌어 있고, 그걸로 처리하면 이전 판 결과가
        // 새 보드에 올라가고 캐시까지 오염된다(2026-09-08 Codex 리뷰).
        const gen = this.generation;
        const adapter = this.active;
        const gameKey = this.gameKey;
        try {
          const ng = await adapter.guess(item.word, gameKey!, this.fetcher);
          if (gen === this.generation) {
            this.cache.set(this.cacheKeyOf(adapter.id, gameKey, item.word), ng);
            this.applyResult(ng, item.by);
          } else {
            // 캐시에도 넣지 않는다 — 다음 판 키로 저장되면 틀린 값이 굳는다.
            // continue 로 빠지지 않는 이유: 네트워크는 이미 썼으므로 throttle 은 지켜야 한다.
            console.log(`[semantle] 판이 바뀌어 결과 폐기: ${item.word}`);
          }
        } catch (err) {
          console.warn("[semantle] guess 실패:", item.word, String(err).slice(0, 80));
        }
        await sleep(THROTTLE_MS);
      }
    } finally {
      this.draining = false;
    }
  }

  private applyResult(ng: NormalizedGuess, by: string): void {
    if (ng.invalid) {
      // 사전에 없는 단어 — 보드에 안 올림. 최신 표시만 잠깐(선택). 여기선 조용히 무시.
      return;
    }
    const entry: LeaderEntry = {
      word: ng.word, simPct: ng.simPct, rank: ng.rank, by, isAnswer: ng.isAnswer, ts: Date.now(),
    };
    this.guesses.set(ng.word, entry);
    this.latest = entry;
    if (ng.isAnswer) {
      this.solved = true;
      this.answer = ng.word;
    }
    this.broadcast();
  }

  getState(): Record<string, unknown> {
    const top = [...this.guesses.values()]
      .sort((a, b) => b.simPct - a.simPct)
      .slice(0, TOP_N);
    return {
      game: this.active.name,
      gameId: this.active.id,
      gameNumber: this.gameKey,
      running: this.running,
      solved: this.solved,
      revealed: this.revealed,
      answer: this.answer,
      uniqueWords: this.guesses.size,
      totalGuesses: this.totalGuesses,
      top,
      latest: this.latest,
      closest: top[0] ?? null,
      bgOpacity: Number(getSetting("semantleBgOpacity") ?? 0.82),
    };
  }

  private broadcast(): void {
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    this.broadcastTimer = setTimeout(() => {
      const msg = { type: "semantle" as const, action: "update" as const, data: this.getState() };
      try { overlayServer.broadcast(msg); } catch {}
      void cloudOverlayService.broadcastMessage(msg);
    }, BROADCAST_DEBOUNCE_MS);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export const semantleService = new SemantleService();
