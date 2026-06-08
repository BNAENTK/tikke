import { WebcastPushConnection } from "tiktok-live-connector";
import * as TikTokLiveConnector from "tiktok-live-connector";
import { app } from "electron";
import * as fs from "fs";
import * as path from "path";
import type { TikkeEvent } from "@tikke/shared";
import { normalizeEvent } from "./tiklive-normalizer";
import { collectUser, resetSession } from "./league-collector";
import { startSession, endSession, recordGift, recordLike, recordViewers } from "./session-tracker";
import { collectRankSnapshot } from "./rank-collector";
import { collectLeagueCutoff } from "./league-cutoff-collector";
import { fetchGiftGallery, type GalleryFetchResult } from "./gift-gallery-fetcher";
import { getSetting, setSetting } from "./settings";
import { addPkOpponent } from "./room-observer";
import { overlayServer } from "./overlay-server";
import { cloudOverlayService } from "./cloud-overlay";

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

// ── 선물 effect asset 캐시 (라이브에서 받은 zip/video URL 영구 저장) ───────────

type GiftAssetCache = Record<number, { name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number }>;
let _giftAssetCache: GiftAssetCache | null = null;

function giftAssetCachePath(): string {
  return path.join(app.getPath("userData"), "gift-asset-cache.json");
}

function loadGiftAssetCache(): GiftAssetCache {
  if (_giftAssetCache) return _giftAssetCache;
  try {
    const p = giftAssetCachePath();
    if (fs.existsSync(p)) {
      _giftAssetCache = JSON.parse(fs.readFileSync(p, "utf-8")) as GiftAssetCache;
      console.log(`[tiklive] gift asset cache 로드: ${Object.keys(_giftAssetCache).length}개`);
      return _giftAssetCache;
    }
  } catch (e) { console.warn("[tiklive] gift asset cache 로드 실패:", e); }
  _giftAssetCache = {};
  return _giftAssetCache;
}

let _saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveGiftAssetCache(cache: GiftAssetCache): void {
  if (_saveTimer) clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(giftAssetCachePath(), JSON.stringify(cache, null, 2));
    } catch (e) { console.warn("[tiklive] gift asset cache 저장 실패:", e); }
  }, 2000);
}

