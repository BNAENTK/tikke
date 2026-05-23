import { WebcastPushConnection } from "tiktok-live-connector";
import { app } from "electron";
import * as fs from "fs";
import * as path from "path";
import type { TikkeEvent } from "@tikke/shared";
import { normalizeEvent } from "./tiklive-normalizer";
import { collectUser, resetSession } from "./league-collector";
import { startSession, endSession, recordGift, recordLike, recordViewers } from "./session-tracker";
import { collectRankSnapshot } from "./rank-collector";

// ── 정적 선물 카탈로그 (gifts.json) — 라이브 fetch 실패/누락 보완 ───────────────

let _staticGiftCatalog: Record<number, string> | null = null;

function loadStaticGiftCatalog(): Record<number, string> {
  if (_staticGiftCatalog) return _staticGiftCatalog;
  const candidates = [
    path.join(app.getAppPath(), "public", "overlays", "gifts.json"),
    path.join(app.getAppPath(), "..", "public", "overlays", "gifts.json"),
    path.join(process.resourcesPath ?? "", "overlays", "gifts.json"),
  ];
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const raw = fs.readFileSync(p, "utf-8");
      const list = JSON.parse(raw) as { i?: number; img?: string }[];
      const map: Record<number, string> = {};
      for (const g of list) {
        if (typeof g.i === "number" && typeof g.img === "string" && g.img) {
          map[g.i] = g.img;
        }
      }
      _staticGiftCatalog = map;
      console.log(`[tiklive] gifts.json 로드: ${Object.keys(map).length}개 (${p})`);
      return map;
    } catch (e) {
      console.warn(`[tiklive] gifts.json 로드 실패 [${p}]:`, e);
    }
  }
  console.warn("[tiklive] gifts.json 없음 — 정적 카탈로그 fallback 비활성");
  _staticGiftCatalog = {};
  return _staticGiftCatalog;
}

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
  // 기본
  "chat", "gift", "like", "member", "follow",
  "share", "subscribe", "emote", "envelope",
  "questionNew", "liveIntro", "linkMicBattle", "linkMicArmies",
  "roomUser", "streamEnd",
  // v2.x 추가 이벤트 — 30+ 다이아 선물이 다른 이름으로 올 가능성
  "social", "barrage", "controlMessage", "hourlyRank", "goalUpdate",
  "roomMessage", "captionMessage", "imDelete", "inRoomBanner",
  "rankUpdate", "pollMessage", "rankText", "linkMicBattlePunishFinish",
  "linkMicBattleTask", "linkMicFanTicketMethod", "linkMicMethod",
  "unauthorizedMember", "oecLiveShopping", "msgDetect", "linkMessage",
  "roomVerify", "linkLayer", "roomPin", "superFan",
];

class TikLiveService {
  private connection: WebcastPushConnection | null = null;
  private statusHandlers: StatusHandler[] = [];
  private eventHandlers: EventHandler[] = [];
  private giftImagesHandlers: GiftImagesHandler[] = [];
  private currentStatus: TikLiveStatus = "idle";
  private connectedUsername: string | null = null;
  private giftImageCache: Record<number, string> = loadStaticGiftCatalog();
  private lastRoomId: string | null = null;
  private lastAnchorId: string | null = null;
  private targetIdc: string = "alisg";
  // streak dedup — groupId별 누적 repeat 추적 (TTL 60초)
  // streak end 안 오는 선물 케이스 대응 + 모든 subscriber 일관성
  private streakSeen: Map<string, { repeat: number; ts: number }> = new Map();
  private readonly STREAK_TTL_MS = 60_000;

  setTargetIdc(idc: string): void {
    this.targetIdc = idc;
  }

  getTargetIdc(): string {
    return this.targetIdc;
  }

  getStatus(): TikLiveStatus {
    return this.currentStatus;
  }

  updateGiftImageCache(map: Record<number, string>): void {
    this.giftImageCache = { ...this.giftImageCache, ...map };
  }

  getUsername(): string | null {
    return this.connectedUsername;
  }

