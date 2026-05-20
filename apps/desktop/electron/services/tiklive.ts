import { WebcastPushConnection } from "tiktok-live-connector";
import type { TikkeEvent } from "@tikke/shared";
import { normalizeEvent } from "./tiklive-normalizer";
import { collectUser, resetSession } from "./league-collector";
import { startSession, endSession, recordGift, recordLike, recordViewers } from "./session-tracker";

function mapTikLiveError(msg: string): string {
  if (msg.includes("Missing cursor")) return "현재 라이브 중인 방송이 없습니다. 라이브 중인 아이디를 입력하세요.";
  if (msg.includes("sessionId") || msg.includes("websocket upgrade")) return "TikTok Session ID가 필요합니다. 연결 페이지에서 sessionid 쿠키 값을 입력하세요.";
  if (msg.includes("ENOTFOUND") || msg.includes("getaddrinfo")) return "네트워크 연결을 확인하세요.";
  if (msg.includes("not found") || msg.includes("404")) return "존재하지 않는 아이디입니다.";
  if (msg.includes("timed out") || msg.includes("timeout")) return "연결 시간이 초과되었습니다. 다시 시도하세요.";
  if (msg.includes("rate limit") || msg.includes("429")) return "요청이 너무 많습니다. 잠시 후 다시 시도하세요.";
  return msg;
}

// TikTok API가 서명 없이는 cursor를 반환하지 않음 — 서명 프로바이더 활성화 필요

export type TikLiveStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

type StatusHandler = (status: TikLiveStatus, error?: string) => void;
type EventHandler = (event: TikkeEvent) => void;
type GiftImagesHandler = (map: Record<number, string>) => void;

const LIVE_EVENTS = [
  "chat", "gift", "like", "member", "follow",
  "share", "subscribe", "roomUser", "streamEnd",
];

class TikLiveService {
  private connection: WebcastPushConnection | null = null;
  private statusHandlers: StatusHandler[] = [];
  private eventHandlers: EventHandler[] = [];
  private giftImagesHandlers: GiftImagesHandler[] = [];
  private currentStatus: TikLiveStatus = "idle";
  private connectedUsername: string | null = null;
  private giftImageCache: Record<number, string> = {};

  getStatus(): TikLiveStatus {
    return this.currentStatus;
  }

  updateGiftImageCache(map: Record<number, string>): void {
    this.giftImageCache = { ...this.giftImageCache, ...map };
  }

  getUsername(): string | null {
    return this.connectedUsername;
  }

  onStatus(handler: StatusHandler): () => void {
    this.statusHandlers.push(handler);
    return () => {
      this.statusHandlers = this.statusHandlers.filter((h) => h !== handler);
    };
  }

  onEvent(handler: EventHandler): () => void {
    this.eventHandlers.push(handler);
    return () => {
      this.eventHandlers = this.eventHandlers.filter((h) => h !== handler);
    };
  }

  onGiftImages(handler: GiftImagesHandler): () => void {
    this.giftImagesHandlers.push(handler);
    return () => {
      this.giftImagesHandlers = this.giftImagesHandlers.filter((h) => h !== handler);
    };
  }

  private setStatus(status: TikLiveStatus, error?: string): void {
    this.currentStatus = status;
    for (const h of this.statusHandlers) {
      try { h(status, error); } catch {}
    }
  }

  private emitEvent(event: TikkeEvent): void {
    for (const h of this.eventHandlers) {
      try { h(event); } catch {}
    }
  }