function mapTikLiveError(msg: string): string {
  if (msg.includes("Missing cursor")) return "현재 라이브 중인 방송이 없습니다. 라이브 중인 아이디를 입력하세요.";
  if (msg.includes("sessionId") || msg.includes("websocket upgrade")) return "TikTok Session ID가 필요합니다. 연결 페이지에서 sessionid 쿠키 값을 입력하세요.";
  if (msg.includes("ENOTFOUND") || msg.includes("getaddrinfo")) return "네트워크 연결을 확인하세요.";
  if (msg.includes("not found") || msg.includes("404")) return "존재하지 않는 아이디입니다.";
  if (msg.includes("timed out") || msg.includes("timeout")) return "연결 시간이 초과되었습니다. 다시 시도하세요.";
  if (msg.includes("rate limit") || msg.includes("429")) return "요청이 너무 많습니다. 잠시 후 다시 시도하세요.";
  if (msg.includes("sign server") || msg.includes("socket disconnected before secure TLS")) return "TikTok 서명 서버 연결 실패. 방화벽/보안 프로그램이 연결을 차단하고 있습니다. VPN을 끄거나 보안 소프트웨어 설정을 확인하세요.";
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
  private giftAssetUpdatedHandlers: Array<(asset: { giftId: number; name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number; isNew: boolean }) => void> = [];
  private currentStatus: TikLiveStatus = "idle";
  private connectedUsername: string | null = null;
  private giftImageCache: Record<number, string> = loadStaticGiftCatalog();
  private giftEffectCache: Record<number, { animated?: string; panel?: string; goldEffect?: string }> = {};
  private giftAssetCache: Record<number, { name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number }> = loadGiftAssetCache();
  private giftStructLogged = false;
  private giftEventRawLogged = false;
  // 멤버 레벨업 감지 진단 — member 이벤트 raw 1회 로그 (badge에 팬클럽 레벨 있는지 확인용)
  private memberRawLogged = false;
  private giftHeavyLogged = new Set<number>();
  // 팀멤버(팬클럽) 레벨 캐시 — rawData의 WebcastChatMessage 원본을 직접 디코딩해 user.fansClub.data.level 보관.
  // legacy simplify가 user.fansClub을 버려서 chat 이벤트엔 없음. 여기서 뽑아 chat 이벤트에 주입 → TTS 팀멤버 필터용.
  private fansClubLevels = new Map<string, { level: number; ts: number }>();
  private lastRoomId: string | null = null;
  private lastAnchorId: string | null = null;
  private leagueCutoffTimer: ReturnType<typeof setInterval> | null = null;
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

  /** 라이브에서 캡처된 선물 effect asset 목록 (picker용) — 99다 이상 + URL 있는 것만 */
  listCachedGiftAssets(): Array<{ giftId: number; name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number }> {
    return Object.entries(this.giftAssetCache)
      .map(([k, v]) => ({ giftId: Number(k), ...v }))
      .filter((g) => g.diamond >= 99 && g.videoUrl)
      .sort((a, b) => b.diamond - a.diamond);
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

  onGiftAssetUpdated(handler: (asset: { giftId: number; name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number; isNew: boolean }) => void): () => void {
    this.giftAssetUpdatedHandlers.push(handler);
    return () => {
      this.giftAssetUpdatedHandlers = this.giftAssetUpdatedHandlers.filter((h) => h !== handler);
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

  // PK 배틀(linkMicBattle) 상대 자동 감지 → room-observer 등록.
  // anchorInfo 맵 각 항목의 user.displayId(=uniqueId)에서 내 아이디 제외한 나머지 = PK 상대.
  private handlePkBattle(data: unknown): void {
    try {
      const anchorInfo = (data as { anchorInfo?: Record<string, { user?: { displayId?: string; nickName?: string } }> })?.anchorInfo;
      if (!anchorInfo || typeof anchorInfo !== "object") return;
      const self = (this.connectedUsername ?? "").toLowerCase();
      for (const entry of Object.values(anchorInfo)) {
        const u = entry?.user;
        const displayId = (u?.displayId ?? "").trim();
        if (!displayId) continue;
        if (displayId.toLowerCase() === self) continue; // 자기 자신 제외
        addPkOpponent(displayId, u?.nickName);
      }
    } catch (e) {
      console.warn("[tiklive] PK 상대 감지 실패:", String(e).slice(0, 100));
    }
  }

  // 멤버(팬클럽) 레벨업 → 판추 배너(fan-alert) 오버레이로 직접 브로드캐스트.
  // 출처: WebcastBarrageMessage(subType='fans_upgrade'). 룰/사운드 의미 없어 EventBus 거치지 않고 top-gift처럼 직접 push.
  private handleBarrage(type: string, data: unknown): void {
    if (type !== "WebcastBarrageMessage" || !data || typeof data !== "object") return;
    const d = data as {
      subType?: string;
      fansLevelParam?: { currentGrade?: number };
      userGradeParam?: { currentGrade?: number };
      commonBarrageContent?: { piecesList?: Array<{ userValue?: { user?: { nickname?: string } } }> };
      user?: { nickname?: string };
    };
    // 라이브 필드 경로 검증용 로그 (레벨/팬 관련 barrage만 — 전체 barrage 스팸 방지)
    if (d.subType && /fan|level|upgrade/i.test(d.subType)) {
      console.log("[barrage-fields]", JSON.stringify(d).slice(0, 2000));
    }
    const nickname =
      d.commonBarrageContent?.piecesList?.[0]?.userValue?.user?.nickname ||
      d.user?.nickname || "";
    // 멤버(팬클럽) 레벨업 — 일반 시청자는 subType='fans_upgrade', 슈퍼팬 가입자는 다른 subType(슈퍼팬 계열)로 와서
    // subType 화이트리스트로 거르면 슈퍼팬 팀멤버 레벨업이 누락됨 → fansLevelParam.currentGrade 존재로 판별.
    const fansLevel = Number(d.fansLevelParam?.currentGrade ?? 0);
    if (fansLevel) {
      const msg = { type: "fan_levelup" as const, payload: { nickname, level: fansLevel } };
      overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]);
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
      return;
    }
    // 후원 레벨업 — 시청자 후원 등급 상승(subType='user_level_upgrade', userGradeParam.currentGrade).
    if (d.subType === "user_level_upgrade") {
      const grade = Number(d.userGradeParam?.currentGrade ?? 0);
      if (!grade) return;
      const msg = { type: "sub_levelup" as const, payload: { nickname, level: grade } };
      overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]);
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
    }
  }

  // rawData(원본 protobuf 바이트)에서 WebcastChatMessage를 직접 디코딩 → user.fansClub.data.level 캐시.
  // legacy 연결의 simplify가 user.fansClub을 버리므로 여기서만 얻을 수 있음. chat 이벤트에 주입해 TTS 팀멤버 Min Level에 사용.
  private cacheFansClubLevel(type: string, payload: unknown): void {
    if (type !== "WebcastChatMessage" || !(payload instanceof Uint8Array)) return;
    const codec = (TikTokLiveConnector as { WebcastChatMessage?: { decode(b: Uint8Array): unknown } }).WebcastChatMessage;
    if (!codec) return;
    try {
      const decoded = codec.decode(payload) as {
        user?: { userId?: unknown; badges?: Array<{ badgeScene?: number; logExtra?: { level?: string } }> };
      };
      const u = decoded.user;
      if (!u) return;
      const uid = String(u.userId ?? "");
      const badges = Array.isArray(u.badges) ? u.badges : [];
      // 팀멤버(Fans) 배지 = badgeScene 10. 레벨은 logExtra.level(문자열). (connector mapBadges가 badgeSceneType/privilegeLogExtra로 잘못 찾아 0이던 값)
      const fansBadge = badges.find((b) => Number(b?.badgeScene) === 10);
      const level = parseInt(String(fansBadge?.logExtra?.level ?? "0"), 10) || 0;
      if (uid && level > 0) this.fansClubLevels.set(uid, { level, ts: Date.now() });
      if (this.fansClubLevels.size > 3000) {
        const cutoff = Date.now() - 10 * 60 * 1000;
        for (const [k, v] of this.fansClubLevels) if (v.ts < cutoff) this.fansClubLevels.delete(k);
      }
    } catch { /* decode 실패 무시 */ }
  }

  async connect(username: string, sessionId?: string): Promise<void> {
    if (this.connection) {
      await this.disconnect();
    }

    const clean = username.replace(/^@/, "").trim();
    if (!clean) throw new Error("사용자 이름이 비어 있습니다.");

    this.connectedUsername = clean;
    this.setStatus("connecting");

    const buildOptions = (extendedGiftInfo: boolean) => ({
      processInitialData: false,
      enableExtendedGiftInfo: extendedGiftInfo,
      enableWebsocketUpgrade: true,
      enableRequestPolling: true,
      requestPollingIntervalMs: 250,
      websocketHeaders: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36",
      },
      // tt-target-idc: 아시아 계정(중국/한국/일본)은 alisg(싱가포르), 미국/유럽은 useast1a
      ...(sessionId ? { sessionId, ttTargetIdc: this.targetIdc } : {}),
    });

    // 이전에 extended gift info가 403났던 환경이면 처음부터 끄고 연결 → 403 재연결(두 번 연결) 생략 → 빠름.
    const extendedGiftEnabled = !getSetting("tiktokExtendedGiftFailed");
    this.connection = new WebcastPushConnection(clean, buildOptions(extendedGiftEnabled) as unknown as ConstructorParameters<typeof WebcastPushConnection>[1]);

    const makeEventHandler = (eventType: typeof LIVE_EVENTS[number]) => (data: unknown) => {
      try {
          // 멤버 레벨업 감지용 — member 이벤트 raw 1회 로그 (badge에 팬클럽 레벨 필드 있는지 확인)
          if (eventType === "member" && !this.memberRawLogged) {
            this.memberRawLogged = true;
            const d = data as Record<string, unknown>;
            const u = d.user as Record<string, unknown> | undefined;
            console.log("[member-raw] top keys:", Object.keys(d).join(","));
            console.log("[member-raw] user.badges:", JSON.stringify(u?.badges ?? d.userBadges ?? "none").slice(0, 1500));
            console.log("[member-raw] full:", JSON.stringify(d).slice(0, 2000));
          }
          // 고가(≥50다이아) gift 이벤트 raw 구조 로그 — giftId별 1회
          if (eventType === "gift") {
            const d = data as Record<string, unknown>;
            const dia = Number(d.diamondCount ?? 0);
            const gid = Number(d.giftId ?? 0);
            if (dia >= 50 && gid && !this.giftHeavyLogged.has(gid)) {
              this.giftHeavyLogged.add(gid);
              console.log(`[gift-event-HEAVY] dia=${dia} id=${gid} name=${d.giftName}`);
              console.log(`[gift-fields] giftImage:`, JSON.stringify(d.giftImage));
              console.log(`[gift-fields] previewImage:`, JSON.stringify(d.previewImage));
              console.log(`[gift-fields] giftPanelBanner:`, JSON.stringify(d.giftPanelBanner));
              console.log(`[gift-fields] goldEffect:`, JSON.stringify(d.goldEffect), `primaryEffectId:`, JSON.stringify(d.primaryEffectId));
              console.log(`[gift-fields] extendedGiftInfo:`, JSON.stringify(d.extendedGiftInfo)?.slice(0, 4000));
              console.log(`[gift-fields] flyingMicResources:`, JSON.stringify(d.flyingMicResources)?.slice(0, 1500));
              console.log(`[gift-fields] flyingMicResourcesV2:`, JSON.stringify(d.flyingMicResourcesV2)?.slice(0, 1500));
              console.log(`[gift-fields] asset:`, JSON.stringify(d.asset)?.slice(0, 1500));
              console.log(`[gift-fields] gift (raw):`, JSON.stringify(d.gift)?.slice(0, 1000));
            }
          }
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
              // 확장 이펙트 캐시 attach
              if (giftEv.giftId && this.giftEffectCache[giftEv.giftId]) {
                const fx = this.giftEffectCache[giftEv.giftId];
                const ge = giftEv as typeof giftEv & { giftAnimatedUrl?: string; giftPanelUrl?: string; giftGoldEffect?: string };
                if (!ge.giftAnimatedUrl && fx.animated) ge.giftAnimatedUrl = fx.animated;
                if (!ge.giftPanelUrl && fx.panel) ge.giftPanelUrl = fx.panel;
                if (!ge.giftGoldEffect && fx.goldEffect) ge.giftGoldEffect = fx.goldEffect;
              }
              // asset 캐시 영구 저장 — 99다이아 이상 + 표준 video URL (480p 등) 있는 선물만
              // zip-only는 AmazingFeature 3D AR일 확률 높아서 스킵
              const ge2 = giftEv as typeof giftEv & { giftEffectZipUrl?: string; giftEffectVideoUrl?: string };
              if (giftEv.giftId && (giftEv.diamondCount ?? 0) >= 99 && ge2.giftEffectVideoUrl) {
                const existing = this.giftAssetCache[giftEv.giftId];
                const isNew = !existing;
                this.giftAssetCache[giftEv.giftId] = {
                  name: giftEv.giftName ?? existing?.name ?? `gift_${giftEv.giftId}`,
                  diamond: giftEv.diamondCount ?? existing?.diamond ?? 0,
                  picUrl: giftEv.giftPictureUrl ?? existing?.picUrl,
                  zipUrl: ge2.giftEffectZipUrl ?? existing?.zipUrl,
                  videoUrl: ge2.giftEffectVideoUrl ?? existing?.videoUrl,
                  capturedAt: Date.now(),
                };
                saveGiftAssetCache(this.giftAssetCache);
                // R1: 라이브 업데이트 — 핸들러 발화
                const asset = { giftId: giftEv.giftId, ...this.giftAssetCache[giftEv.giftId], isNew };
                for (const h of this.giftAssetUpdatedHandlers) {
                  try { h(asset); } catch {}
                }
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
            // 팀멤버(팬클럽) 레벨 주입 — rawData 디코딩 캐시에서 (legacy가 버린 값 복원)
            if (event.type === "chat") {
              const uid = String(event.user?.userId ?? "");
              const cached = uid ? this.fansClubLevels.get(uid) : undefined;
              if (cached && cached.level > 0) {
                (event as { raw?: Record<string, unknown> }).raw = {
                  ...((event as { raw?: Record<string, unknown> }).raw ?? {}),
                  teamMemberLevel: cached.level,
                };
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
    };

    const disconnectedHandler = () => {
      this.connectedUsername = null;
      this.setStatus("disconnected");
      void endSession();
    };

    const errorHandler = (err: unknown) => {
      const info = (err as { info?: string })?.info ?? (err as Error)?.message ?? JSON.stringify(err) ?? "알 수 없는 오류";
      if (info.includes("Missing cursor") || info.includes("fetch response")) {
        console.warn("[tiklive] polling error (무시):", info);
        return;
      }
      if (info.includes("falling back to") || info.includes("falling back")) {
        console.warn("[tiklive] fallback (무시):", info);
        return;
      }
      // ws 업그레이드 실패 → 요청 폴링으로 자동 대체됨(연결 유지). status error 안 띄움, 전체 객체 덤프 안 함.
      if (info.includes("Websocket connection failed") || info.includes("Error while connecting")) {
        console.warn("[tiklive] ws 실패 → 폴링 폴백 (무시):", info);
        return;
      }
      console.error("[tiklive] error event:", info); // err 전체 덤프 제거 (sessionid 쿠키 누출 방지)
      this.setStatus("error", mapTikLiveError(info));
    };

    const attachListeners = (conn: WebcastPushConnection) => {
      for (const eventType of LIVE_EVENTS) {
        conn.on(eventType, makeEventHandler(eventType));
      }
      conn.on("disconnected", disconnectedHandler);
      conn.on("error", errorHandler);
      conn.on("linkMicBattle", (data: unknown) => this.handlePkBattle(data)); // PK 상대 자동 감지 (별도 리스너)
      conn.on("decodedData", (type: string, dec: unknown) => this.handleBarrage(type, dec)); // 멤버 레벨업(barrage) 감지
      conn.on("rawData", (type: string, payload: unknown) => this.cacheFansClubLevel(type, payload)); // 팀멤버 레벨 원본 디코딩
    };

    attachListeners(this.connection);

    const doConnect = async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const connectResult: any = await this.connection!.connect();
      const roomId = String(connectResult?.roomId ?? "");
      const roomInfoData = ((connectResult?.roomInfo as Record<string,unknown>)?.data ?? connectResult?.roomInfo) as Record<string,unknown> ?? {};
      const ownerRaw = roomInfoData?.owner as Record<string,unknown> ?? {};
      const ownerId = String(roomInfoData?.owner_user_id_str ?? ownerRaw?.id_str ?? ownerRaw?.id ?? "");

      if (roomId && ownerId) {
        this.lastRoomId = roomId;
        this.lastAnchorId = ownerId;
      }

      this.setStatus("connected");
      void this.fetchAndEmitGiftImages();
      resetSession();
      void collectUser(clean);
      void startSession(clean);
      if (sessionId && roomId && ownerId) {
        void collectRankSnapshot(sessionId, roomId, ownerId);
        void this.fetchAndApplyGiftGallery(sessionId ?? "", roomId, ownerId);
        // 리그 컷오프 자체 수집 — 연결 시 1회 + 3분 주기 (점수 변동에 따라 다른 percentile 보고)
        void collectLeagueCutoff(sessionId, roomId, ownerId);
        if (this.leagueCutoffTimer) clearInterval(this.leagueCutoffTimer);
        this.leagueCutoffTimer = setInterval(() => {
          void collectLeagueCutoff(sessionId, roomId, ownerId);
        }, 180_000);
      }
    };

    try {
      await doConnect();
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const isGiftFetchFailure = /available gifts|status code 403/i.test(raw);

      if (isGiftFetchFailure) {
        // 일부 사용자의 IP/지역에서 TikTok gift list API가 403 반환 → extended gift info 끄고 재시도.
        // 선물 이벤트 기본 필드(id/name/diamond/repeat)는 그대로 옴. 이미지 URL만 별도 캐시/정적 DB로 fallback.
        console.warn("[tiklive] extended gift info 403 — retry without it");
        // 다음 연결부터 처음에 끄고 시작 → 재연결 생략 (이 환경은 항상 403)
        setSetting("tiktokExtendedGiftFailed", true);
        try {
          this.connection?.removeAllListeners();
        } catch {}
        this.connection = new WebcastPushConnection(clean, buildOptions(false) as unknown as ConstructorParameters<typeof WebcastPushConnection>[1]);
        attachListeners(this.connection);
        try {
          await doConnect();
          return;
        } catch (retryErr) {
          this.connection = null;
          this.connectedUsername = null;
          const retryRaw = retryErr instanceof Error ? retryErr.message : String(retryErr);
          const msg = mapTikLiveError(retryRaw);
          this.setStatus("error", msg);
          throw new Error(msg);
        }
      }

      this.connection = null;
      this.connectedUsername = null;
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
      const fxMap: Record<number, { animated?: string; panel?: string; goldEffect?: string }> = {};

      // 첫 1개 구조 1회 로그 (URL 필드명 파악용)
      if (!this.giftStructLogged && list.length > 0) {
        this.giftStructLogged = true;
        const first = list[0] as Record<string, unknown>;
        const keys = Object.keys(first);
        console.log(`[gift-struct] keys (${keys.length}):`, keys.join(","));
        console.log(`[gift-struct] sample:`, JSON.stringify(first).slice(0, 800));
        // gift_resources 채워진 첫 고가 선물 로그
        const heavy = (list as Record<string, unknown>[]).find(g => {
          const gr = g.gift_resources as Record<string, unknown> | undefined;
          return gr && Object.keys(gr).length > 0;
        });
        if (heavy) {
          console.log(`[gift-struct] heavy sample (id=${heavy.id}, dia=${heavy.diamond_count}):`, JSON.stringify({
            id: heavy.id,
            name: heavy.name,
            diamond_count: heavy.diamond_count,
            gift_resources: heavy.gift_resources,
            gold_effect: heavy.gold_effect,
            primary_effect_id: heavy.primary_effect_id,
          }).slice(0, 1500));
        } else {
          console.log(`[gift-struct] no gift with non-empty gift_resources in ${list.length} gifts`);
        }
      }

      const pickUrl = (img: unknown): string | undefined => {
        if (!img || typeof img !== "object") return undefined;
        const r = img as { url_list?: string[]; url?: string[] | string; urlList?: string[] };
        if (Array.isArray(r.url_list) && r.url_list[0]) return r.url_list[0];
        if (Array.isArray(r.urlList) && r.urlList[0]) return r.urlList[0];
        if (Array.isArray(r.url) && r.url[0]) return r.url[0];
        if (typeof r.url === "string") return r.url;
        return undefined;
      };

      // gift_resources 안에서 URL/리소스 찾기 (재귀)
      const findResourceUrl = (obj: unknown): string | undefined => {
        if (!obj) return undefined;
        if (typeof obj === "string") {
          if (/^https?:\/\/.*\.(webm|mp4|webp|gif|json|lottie)(?:\?|$)/i.test(obj)) return obj;
          return undefined;
        }
        if (Array.isArray(obj)) {
          for (const x of obj) { const u = findResourceUrl(x); if (u) return u; }
          return undefined;
        }
        if (typeof obj === "object") {
          const u = pickUrl(obj);
          if (u) return u;
          for (const v of Object.values(obj as Record<string, unknown>)) {
            const r = findResourceUrl(v); if (r) return r;
          }
        }
        return undefined;
      };

      for (const g of list as Record<string, unknown>[]) {
        const id = Number(g.id ?? g.gift_id);
        if (!id) continue;

        const staticUrl = pickUrl(g.image) ?? pickUrl(g.giftImage) ?? pickUrl(g.icon) ?? (g.giftPictureUrl as string | undefined) ?? "";
        const animatedUrl = pickUrl(g.previewImage) ?? pickUrl(g.preview_image) ?? pickUrl(g.image_4) ?? pickUrl(g.animatedImage) ?? pickUrl(g.animated_image);
        const panelBanner = (g.giftPanelBanner ?? g.gift_panel_banner) as { bgImage?: unknown; bg_image?: unknown } | undefined;
        const panelUrl = pickUrl(panelBanner?.bgImage) ?? pickUrl(panelBanner?.bg_image) ?? pickUrl(g.gift_panel) ?? findResourceUrl(g.gift_resources);
        const rawGold = (g.goldEffect ?? g.gold_effect ?? g.primaryEffectId ?? g.primary_effect_id) as string | undefined;
        const goldEffect = rawGold && rawGold !== "0" && rawGold !== "" ? rawGold : undefined;

        if (staticUrl) map[id] = staticUrl;
        if (animatedUrl || panelUrl || goldEffect) {
          fxMap[id] = {
            ...(animatedUrl ? { animated: animatedUrl } : {}),
            ...(panelUrl ? { panel: panelUrl } : {}),
            ...(goldEffect ? { goldEffect } : {}),
          };
        }
      }

      if (Object.keys(map).length > 0) {
        this.giftImageCache = { ...this.giftImageCache, ...map };
        for (const h of this.giftImagesHandlers) {
          try { h(map); } catch {}
        }
      }
      if (Object.keys(fxMap).length > 0) {
        this.giftEffectCache = { ...this.giftEffectCache, ...fxMap };
        console.log(`[tiklive] gift FX cache: ${Object.keys(fxMap).length}개 (animated=${Object.values(fxMap).filter(f => f.animated).length}, panel=${Object.values(fxMap).filter(f => f.panel).length}, gold=${Object.values(fxMap).filter(f => f.goldEffect).length})`);
      }
    } catch (err) {
      // 선물 목록 API 403 등 — 선물 이미지만 못 받음(연결/이벤트엔 영향 없음). 메시지만 로깅 (전체 객체 덤프=sessionid 누출 방지).
      console.warn("[tiklive] fetchAvailableGifts 실패 (무시):", err instanceof Error ? err.message : String(err));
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
    if (this.leagueCutoffTimer) {
      clearInterval(this.leagueCutoffTimer);
      this.leagueCutoffTimer = null;
    }
    this.connection = null;
    this.connectedUsername = null;
    this.setStatus("idle");
    void endSession();
  }

  // AP2 — /webcast/gift/gallery/ 사전 페치. 라이브 시작 시 1회.
  // 결과를 giftImageCache + giftAssetCache에 병합 → 99다이아 선물 캡처 기다릴 필요 없음.
  private lastGalleryResult: GalleryFetchResult | null = null;

  getLastGalleryResult(): GalleryFetchResult | null {
    return this.lastGalleryResult;
  }

  async fetchAndApplyGiftGallery(sessionId: string, roomId: string, anchorId: string): Promise<GalleryFetchResult> {
    try {
      const result = await fetchGiftGallery(sessionId, roomId, anchorId);
      this.lastGalleryResult = result;
      if (!result.ok || result.count === 0) {
        console.warn(`[gift-gallery] fetch empty (room=${roomId})`);
        return result;
      }

      const imgMap: Record<number, string> = {};
      let added = 0;
      for (const g of result.gifts) {
        if (g.picUrl && !this.giftImageCache[g.giftId]) {
          this.giftImageCache[g.giftId] = g.picUrl;
          imgMap[g.giftId] = g.picUrl;
          added++;
        }
        // asset cache 메타데이터만 보충 (zipUrl/videoUrl은 실 라이브 캡처에서 옴)
        if (!this.giftAssetCache[g.giftId] && g.diamond >= 99) {
          this.giftAssetCache[g.giftId] = {
            name: g.name,
            diamond: g.diamond,
            picUrl: g.picUrl,
            capturedAt: Date.now(),
          };
        }
      }

      if (Object.keys(imgMap).length > 0) {
        for (const h of this.giftImagesHandlers) {
          try { h(imgMap); } catch {}
        }
      }

      console.log(`[gift-gallery] applied — total=${result.count} new_imgs=${added}`);
      return result;
    } catch (err) {
      console.error("[gift-gallery] apply error:", err);
      const fail: GalleryFetchResult = { ok: false, count: 0, gifts: [], error: String(err), fetchedAt: Date.now() };
      this.lastGalleryResult = fail;
      return fail;
    }
  }
}

export const tikLiveService = new TikLiveService();
