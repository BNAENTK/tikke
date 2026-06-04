// 라이브 흥미도 점수 (N1) — 채팅 TPM + 다이아 분당 + 시청자 수 → 0-100 sparkline
import { eventBus } from "./event-bus";
import { tikLiveService } from "./tiklive";
import type { TikkeEvent } from "@tikke/shared";

const WINDOW_MS = 60_000; // 1분 윈도우
const HISTORY_MAX = 60;   // 60분 히스토리

interface ScoreSample {
  ts: number;
  score: number;
  chatPerMin: number;
  diamondPerMin: number;
  viewers: number;
}

class InterestScoreService {
  private chatTimestamps: number[] = [];
  private giftEntries: Array<{ ts: number; diamonds: number }> = [];
  private viewerCount = 0;
  private history: ScoreSample[] = [];
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private handlers: Array<(s: ScoreSample) => void> = [];
  private lastSuggestionAt = 0;
  private suggestionHandlers: Array<(s: { type: "drop" | "peak"; score: number; message: string }) => void> = [];

  start(): void {
    eventBus.subscribe("chat", () => { this.chatTimestamps.push(Date.now()); });
    eventBus.subscribe("gift", (ev) => {
      const e = ev as unknown as Record<string, unknown>;
      const dia = Number(e["diamondCount"] ?? 0) * Number(e["repeatCount"] ?? 1);
      if (dia > 0) this.giftEntries.push({ ts: Date.now(), diamonds: dia });
    });
    eventBus.subscribe("roomUser", (ev) => {
      const e = ev as unknown as Record<string, unknown>;
      this.viewerCount = Number(e["viewerCount"] ?? this.viewerCount);
    });

    tikLiveService.onStatus((status) => {
      if (status === "connected") {
        this.reset();
        if (!this.tickTimer) this.tickTimer = setInterval(() => this.tick(), 5_000);
      } else if (status === "disconnected" || status === "error" || status === "idle") {
        if (this.tickTimer) { clearInterval(this.tickTimer); this.tickTimer = null; }
      }
    });
  }

  private reset(): void {
    this.chatTimestamps.length = 0;
    this.giftEntries.length = 0;
    this.history.length = 0;
    this.viewerCount = 0;
    this.lastSuggestionAt = 0;
  }

  private prune(now: number): void {
    const cutoff = now - WINDOW_MS;
    while (this.chatTimestamps.length > 0 && this.chatTimestamps[0] < cutoff) this.chatTimestamps.shift();
    while (this.giftEntries.length > 0 && this.giftEntries[0].ts < cutoff) this.giftEntries.shift();
  }

  private computeScore(chatPerMin: number, diamondPerMin: number, viewers: number): number {
    // 가중치: 채팅 30% + 다이아 50% + 시청자 변화 20%
    // 정규화: 채팅 100/min → 100점, 다이아 1000/min → 100점, 시청자 1000명 → 100점
    const chatScore = Math.min(100, (chatPerMin / 100) * 100);
    const diaScore = Math.min(100, (diamondPerMin / 1000) * 100);
    const viewerScore = Math.min(100, (viewers / 1000) * 100);
    const raw = chatScore * 0.3 + diaScore * 0.5 + viewerScore * 0.2;
    return Math.round(raw);
  }

  private tick(): void {
    const now = Date.now();
    this.prune(now);
    const chatPerMin = this.chatTimestamps.length;
    const diamondPerMin = this.giftEntries.reduce((s, g) => s + g.diamonds, 0);
    const score = this.computeScore(chatPerMin, diamondPerMin, this.viewerCount);
    const sample: ScoreSample = { ts: now, score, chatPerMin, diamondPerMin, viewers: this.viewerCount };
    this.history.push(sample);
    while (this.history.length > HISTORY_MAX) this.history.shift();

    for (const h of this.handlers) { try { h(sample); } catch {} }

    // 자동 추천 — 점수 급락 감지 (최근 5분 평균 vs 직전 3분 평균)
    if (this.history.length >= 8 && now - this.lastSuggestionAt > 90_000) {
      const recent5 = this.history.slice(-5).reduce((s, h) => s + h.score, 0) / 5;
      const recent3 = this.history.slice(-3).reduce((s, h) => s + h.score, 0) / 3;
      const drop = recent5 - recent3;
      if (drop >= 15 && recent3 < 40) {
        this.lastSuggestionAt = now;
        const msg = { type: "drop" as const, score: Math.round(recent3), message: "흥미도 하락 중 — PK 콜 / 미션 / 이벤트 시작 타이밍" };
        for (const h of this.suggestionHandlers) { try { h(msg); } catch {} }
      } else if (recent3 >= 75 && recent3 - recent5 >= 10) {
        this.lastSuggestionAt = now;
        const msg = { type: "peak" as const, score: Math.round(recent3), message: "흥미도 피크 — 광고/대형 공지 / 큰 후원 호소 타이밍" };
        for (const h of this.suggestionHandlers) { try { h(msg); } catch {} }
      }
    }
  }

  onSample(handler: (s: ScoreSample) => void): () => void {
    this.handlers.push(handler);
    return () => { this.handlers = this.handlers.filter((h) => h !== handler); };
  }

  onSuggestion(handler: (s: { type: "drop" | "peak"; score: number; message: string }) => void): () => void {
    this.suggestionHandlers.push(handler);
    return () => { this.suggestionHandlers = this.suggestionHandlers.filter((h) => h !== handler); };
  }

  getSnapshot(): { current: ScoreSample | null; history: ScoreSample[] } {
    return {
      current: this.history[this.history.length - 1] ?? null,
      history: [...this.history],
    };
  }
}

export const interestScoreService = new InterestScoreService();

// 외부에서 한 번만 호출하는 부트스트랩
export function startInterestScore(): void {
  interestScoreService.start();
  console.log("[interest-score] started");
}

// 외부에서 미사용 import 경고 방지
void function () {
  const _: TikkeEvent | null = null;
  return _;
};
