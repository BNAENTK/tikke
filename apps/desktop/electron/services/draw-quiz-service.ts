// 그림 퀴즈(캐치마인드) 라이브 게임 — 시스템 랜덤 제시어(호스트만 봄), 시청자 채팅 정답 판정, 리더보드, 오버레이 브로드캐스트
// 캔버스 스트로크 실시간 전송은 판정과 무관 → ipc.ts가 overlayServer로 직접 relay. 이 서비스는 게임 상태만 관리.
import type { ChatEvent } from "@tikke/shared";
import { eventBus } from "./event-bus";
import { overlayServer } from "./overlay-server";
import { cloudOverlayService } from "./cloud-overlay";
import { getSetting, setSetting } from "./settings";
import { chatRoleEligible } from "./semantle-service";
import { listCategories, knownCategory, nextWord as fetchWord } from "./word-provider";

const NEXT_DELAY_MS = 5000;       // 정답/스킵 후 다음 문제 자동 출제 지연(그림 리셋 여유)
const BROADCAST_DEBOUNCE_MS = 50;
const TOP_N = 3;

interface ScoreEntry { nickname: string; count: number }

class DrawQuizService {
  private running = false;
  private category = "동물";
  private word: string | null = null;          // 현재 제시어(정답) — 호스트만 봄
  private solved = false;
  private solvedBy: string | null = null;
  private hintShown = false;                    // 첫 글자 힌트 공개 여부
  private usedWords = new Set<string>();
  private round = 0;
  private scores = new Map<string, ScoreEntry>();
  private nextTimer: ReturnType<typeof setTimeout> | null = null;
  private broadcastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    eventBus.subscribe("chat", (e) => this.handleChat(e as ChatEvent));
    // streamEnd 자동 stop 제거 — 방송 "일시중지"도 action=3으로 streamEnd 오탐(semantle-service 참고). 종료는 수동으로.
  }

  listCategories(): Promise<string[]> {
    return listCategories();
  }

  setCategory(cat: string): boolean {
    if (!knownCategory(cat)) return false;
    this.category = cat;
    this.usedWords.clear();
    if (this.running) void this.nextWord().catch(() => { /* 단어 수급 실패는 다음 라운드에서 재시도 */ });
    else this.broadcast();
    return true;
  }

  start(): void {
    this.running = true;
    this.round = 0;
    this.scores.clear();
    this.usedWords.clear();
    void this.nextWord().catch(() => { /* 단어 수급 실패는 다음 라운드에서 재시도 */ });
  }

  stop(): void {
    this.running = false;
    if (this.nextTimer) { clearTimeout(this.nextTimer); this.nextTimer = null; }
    this.broadcast();
  }

  skip(): void {
    if (!this.running || !this.word || this.solved) return;
    this.solved = true;
    this.solvedBy = null;
    this.broadcast();
    this.scheduleNext();
  }

  hint(): void {
    if (!this.running || !this.word || this.solved || this.hintShown) return;
    this.hintShown = true;
    this.broadcast();
  }

  // 호스트가 현재 제시어를 볼 수 있게 — 오버레이엔 안 나가고 호스트 페이지 폴링으로만 전달
  getWord(): string | null {
    return this.running && !this.solved ? this.word : (this.solved ? this.word : null);
  }

  // 호스트 직접 정답 처리 — 자격 무관, 리더보드 누적
  hostGuess(word: string): void {
    if (!this.running || this.solved || !this.word) return;
    const w = String(word ?? "").replace(/\s+/g, "");
    if (!w || w !== this.word) return;
    this.solved = true;
    this.solvedBy = "호스트";
    const prev = this.scores.get("__host__") ?? { nickname: "호스트", count: 0 };
    this.scores.set("__host__", { nickname: "호스트", count: prev.count + 1 });
    this.broadcast();
    this.scheduleNext();
  }

  setBgOpacity(v: number): void {
    const clamped = Math.max(0, Math.min(1, Number(v)));
    if (isNaN(clamped)) return;
    setSetting("drawQuizBgOpacity", clamped);
    this.broadcast();
  }

  private async nextWord(): Promise<void> {
    if (this.nextTimer) { clearTimeout(this.nextTimer); this.nextTimer = null; }
    const w = await fetchWord(this.category, this.usedWords);
    if (!w) {
      this.word = null;
      this.broadcast();
      this.scheduleNext();
      return;
    }
    this.word = w;
    this.usedWords.add(this.word);
    this.solved = false;
    this.solvedBy = null;
    this.hintShown = false;
    this.round++;
    // 새 문제 시작 → 캔버스 비우기 신호
    this.sendCanvas({ action: "clear" });
    this.broadcast();
  }

  private scheduleNext(): void {
    if (this.nextTimer) clearTimeout(this.nextTimer);
    this.nextTimer = setTimeout(() => {
      this.nextTimer = null;
      if (this.running) void this.nextWord().catch(() => { /* 단어 수급 실패는 다음 라운드에서 재시도 */ });
    }, NEXT_DELAY_MS);
  }

  private handleChat(e: ChatEvent): void {
    if (!this.running || this.solved || !this.word) return;
    if (!chatRoleEligible(e, String(getSetting("drawQuizMinRole") ?? "all"))) return;
    const msg = String(e.message ?? "").replace(/\s+/g, "");
    if (!msg || msg !== this.word) return;
    const uid = e.user?.uniqueId || e.user?.userId || "익명";
    const nickname = e.user?.nickname || uid;
    this.solved = true;
    this.solvedBy = nickname;
    const prev = this.scores.get(uid) ?? { nickname, count: 0 };
    this.scores.set(uid, { nickname, count: prev.count + 1 });
    this.broadcast();
    this.scheduleNext();
  }

  getState(): Record<string, unknown> {
    const leaderboard = [...this.scores.values()].sort((a, b) => b.count - a.count).slice(0, TOP_N);
    return {
      running: this.running,
      category: this.category,
      wordLength: this.word ? this.word.length : 0,
      hint: this.hintShown && this.word ? this.word[0] : null,
      solved: this.solved,
      answer: this.solved ? this.word : null,   // 정답은 solved일 때만 오버레이로 노출
      currentWord: this.running && this.word ? this.word : null, // 호스트 페이지 폴링 전용(오버레이 미전송)
      solvedBy: this.solvedBy,
      round: this.round,
      leaderboard,
      bgOpacity: Number(getSetting("drawQuizBgOpacity") ?? 0.9),
    };
  }

  // 캔버스 스트로크/지우기 relay — 호스트 페이지에서 온 그리기 메시지를 오버레이로 전달
  sendCanvas(payload: Record<string, unknown>): void {
    const msg = { type: "draw_quiz_canvas" as const, ...payload };
    try { overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]); } catch {}
    void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
  }

  private broadcast(): void {
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    this.broadcastTimer = setTimeout(() => {
      // 오버레이엔 currentWord 제외한 상태만 — 정답 유출 방지
      const st = this.getState();
      delete (st as Record<string, unknown>).currentWord;
      const msg = { type: "draw_quiz" as const, action: "update" as const, data: st };
      try { overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]); } catch {}
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
    }, BROADCAST_DEBOUNCE_MS);
  }
}

export const drawQuizService = new DrawQuizService();
