import type { TikkeEvent } from "@tikke/shared";
import type { OverlayMessage } from "./overlay-server";
import { getSetting, setSetting } from "./settings";
import { getDb } from "./db";

const WORKER_URL = "https://api.tikke.kr";

function randomKey(): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

type HealthStatus = "ok" | "degraded" | "down" | "idle";

class CloudOverlayService {
  private roomKey: string | null = null;
  private consecutiveFailures = 0;
  private lastSuccessAt = 0;
  private lastFailureAt = 0;
  private healthHandlers: Array<(h: { status: HealthStatus; lastSuccessAt: number; lastFailureAt: number; consecutiveFailures: number }) => void> = [];
  private batchQueue: unknown[] = [];
  private batchTimer: ReturnType<typeof setTimeout> | null = null;
  // timer_sync는 1초에 최신 1개만 — 200ms 틱이 분당 300건 만드는 것 방지
  private timerSyncThrottle: ReturnType<typeof setTimeout> | null = null;
  private timerSyncPending: unknown[] = [];

  /** Call after DB is initialized to restore persisted room key. */
  init(): void {
    const saved = getSetting("cloudOverlayRoomKey");
    if (saved) this.roomKey = saved;
  }

  onHealthChange(handler: (h: { status: HealthStatus; lastSuccessAt: number; lastFailureAt: number; consecutiveFailures: number }) => void): () => void {
    this.healthHandlers.push(handler);
    return () => { this.healthHandlers = this.healthHandlers.filter((h) => h !== handler); };
  }

  getHealth(): { status: HealthStatus; lastSuccessAt: number; lastFailureAt: number; consecutiveFailures: number } {
    let status: HealthStatus;
    if (this.lastSuccessAt === 0 && this.lastFailureAt === 0) status = "idle";
    else if (this.consecutiveFailures >= 5) status = "down";
    else if (this.consecutiveFailures >= 2) status = "degraded";
    else status = "ok";
    return {
      status,
      lastSuccessAt: this.lastSuccessAt,
      lastFailureAt: this.lastFailureAt,
      consecutiveFailures: this.consecutiveFailures,
    };
  }

  private emitHealthChange(): void {
    const h = this.getHealth();
    for (const fn of this.healthHandlers) {
      try { fn(h); } catch {}
    }
  }

  getOrCreateRoomKey(): string {
    if (!this.roomKey) {
      this.roomKey = randomKey();
      setSetting("cloudOverlayRoomKey", this.roomKey);
      getDb().persistNow();
    }
    return this.roomKey;
  }

  setRoomKey(key: string): void {
    this.roomKey = key;
    setSetting("cloudOverlayRoomKey", key);
  }

  getRoomKey(): string {
    return this.getOrCreateRoomKey();
  }

  // 자막 폰트 설정 → URL 쿼리 (미설정이면 빈 문자열)
  private captionFontQuery(): string {
    const p = new URLSearchParams();
    const latin = String(getSetting("fontCaptionLatin") ?? "").trim();
    const korean = String(getSetting("fontCaptionKorean") ?? "").trim();
    if (latin) p.set("fontLatin", latin);
    if (korean) p.set("fontKorean", korean);
    const qs = p.toString();
    return qs ? `&${qs}` : "";
  }