  async connect(username: string, sessionId?: string): Promise<void> {
    if (this.connection) {
      await this.disconnect();
    }

    const clean = username.replace(/^@/, "").trim();
    if (!clean) throw new Error("사용자 이름이 비어 있습니다.");

    this.connectedUsername = clean;
    this.setStatus("connecting");

    this.connection = new WebcastPushConnection(clean, {
      processInitialData: false,
      enableExtendedGiftInfo: true,
      enableWebsocketUpgrade: true,
      requestPollingIntervalMs: 2000,
      ...(sessionId ? { sessionId } : {}),
    } as Parameters<typeof WebcastPushConnection>[1]);

    for (const eventType of LIVE_EVENTS) {
      this.connection.on(eventType, (data: unknown) => {
        try {
          const event = normalizeEvent(eventType, data);
          if (event) {
            // gift 이벤트: 선물 브라우저 이미지 캐시로 URL 보완
            if (event.type === "gift") {
              const giftEv = event as typeof event & { giftId?: number; giftPictureUrl?: string };
              if ((!giftEv.giftPictureUrl) && giftEv.giftId && this.giftImageCache[giftEv.giftId]) {
                giftEv.giftPictureUrl = this.giftImageCache[giftEv.giftId];
              }
            }
            this.emitEvent(event);
          }
        } catch (err) {
          console.error(`[tiklive] normalize error (${eventType}):`, err);
        }
        // 이벤트 데이터 수집
        if (eventType === "gift") {
          const d = data as { uniqueId?: string; userId?: string; nickname?: string; giftId?: number; giftName?: string; repeatCount?: number; diamondCount?: number; isStreakEnd?: boolean };
          if (d?.uniqueId) void collectUser(d.uniqueId, d.userId, d.nickname);
          if (d?.uniqueId && d.isStreakEnd !== false) {
            recordGift(d.uniqueId ?? "", d.nickname ?? "", d.giftId ?? 0, d.giftName ?? "", d.repeatCount ?? 1, d.diamondCount ?? 0);
          }
        } else if (eventType === "like") {
          const d = data as { uniqueId?: string; userId?: string; nickname?: string; likeCount?: number };
          if (d?.uniqueId) void collectUser(d.uniqueId, d.userId, d.nickname);
          recordLike(d.likeCount ?? 1);
        } else if (eventType === "chat") {
          const d = data as { uniqueId?: string; userId?: string; nickname?: string };
          if (d?.uniqueId) void collectUser(d.uniqueId, d.userId, d.nickname);
        } else if (eventType === "roomUser") {
          const d = data as { viewerCount?: number };
          if (d?.viewerCount) recordViewers(d.viewerCount);
        }
      });
    }

    this.connection.on("disconnected", () => {
      this.connectedUsername = null;
      this.setStatus("disconnected");
      void endSession();
    });

    this.connection.on("error", (err: Error) => {
      console.error("[tiklive] error:", err);
      this.setStatus("error", err?.message ?? "알 수 없는 오류");
    });

    try {
      await this.connection.connect();
      this.setStatus("connected");
      void this.fetchAndEmitGiftImages();
      // 스트리머 리그 데이터 수집 + 세션 시작
      resetSession();
      void collectUser(clean);
      void startSession(clean);
    } catch (err) {
      this.connection = null;
      this.connectedUsername = null;
      const raw = err instanceof Error ? err.message : String(err);
      const msg = mapTikLiveError(raw);
      this.setStatus("error", msg);
      throw new Error(msg);
    }
  }

  private async fetchAndEmitGiftImages(): Promise<void> {
    if (!this.connection) return;
    try {
      const result = await (this.connection as unknown as { fetchAvailableGifts: () => Promise<unknown> }).fetchAvailableGifts();
      const list = Array.isArray(result) ? result : (result as { gifts?: unknown[] })?.gifts ?? [];
      const map: Record<number, string> = {};
      for (const g of list as Record<string, unknown>[]) {
        const id = Number(g.id ?? g.gift_id);
        const url = (g.image as { url_list?: string[] } | undefined)?.url_list?.[0]
          ?? g.giftPictureUrl as string | undefined
          ?? "";
        if (id && url) map[id] = url;
      }
      if (Object.keys(map).length > 0) {
        this.giftImageCache = { ...this.giftImageCache, ...map };
        for (const h of this.giftImagesHandlers) {
          try { h(map); } catch {}
        }
      }
    } catch (err) {
      console.error("[tiklive] fetchAvailableGifts error:", err);
    }
  }

  async disconnect(): Promise<void> {
    if (!this.connection) {
      this.setStatus("idle");
      return;
    }
    try {
      this.connection.disconnect();
    } catch {}
    this.connection = null;
    this.connectedUsername = null;
    this.setStatus("idle");
    void endSession();
  }
}

export const tikLiveService = new TikLiveService();
