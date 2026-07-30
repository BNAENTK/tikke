// 초성퀴즈 라이브 게임 — 카테고리별 단어 초성 출제, 채팅 정답 판정, 시청자 점수 리더보드, 오버레이 브로드캐스트
import type { ChatEvent } from "@tikke/shared";
import { eventBus } from "./event-bus";
import { overlayServer } from "./overlay-server";
import { cloudOverlayService } from "./cloud-overlay";
import { getSetting, setSetting } from "./settings";
import { listCategories, knownCategory, nextWord as fetchWord } from "./word-provider";
import { chatRoleEligible } from "./semantle-service";


const CHO = ["ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];

// 한글 음절 → 초성 문자열 (한글 아닌 문자는 그대로)
function toChoseong(word: string): string {
  let out = "";
  for (const ch of word) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) out += CHO[Math.floor((code - 0xac00) / 588)];
    else out += ch;
  }
  return out;
}

const NEXT_DELAY_MS = 4000;       // 정답/스킵 후 다음 문제 자동 출제 지연
const BROADCAST_DEBOUNCE_MS = 50;
const TOP_N = 3;                  // 리더보드 노출 인원

interface ScoreEntry {
  nickname: string;
  count: number;
}

class ChoseongQuizService {
  private running = false;
  private category = "동물";
  private word: string | null = null;          // 현재 정답
  private solved = false;
  private solvedBy: string | null = null;      // 정답자 닉네임
  private hintShown = false;                   // 첫 글자 힌트 공개 여부
  private usedWords = new Set<string>();       // 카테고리 내 중복 출제 방지 (소진 시 리셋)
  private round = 0;
  private scores = new Map<string, ScoreEntry>(); // uid → 누적 정답 수 (세션)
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
    // 진행 중이면 새 카테고리에서 바로 다음 문제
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

  // 스킵 — 정답 공개 후 다음 문제
  skip(): void {
    if (!this.running || !this.word || this.solved) return;
    this.solved = true;
    this.solvedBy = null; // null = 스킵(정답자 없음)
    this.broadcast();
    this.scheduleNext();
  }

  // 호스트 직접 정답 입력 — 자격 체크 없음. 맞으면 "호스트"로 발표 + 리더보드 누적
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

  // 배경 투명도 실시간 변경 — 저장 + 즉시 오버레이 push (semantle 동일 패턴)
  setBgOpacity(v: number): void {
    const clamped = Math.max(0, Math.min(1, Number(v)));
    if (isNaN(clamped)) return;
    setSetting("choseongBgOpacity", clamped);
    this.broadcast();
  }

  // 첫 글자 힌트 공개
  hint(): void {
    if (!this.running || !this.word || this.solved || this.hintShown) return;
    this.hintShown = true;
    this.broadcast();
  }

  private async nextWord(): Promise<void> {
    if (this.nextTimer) { clearTimeout(this.nextTimer); this.nextTimer = null; }
    // 단어는 서버가 준다 — 못 받으면 이번 라운드를 띄우지 않고 다음 시도를 예약한다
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
    if (!chatRoleEligible(e, String(getSetting("choseongMinRole") ?? "all"))) return;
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
    const leaderboard = [...this.scores.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, TOP_N);
    return {
      running: this.running,
      category: this.category,
      choseong: this.word ? toChoseong(this.word) : null,
      wordLength: this.word ? this.word.length : 0,
      hint: this.hintShown && this.word ? this.word[0] : null,
      solved: this.solved,
      // 정답은 solved일 때만 노출 — 오버레이 소스 노출로 정답 유출 방지
      answer: this.solved ? this.word : null,
      solvedBy: this.solvedBy,
      round: this.round,
      leaderboard,
      bgOpacity: Number(getSetting("choseongBgOpacity") ?? 0.9),
    };
  }

  private broadcast(): void {
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    this.broadcastTimer = setTimeout(() => {
      const msg = { type: "choseong_quiz" as const, action: "update" as const, data: this.getState() };
      try { overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]); } catch {}
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
    }, BROADCAST_DEBOUNCE_MS);
  }
}

export const choseongQuizService = new ChoseongQuizService();