  getLastRoomInfo(): { roomId: string; anchorId: string } | null {
    if (!this.lastRoomId || !this.lastAnchorId) return null;
    return { roomId: this.lastRoomId, anchorId: this.lastAnchorId };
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
      enableRequestPolling: true,
      requestPollingIntervalMs: 250,
      websocketHeaders: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36",
      },
      // tt-target-idc: 아시아 계정(중국/한국/일본)은 alisg(싱가포르), 미국/유럽은 useast1a
      ...(sessionId ? { sessionId, ttTargetIdc: this.targetIdc } : {}),
    } as Parameters<typeof WebcastPushConnection>[1]);

    for (const eventType of LIVE_EVENTS) {
      this.connection.on(eventType, (data: unknown) => {
        try {
          const event = normalizeEvent(eventType, data);
          if (event) {
            // gift 이벤트 처리: picture fallback + streak dedup
            if (event.type === "gift") {
              const giftEv = event as typeof event & {
                giftId?: number;
                giftPictureUrl?: string;
                giftName?: string;
                diamondCount?: number;
                repeatCount?: number;
                isStreakEnd?: boolean;
                groupId?: string;
                user?: { userId?: string; uniqueId?: string };
              };
              if ((!giftEv.giftPictureUrl) && giftEv.giftId && this.giftImageCache[giftEv.giftId]) {
                giftEv.giftPictureUrl = this.giftImageCache[giftEv.giftId];
              }

              // streak dedup — 모든 subscriber 일관성. streak end 안 오는 선물 대응.
              const userKey = giftEv.user?.userId || giftEv.user?.uniqueId || "anon";
              const streakKey = `${userKey}:${giftEv.groupId ?? giftEv.giftId ?? "?"}`;
              const now = Date.now();
              for (const [k, v] of this.streakSeen) {
                if (now - v.ts > this.STREAK_TTL_MS) this.streakSeen.delete(k);
              }
              const prev = this.streakSeen.get(streakKey);
              const newRepeat = giftEv.repeatCount ?? 1;
              let effectiveRepeat: number;
              if (prev) {
                effectiveRepeat = newRepeat - prev.repeat;
                if (effectiveRepeat <= 0) {
                  // 중복 이벤트(같은 streak 반복) — emit skip
                  console.log(`[gift] dup skip streak=${streakKey} repeat=${newRepeat} prev=${prev.repeat}`);
                  return;
                }
              } else {
                effectiveRepeat = newRepeat;
              }
              this.streakSeen.set(streakKey, { repeat: newRepeat, ts: now });

              // 모든 subscriber 같은 의미로 받도록 보정 — effective repeat + 항상 streak end true
              giftEv.repeatCount = effectiveRepeat;
              giftEv.isStreakEnd = true;

              console.log(
                `[gift] id=${giftEv.giftId} name=${giftEv.giftName} dia=${giftEv.diamondCount} ` +
                `repeat=${effectiveRepeat} pic=${giftEv.giftPictureUrl ? "O" : "X"}`
              );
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

    this.connection.on("error", (err: unknown) => {
      const info = (err as { info?: string })?.info ?? (err as Error)?.message ?? JSON.stringify(err) ?? "알 수 없는 오류";
      // 폴링 관련 에러는 WebSocket 연결 유지되면 무시
      if (info.includes("Missing cursor") || info.includes("fetch response")) {
        console.warn("[tiklive] polling error (무시):", info);
        return;
      }
      // fallback 메시지는 정보성 — 다음 소스로 자동 전환됨
      if (info.includes("falling back to") || info.includes("falling back")) {
        console.warn("[tiklive] fallback (무시):", info);
        return;
      }
      console.error("[tiklive] error event:", info, err);
      this.setStatus("error", info);
    });

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const connectResult: any = await this.connection.connect();
      const roomId = String(connectResult?.roomId ?? "");
      const ownerRaw = (connectResult?.roomInfo as Record<string,unknown>)?.owner as Record<string,unknown> ?? {};
      const ownerId = String(ownerRaw?.id_str ?? ownerRaw?.id ?? "");

      // ipc.ts에서 getLastRoomInfo()로 읽어 Worker KV 업데이트
      if (roomId && ownerId) {
        this.lastRoomId = roomId;
        this.lastAnchorId = ownerId;
      }

      this.setStatus("connected");
      void this.fetchAndEmitGiftImages();
      // 스트리머 리그 데이터 수집 + 세션 시작
      resetSession();
      void collectUser(clean);
      void startSession(clean);
      // 일간 랭킹 스냅샷 수집 (sessionId + roomId + ownerId 필요)
      if (sessionId && roomId && ownerId) {
        void collectRankSnapshot(sessionId, roomId, ownerId);
      }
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
