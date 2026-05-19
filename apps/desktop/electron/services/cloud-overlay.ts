import type { TikkeEvent } from "@tikke/shared";
import type { OverlayMessage } from "./overlay-server";
import { getSetting, setSetting } from "./settings";
import { getDb } from "./db";

const WORKER_URL = "https://api.tikke.kr";

function randomKey(): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

class CloudOverlayService {
  private roomKey: string | null = null;

  /** Call after DB is initialized to restore persisted room key. */
  init(): void {
    const saved = getSetting("cloudOverlayRoomKey");
    if (saved) this.roomKey = saved;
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

  getUrls(): Record<string, string> {
    const key = this.getOrCreateRoomKey();
    const base = `${WORKER_URL}/overlay`;
    return {
      "채팅":      `${base}/chat?room=${key}`,
      "선물":      `${base}/gift?room=${key}`,
      "자막 롤":   `${base}/marquee?room=${key}`,
      "영상":      `${base}/video?room=${key}`,
      "불꽃":      `${base}/fireworks?room=${key}`,
      "번역 자막": `${base}/translation?room=${key}`,
      "dB 측정기": `${base}/dbmeter?room=${key}`,
      "메뉴판":    `${base}/menu-board?room=${key}`,
      "타이머":    `${base}/timer?room=${key}`,
      "TOP GIFT":  `${base}/top-gift?room=${key}`,
      "TOP GIFT 카드": `${base}/top-gift-card?room=${key}`,
      "벌칙 머신": `${base}/roulette?room=${key}`,
      "코인 항아리":  `${base}/coinjar?room=${key}`,
      "탄성 항아리":  `${base}/coinjar-bounce?room=${key}`,
      "네온 항아리":  `${base}/coinjar-neon?room=${key}`,
      "루프 항아리":  `${base}/coinjar-loop?room=${key}`,
      "폭발 항아리":  `${base}/coinjar-explode?room=${key}`,
      "시험관":       `${base}/coinjar-tube?room=${key}`,
      "가마솥":       `${base}/coinjar-cauldron?room=${key}`,
      "보물 상자":    `${base}/coinjar-chest?room=${key}`,
      "깔때기":       `${base}/coinjar-funnel?room=${key}`,
      "저금통":       `${base}/coinjar-piggy?room=${key}`,
    };
  }

  async broadcast(event: TikkeEvent): Promise<void> {
    await this._post([event]);
  }

  async broadcastMessage(msg: OverlayMessage): Promise<void> {
    await this._post([msg]);
  }

  private async _post(events: unknown[]): Promise<void> {
    if (!this.roomKey) return;
    try {
      await fetch(`${WORKER_URL}/overlay/rooms/${this.roomKey}/broadcast`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ events }),
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      // silent — cloud overlay is best-effort
    }
  }
}

export const cloudOverlayService = new CloudOverlayService();