  getUrls(): Record<string, string> {
    const key = this.getOrCreateRoomKey();
    const base = `${WORKER_URL}/overlay`;
    return {
      "채팅":      `${base}/chat?room=${key}`,
      "선물":      `${base}/gift?room=${key}`,
      "자막 롤":   `${base}/marquee?room=${key}`,
      "영상":      `${base}/video?room=${key}`,
      "불꽃":      `${base}/fireworks?room=${key}`,
      // 폰트는 새로 여는 창이 처음부터 맞게 뜨도록 URL에 싣는다 (변경 시엔 translation_config로도 push)
      "번역 자막": `${base}/translation?room=${key}${this.captionFontQuery()}`,
      "dB 측정기": `${base}/dbmeter?room=${key}`,
      "메뉴판":    `${base}/menu-board?room=${key}`,
      "유튜브 신청곡":       `${base}/song-request?room=${key}`,
      "타이머":              `${base}/timer?room=${key}`,
      "타이머 카운트다운":  `${base}/timer?room=${key}&mode=countdown`,
      "타이머 카운트업":    `${base}/timer?room=${key}&mode=countup`,
      "TOP GIFT":  `${base}/top-gift-ani?room=${key}`,
      "시맨틀 게임": `${base}/semantle?room=${key}`,
      "사과게임":    `${base}/fruit-box?room=${key}`,
      "미니게임 대전": `${base}/minigame-versus?room=${key}`,
      "초성퀴즈":    `${base}/choseong-quiz?room=${key}`,
      "그림 퀴즈":   `${base}/draw-quiz?room=${key}`,
      "벌칙 머신": `${base}/roulette?room=${key}`,
      "코인 항아리":  `${base}/coinjar?room=${key}`,
      "탄성 항아리":  `${base}/coinjar-bounce?room=${key}`,
      "네온 항아리":   `${base}/coinjar-neon?room=${key}`,
      "루프 항아리":  `${base}/coinjar-loop?room=${key}`,
      "폭발 항아리":  `${base}/coinjar-explode?room=${key}`,
      "시험관":       `${base}/coinjar-tube?room=${key}`,
      "깔때기":       `${base}/coinjar-funnel?room=${key}`,
      "블록 스트림":   `${base}/block-stream?room=${key}`,
      "목표 달성 바":      `${base}/goal-bar?room=${key}`,
      "빅 스펜더":         `${base}/big-spender?room=${key}`,
      "환영 배너":         `${base}/welcome-banner?room=${key}`,
      "선물 회오리":       `${base}/gift-tornado?room=${key}`,
      "카메라 프레임":     `${base}/cam-frame?room=${key}`,
      "이모지 비":         `${base}/emoji-rain?room=${key}`,
      "응원봉 라이트":     `${base}/light-stick?room=${key}`,
      "선물 추첨":         `${base}/gift-raffle?room=${key}`,
      "판추 배너":         `${base}/fan-alert?room=${key}`,
      "레벨업 상패":       `${base}/level-plaque?room=${key}&inst=1`,
      "레벨업 상패 카드":  `${base}/level-card?room=${key}&inst=1`,
      "레벨업 표시":       `${base}/level-up-bar?room=${key}&inst=1`,
      "좋아요 마일스톤":   `${base}/like-milestone?room=${key}`,
      "톱 라이커":         `${base}/top-liker?room=${key}`,
      "상호작용 슬라이더": `${base}/interaction-carousel?room=${key}`,
      "전광판":            `${base}/led-board?room=${key}`,
      "엔딩 크레딧":       `${base}/ending-credits?room=${key}`,
      "후원 빙고":         `${base}/bingo?room=${key}`,
      "스코어보드":        `${base}/scoreboard?room=${key}`,
      "아바타 채팅":       `${base}/avatar-chat?room=${key}`,
      "통합 채팅":         `${base}/unified-chat?room=${key}`,
      "통합 포인트 게이지": `${base}/point-gauge?room=${key}`,
      "GIF 1":             `${base}/giphy?room=${key}&slot=1`,
      "GIF 2":             `${base}/giphy?room=${key}&slot=2`,
      "GIF 3":             `${base}/giphy?room=${key}&slot=3`,
      "GIF 4":             `${base}/giphy?room=${key}&slot=4`,
      "GIF 5":             `${base}/giphy?room=${key}&slot=5`,
    };
  }

  async broadcast(event: TikkeEvent): Promise<void> {
    this._enqueue(event);
  }

  async broadcastMessage(msg: OverlayMessage): Promise<void> {
    this._enqueue(msg);
  }

  // 100ms 디바운스 배치 — 짧은 시간 내 이벤트 묶어서 1회 전송
  // timer_sync는 별도 1초 스로틀 (200ms 틱 → 분당 300건 방지)
  private _enqueue(item: unknown): void {
    const type = (item as { type?: string })?.type;
    if (type === "timer_sync") {
      this.timerSyncPending.push(item);
      if (!this.timerSyncThrottle) {
        this.timerSyncThrottle = setTimeout(() => {
          this.timerSyncThrottle = null;
          const batch = this.timerSyncPending.splice(0);
          if (batch.length > 0) void this._post(batch);
        }, 1000);
      }
      return;
    }
    this.batchQueue.push(item);
    if (!this.batchTimer) {
      this.batchTimer = setTimeout(() => {
        this.batchTimer = null;
        const batch = this.batchQueue.splice(0);
        if (batch.length > 0) void this._post(batch);
      }, 100);
    }
  }

  private async _post(events: unknown[]): Promise<void> {
    if (!this.roomKey) return;
    const prevStatus = this.getHealth().status;
    // 재시도 — exponential backoff (300ms / 800ms / 2000ms)
    const delays = [0, 300, 800];
    let lastErr: unknown = null;
    for (let i = 0; i < delays.length; i++) {
      if (delays[i] > 0) await new Promise((r) => setTimeout(r, delays[i]));
      try {
        const res = await fetch(`${WORKER_URL}/overlay/rooms/${this.roomKey}/broadcast`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ events }),
          signal: AbortSignal.timeout(3000),
        });
        if (res.ok) {
          this.consecutiveFailures = 0;
          this.lastSuccessAt = Date.now();
          if (prevStatus !== "ok" && prevStatus !== "idle") this.emitHealthChange();
          return;
        }
        lastErr = `HTTP ${res.status}`;
      } catch (e) {
        lastErr = e;
      }
    }
    this.consecutiveFailures++;
    this.lastFailureAt = Date.now();
    const newStatus = this.getHealth().status;
    if (newStatus !== prevStatus) this.emitHealthChange();
    if (this.consecutiveFailures === 1 || this.consecutiveFailures % 10 === 0) {
      console.warn(`[cloud-overlay] broadcast failed (${this.consecutiveFailures} consecutive):`, lastErr);
    }
  }
}

export const cloudOverlayService = new CloudOverlayService();
