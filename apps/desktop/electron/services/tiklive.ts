import { WebcastPushConnection } from "tiktok-live-connector";
import { koreanConnectMessage } from "./connect-error";
import { signProvider } from "./sign-provider";
import * as TikTokLiveLib from "tiktok-live-connector";

// 패키지에 v1.2.3(root)/v2.1.1-beta1(app) 타입 혼재로 SignConfig export를 TS가 못 봄 — 런타임엔 실재. cast로 접근.
const SignConfig = (TikTokLiveLib as unknown as { SignConfig: { apiKey?: string } }).SignConfig;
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
import { fetchGiftGallery } from "./gift-gallery";
import { getSetting, setSetting } from "./settings";
import { handleBattleMessage, handleArmiesMessage, handleLinkUsersMessage, setOnMatchHostsSeen, setSelfUniqueId } from "./match-observer";
import { collectFromMatchHosts } from "./league-cutoff-harvester";
import { overlayServer } from "./overlay-server";
import { cloudOverlayService } from "./cloud-overlay";
import { eventApiServer } from "./event-api-server";
import { resolveGiftEmit } from "./gift-dedupe";
import { relayGift } from "./yukke-donor-relay";

// ── 정적 선물 카탈로그 (gifts.json) — 라이브 fetch 실패/누락 보완 ───────────────

let _staticGiftCatalog: Record<number, string> | null = null;
// giftId → 다이아 가격. 레벨 잠금 "전용" 선물(레벨 우주선/불사조/페가수스 등)은 라이브 이벤트에
// diamondCount=0 으로 오는 경우가 있어, 카탈로그 값으로 보정해 최고후원자 집계에서 안 빠지게 한다.
let _staticGiftDiamonds: Record<number, number> = {};
let _staticGiftNames: Record<number, string> = {};   // giftId → 한글 이름(n). 오버레이/TTS 영어 이름 → 한글 보정용
let _giftCanonicalId: Record<number, number> = {};    // 완전 동일 중복 선물(이름+다이아+이미지)의 대표(최소) id로 매핑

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
      const list = JSON.parse(raw) as { i?: number; n?: string; img?: string; d?: number }[];
      const map: Record<number, string> = {};
      const diamonds: Record<number, number> = {};
      const names: Record<number, string> = {};
      // 그룹(이름+다이아+이미지)별 최소 id = 대표. 렌더러 giftDedup 과 동일 규칙.
      const minId = new Map<string, number>();
      for (const g of list) {
        if (typeof g.i !== "number") continue;
        if (typeof g.img === "string" && g.img) map[g.i] = g.img;
        if (typeof g.d === "number" && g.d > 0) diamonds[g.i] = g.d;
        if (typeof g.n === "string" && g.n) names[g.i] = g.n;
        const key = `${g.n ?? ""}|${g.d ?? ""}|${g.img ?? ""}`;
        const cur = minId.get(key);
        if (cur === undefined || g.i < cur) minId.set(key, g.i);
      }
      const canonical: Record<number, number> = {};
      for (const g of list) {
        if (typeof g.i !== "number") continue;
        canonical[g.i] = minId.get(`${g.n ?? ""}|${g.d ?? ""}|${g.img ?? ""}`) ?? g.i;
      }
      _staticGiftCatalog = map;
      _staticGiftDiamonds = diamonds;
      _staticGiftNames = names;
      _giftCanonicalId = canonical;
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

// 카탈로그의 giftId 다이아 값 (없으면 0). 최고후원자/CRM 집계 diamondCount 보정용.
function staticGiftDiamond(giftId: number): number {
  loadStaticGiftCatalog();
  return _staticGiftDiamonds[giftId] ?? 0;
}

// 카탈로그 한글 이름 (없으면 빈 문자열). 오버레이/TTS 가 영어 이름으로 뜨는 것 보정.
function staticGiftName(giftId: number): string {
  loadStaticGiftCatalog();
  return _staticGiftNames[giftId] ?? "";
}

// 완전 동일 중복 선물의 대표(최소) id. 숨긴 중복 id 로 온 선물도 선택한 대표 id 로 매칭되게 정규화.
function canonicalGiftId(giftId: number): number {
  loadStaticGiftCatalog();
  return _giftCanonicalId[giftId] ?? giftId;
}

// ── gift/gallery 로 수집한 다이아 캐시 영구 저장 (재시작·미연결 상태 폴백) ───────
function giftDiamondCachePath(): string {
  return path.join(app.getPath("userData"), "gift-diamond-cache.json");
}
function loadPersistedGiftDiamonds(): Record<number, number> {
  try {
    const p = giftDiamondCachePath();
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf-8")) as Record<number, number>;
  } catch (e) { console.warn("[tiklive] gift-diamond-cache 로드 실패:", e); }
  return {};
}
let _giftDiamondSaveTimer: ReturnType<typeof setTimeout> | null = null;
function savePersistedGiftDiamonds(cache: Record<number, number>): void {
  if (_giftDiamondSaveTimer) clearTimeout(_giftDiamondSaveTimer);
  _giftDiamondSaveTimer = setTimeout(() => {
    try { fs.writeFileSync(giftDiamondCachePath(), JSON.stringify(cache)); }
    catch (e) { console.warn("[tiklive] gift-diamond-cache 저장 실패:", e); }
  }, 2000);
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

// 방송 WS 가 아직 준비 안 됐을 때 나는 일시적 실패. 라이브 감지와 WS 개설 사이에 시차가 있어
// 업그레이드 대신 200 이 온다. rate limit(429)과 달리 곧 붙으므로 길게 백오프하면 안 된다.
const WS200_RETRIES = 3;
const WS200_RETRY_DELAY_MS = 2500;
function isTransientWsFailure(msg: string): boolean {
  return /Unexpected server response:\s*200/i.test(msg)
    || (/Websocket connection failed/i.test(msg) && !/429|rate limit/i.test(msg));
}

// 상태 방송용 번역 — IPC 반환 경로(live-connect)와 **같은 규칙**을 써야 한다.
// 예전엔 여기 규칙이 따로였고 더 적어서, 상태 방송이 먼저 도착하며 원문이 화면에 그대로 떴다.
const mapTikLiveError = koreanConnectMessage;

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
  // 진행 중인 연결. 자동 연결(live-monitor)과 수동 연결이 겹치면 같은 커넥션에
  // 리스너가 두 번 붙어 모든 이벤트가 두 번 처리되므로 직렬화한다.
  private connectPromise: Promise<void> | null = null;
  private statusHandlers: StatusHandler[] = [];
  private eventHandlers: EventHandler[] = [];
  private giftImagesHandlers: GiftImagesHandler[] = [];
  private giftAssetUpdatedHandlers: Array<(asset: { giftId: number; name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number; isNew: boolean }) => void> = [];
  private currentStatus: TikLiveStatus = "idle";
  private connectedUsername: string | null = null;
  private giftImageCache: Record<number, string> = loadStaticGiftCatalog();
  private giftEffectCache: Record<number, { animated?: string; panel?: string; goldEffect?: string }> = {};
  // giftId → 다이아값. fetchAvailableGifts + gift/gallery 로 채운다. 신규 선물 포함 최신.
  // diamondCount=0 으로 오는 선물(전용 등) 보정 시 정적 gifts.json 보다 우선. 영구 저장분으로 시드.
  private giftDiamondCache: Record<number, number> = loadPersistedGiftDiamonds();
  private lastSessionId: string | null = null;
  private giftGalleryLogged = false;
  private giftAssetCache: Record<number, { name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number }> = loadGiftAssetCache();
  private giftStructLogged = false;
  private giftEventRawLogged = false;
  // 멤버 레벨업 감지 진단 — member 이벤트 raw 1회 로그 (badge에 팬클럽 레벨 있는지 확인용)
  private memberRawLogged = false;
  private giftHeavyLogged = new Set<number>();
  // 슈퍼팬/구독 계열 이벤트 진단 — 이벤트명별 raw 1회 로그
  private subEventLogged = new Set<string>();
  // 팀멤버(팬클럽) 레벨 캐시 — rawData의 WebcastChatMessage 원본을 직접 디코딩해 user.fansClub.data.level 보관.
  // legacy simplify가 user.fansClub을 버려서 chat 이벤트엔 없음. 여기서 뽑아 chat 이벤트에 주입 → TTS 팀멤버 필터용.
  private fansClubLevels = new Map<string, { level: number; ts: number }>();
  // 후원 레벨(배지 badgeScene 8) 캐시 — 커넥터 legacy 의 gifterLevel 은 배지 필드명을 잘못 읽어 늘 0 이다.
  // rawData 의 WebcastGiftMessage 를 직접 디코딩해 userId → 레벨을 둔다. 유케 후원자 집계 전송에 쓴다.
  private gifterLevels = new Map<string, number>();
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

  // 멤버(팬클럽) 레벨업 → 판추 배너(fan-alert) 오버레이로 직접 브로드캐스트.
  // 출처: WebcastBarrageMessage(subType='fans_upgrade'). 룰/사운드 의미 없어 EventBus 거치지 않고 top-gift처럼 직접 push.
  private handleBarrage(type: string, data: unknown): void {
    if (type !== "WebcastBarrageMessage" || !data || typeof data !== "object") return;
    const d = data as {
      subType?: string;
      fansLevelParam?: { currentGrade?: number };
      userGradeParam?: { currentGrade?: number };
      commonBarrageContent?: { piecesList?: Array<{ userValue?: { user?: { nickname?: string } } }> };
      content?: { displayType?: string };
      user?: { nickname?: string };
    };
    const nickname =
      d.commonBarrageContent?.piecesList?.[0]?.userValue?.user?.nickname ||
      d.user?.nickname || "";
    // 멤버(팬클럽) 레벨업 — 일반은 subType='fans_upgrade', 슈퍼팬 계열은 다른 subType로 와서
    // subType 화이트리스트로 거르면 슈퍼팬 레벨업이 누락됨 → fansLevelParam.currentGrade 존재로 판별하되,
    // 입장(subType='fans_entrance', displayType '...Joined'/'fan_live_join')은 등급을 달고 와도 레벨업 아님 → 제외.
    const subType = d.subType ?? "";
    const isEntranceOrJoin = /entrance|join/i.test(subType) || /join/i.test(d.content?.displayType ?? "");
    const fansLevel = Number(d.fansLevelParam?.currentGrade ?? 0);
    // 검증 로그(등급 달린 barrage만 — 저volume). 입장 제외/실제 레벨업 발사 확인용.
    if (fansLevel) console.log(`[fan-levelup] subType=${subType} level=${fansLevel} ${isEntranceOrJoin ? "→ 입장/join 제외" : "→ 발사"} nick=${nickname}`);
    if (fansLevel && !isEntranceOrJoin) {
      const msg = { type: "fan_levelup" as const, payload: { nickname, level: fansLevel } };
      overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]);
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
      return;
    }
    // 후원 레벨업 — 시청자 후원 등급 상승(userGradeParam.currentGrade).
    // 예전엔 subType==='user_level_upgrade' 정확 일치로만 잡았는데, 멤버 쪽에서 이미 겪은 함정이다
    // (화이트리스트로 거르면 변종 subType 이 통째로 누락 — 슈퍼팬 레벨업이 그렇게 빠졌다).
    // 실제 방송 배너 "선물 후원자 레벨 25에 도달함"이 안 잡혀 확인됨.
    // 등급 값 존재로 판별하고, 입장/join 만 제외한다.
    const grade = Number(d.userGradeParam?.currentGrade ?? 0);
    if (grade) console.log(`[sub-levelup] subType=${subType} grade=${grade} ${isEntranceOrJoin ? "→ 입장/join 제외" : "→ 발사"} nick=${nickname}`);
    if (grade && !isEntranceOrJoin) {
      const msg = { type: "sub_levelup" as const, payload: { nickname, level: grade } };
      overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]);
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
    }
  }

  // rawData 의 WebcastGiftMessage 에서 후원 레벨 배지(badgeScene 8, logExtra.level)를 꺼낸다.
  // rawData 는 같은 메시지의 gift 이벤트보다 먼저(동기) 온다.
  private cacheGifterLevel(payload: Uint8Array): void {
    const codec = (TikTokLiveConnector as { WebcastGiftMessage?: { decode(b: Uint8Array): unknown } }).WebcastGiftMessage;
    if (!codec) return;
    try {
      const decoded = codec.decode(payload) as {
        user?: { userId?: unknown; badges?: Array<{ badgeScene?: number; logExtra?: { level?: string } }> };
      };
      const uid = String(decoded.user?.userId ?? "");
      const badge = (decoded.user?.badges ?? []).find((b) => Number(b?.badgeScene) === 8);
      const level = parseInt(String(badge?.logExtra?.level ?? "0"), 10) || 0;
      if (!uid || level <= 0 || level >= 100) return;
      this.gifterLevels.delete(uid);
      this.gifterLevels.set(uid, level);
      if (this.gifterLevels.size > 3000) this.gifterLevels.delete(this.gifterLevels.keys().next().value as string);
    } catch {
      /* 디코딩 실패는 레벨 없이 넘어간다 */
    }
  }

  // rawData(원본 protobuf 바이트)에서 WebcastChatMessage를 직접 디코딩 → user.fansClub.data.level 캐시.
  // legacy 연결의 simplify가 user.fansClub을 버리므로 여기서만 얻을 수 있음. chat 이벤트에 주입해 TTS 팀멤버 Min Level에 사용.
  private cacheFansClubLevel(type: string, payload: unknown): void {
    if (type === "WebcastGiftMessage" && payload instanceof Uint8Array) { this.cacheGifterLevel(payload); return; }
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
    // 앞선 연결이 진행 중이면 끝난 뒤에 시작한다. 실패는 무시 — 이번 시도는 별개다.
    const prev = this.connectPromise;
    if (prev) await prev.catch(() => {});
    const p = this.runConnect(username, sessionId);
    this.connectPromise = p;
    try {
      await p;
    } finally {
      if (this.connectPromise === p) this.connectPromise = null;
    }
  }

  private async runConnect(username: string, sessionId?: string): Promise<void> {
    if (this.connection) {
      await this.disconnect();
    }

    const clean = username.replace(/^@/, "").trim();
    if (!clean) throw new Error("사용자 이름이 비어 있습니다.");

    this.connectedUsername = clean;
    this.setStatus("connecting");

    // EulerStream 서명 — 익명은 IP당 쿼터가 작아 연결 몇 번이면 429.
    // SignConfig는 signer 생성 시 spread되므로 connection 생성 전에 주입해야 함.
    //
    // 우선순위:
    //  1) 사용자가 자기 키를 넣었으면 그대로 직접 호출한다(개인 쿼터라 서로 안 뺏는다).
    //  2) 키가 없고 로그인돼 있으면 워커 프록시로 돌린다. 키는 워커에만 있고 앱엔 안 온다.
    //  3) 둘 다 아니면 예전처럼 익명(막힐 수 있음).
    const signKey = String(getSetting("tiktokSignApiKey") ?? "").trim();
    if (SignConfig) SignConfig.apiKey = signKey || undefined;
    if (signKey) process.env.SIGN_API_KEY = signKey;
    else delete process.env.SIGN_API_KEY;

    // 자체 서명 — 앱 안 히든 창의 TikTok 페이지가 만든 서명을 그대로 쓴다.
    // 로그인이 없어도 쓴다(2026-10-08 실측: 로그인 없는 창 서명 + 그 창 쿠키로 채팅 수신 확인).
    // 예전엔 로그인 사용자만 썼고, 나머지는 외부 서명 서비스(분당 쿼터)로 갔다.
    // 실패하면 아래 fallbackToLegacy 가 기존 경로로 한 번 더 붙는다.
    let selfSign = getSetting("tiktokSelfSign") !== false;
    if (selfSign) signProvider.setRoom(clean);

    // 로그인 없이 서명했으면 서명 창의 쿠키(ttwid 등)를 커넥터에 넘긴다 — 이게 없으면
    // 계정에 따라 WebSocket 이 WS200 으로 안 열린다. 커넥터는 provider 가 돌아온 **뒤에**
    // 쿠키 저장소로 WebSocket 헤더를 만들기 때문에 여기서 넣으면 바로 반영된다.
    const selfSignProvider = async (p: Parameters<typeof signProvider.provider>[0]) => {
      const result = await signProvider.provider(p);
      const jar = (this.connection as unknown as { webClient?: { cookieJar?: { processSetCookieHeader(s: string): void } } } | null)
        ?.webClient?.cookieJar;
      if (jar) {
        for (const c of await signProvider.connectorCookies()) {
          try { jar.processSetCookieHeader(c); } catch { /* 형식이 이상한 쿠키 하나는 건너뛴다 */ }
        }
      }
      return result;
    };

    const buildOptions = (extendedGiftInfo: boolean, useSelfSign = false) => ({
      processInitialData: false,
      // provider 를 넘기면 커넥터가 외부 서명 경로를 안 탄다. 방 정보(room/info)는
      // 서명과 무관한 직접 호출이라 그대로 둔다 — 끄면 방송인 ID 가 비어
      // 리그 컷오프·랭킹 스냅샷 수집이 조용히 멈춘다.
      ...(useSelfSign ? { signedWebSocketProvider: selfSignProvider } : {}),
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
    this.connection = new WebcastPushConnection(clean, buildOptions(extendedGiftEnabled, selfSign) as unknown as ConstructorParameters<typeof WebcastPushConnection>[1]);

    const makeEventHandler = (eventType: typeof LIVE_EVENTS[number]) => (data: unknown) => {
      // 정규화 결과를 try 밖(세션 집계)에서도 쓴다 — 원본 data 는 streak 누적값이라 못 쓴다
      let normalized: ReturnType<typeof normalizeEvent> = null;
      try {
          // 전용(레벨 잠금) 선물은 diamondCount=0 으로 오는 경우가 있어 카탈로그 값으로 보정.
          // normalizeEvent·recordGift·틱피니티 릴레이보다 먼저 두어 모든 소비자가 보정값을 본다.
          if (eventType === "gift") {
            const gd = data as { giftId?: number; diamondCount?: number };
            if (!(Number(gd.diamondCount) > 0) && Number(gd.giftId) > 0) {
              // 런타임 방 선물 목록(신규 포함) 우선, 없으면 정적 gifts.json.
              const fallback = this.giftDiamondCache[Number(gd.giftId)] || staticGiftDiamond(Number(gd.giftId));
              if (fallback > 0) gd.diamondCount = fallback;
            }
          }
          // 틱피니티 호환 Event API(ws://localhost:21213)로 원본 페이로드 그대로 릴레이
          eventApiServer.broadcast(eventType, data);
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
          // 슈퍼팬/구독 계열 진단 — 실제로 어느 이벤트명으로 오는지 1회 로그(이름 매핑 누락 파악용)
          if (/sub|fan/i.test(eventType) && !this.subEventLogged.has(eventType)) {
            this.subEventLogged.add(eventType);
            console.log(`[sub-diag] event=${eventType} raw=`, JSON.stringify(data)?.slice(0, 1200));
          }
          // 선물 정규화 — 틱피니티 릴레이(위) 뒤, 앱 소비 전에만 적용해 틱피니티는 원본 유지.
          //  1) 완전 동일 중복 선물은 대표(최소) id 로 정규화 → 숨긴 중복 id 로 와도 선택 매칭됨.
          //  2) 영어로 오는 giftName 을 카탈로그 한글 이름으로 보정 → 오버레이·TTS 한글 표시.
          if (eventType === "gift") {
            const gd = data as { giftId?: number; giftName?: string };
            const gid = Number(gd.giftId);
            if (gid > 0) {
              const canon = canonicalGiftId(gid);
              if (canon !== gid) gd.giftId = canon;
              const ko = staticGiftName(canon) || staticGiftName(gid);
              if (ko) gd.giftName = ko;
            }
          }
          const event = normalizeEvent(eventType, data);
          normalized = event;   // 아래 세션 집계가 보정된 값을 쓰도록 밖으로 넘긴다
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
              const decision = resolveGiftEmit(
                this.streakSeen,
                {
                  msgId: String((data as { msgId?: string | number }).msgId ?? ""),
                  userKey: giftEv.user?.userId || giftEv.user?.uniqueId || "anon",
                  giftId: giftEv.giftId,
                  groupId: giftEv.groupId,
                  repeatCount: giftEv.repeatCount ?? 1,
                },
                Date.now(),
                this.STREAK_TTL_MS
              );
              if (decision.skip) {
                console.log(`[gift] dup skip ${decision.reason}`);
                return;
              }
              const effectiveRepeat = decision.repeat;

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
          const d = data as { msgId?: unknown; uniqueId?: string; userId?: string; nickname?: string; giftId?: number; giftName?: string; repeatCount?: number; diamondCount?: number; isStreakEnd?: boolean; repeatEnd?: boolean };
          if (d?.uniqueId) void collectUser(d.uniqueId, d.userId, d.nickname);
          // 세션 집계는 **정규화된 event** 를 쓴다. 원본 data.repeatCount 는 streak 누적값이라
          // 위에서 effectiveRepeat 로 보정한 값과 다르고, 그대로 더하면 다이아·선물수가 부풀었다.
          // 판정도 마찬가지 — 원본은 repeatEnd 로만 오는 경우가 있어 isStreakEnd 만 보면
          // 중간 이벤트까지 저장됐다. 보정된 event 는 항상 isStreakEnd=true 로 통일돼 있다.
          // normalized 가 null 인 경우는 위 try 가 정규화 전에 던졌을 때뿐이다.
          // 그때는 예전처럼 원본(d)으로 집계한다 — 집계가 통째로 죽으면 안 된다.
          const ge = (normalized ?? {}) as Partial<NonNullable<typeof normalized>> & {
            giftId?: number; giftName?: string; repeatCount?: number; diamondCount?: number; isStreakEnd?: boolean;
          };
          const sender = ge.user?.uniqueId ?? d?.uniqueId ?? "";
          const streakOk = normalized ? ge.isStreakEnd !== false : (d?.isStreakEnd ?? d?.repeatEnd) !== false;
          if (sender && streakOk) {
            recordGift(
              sender,
              ge.user?.nickname ?? d?.nickname ?? "",
              ge.giftId ?? 0,
              ge.giftName ?? "",
              ge.repeatCount ?? 1,
              ge.diamondCount ?? 0,
            );
            // 유케 후원자 집계(40레벨 이상 영구 보관·급상승)로도 보낸다. 방송 소유 확인된 로그인 상태에서만 실제 전송된다.
            const donorId = String(ge.user?.userId ?? d?.userId ?? "");
            relayGift({
              eventId: String(d?.msgId ?? ""),
              donorId,
              donorHandle: sender,
              donorName: ge.user?.nickname ?? d?.nickname ?? "",
              amount: Number(ge.diamondCount ?? 0) * Number(ge.repeatCount ?? 1),
              donorLevel: this.gifterLevels.get(donorId),
              donorAvatar: ge.user?.profilePictureUrl,
            });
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
      // 매치 참가자 = 지금 확실히 라이브인 앵커 → 리그 컷오프 수집 시드로 넘긴다.
      // 본인 방은 연결 시 + 3분 주기로 이미 수집 중이라 제외한다.
      setSelfUniqueId(this.connectedUsername ?? ""); // 1팀 맨 위 = 앱 사용자로 고정하기 위한 식별
      setOnMatchHostsSeen((hosts) => {
        const self = (this.connectedUsername ?? "").toLowerCase();
        const others = hosts.filter((h) => h.uniqueId.toLowerCase() !== self);
        if (others.length) void collectFromMatchHosts(others);
      });
      conn.on("linkMicBattle", (data: unknown) => handleBattleMessage(data)); // 매치 현황 집계 (옵저버 목록에 안 쌓음 — 현재 매치 패널로만 표시)
      conn.on("linkMicArmies", (data: unknown) => handleArmiesMessage(data)); // 매치 점수/후원자 갱신
      // 매치 도중 연결하면 참가자 메시지를 놓쳐 호스트가 숫자 ID로 보인다 — 링크 메시지에서 이름 보강
      conn.on("linkLayer", (data: unknown) => handleLinkUsersMessage(data));
      conn.on("linkMessage", (data: unknown) => handleLinkUsersMessage(data));
      conn.on("decodedData", (type: string, dec: unknown) => this.handleBarrage(type, dec)); // 멤버 레벨업(barrage) 감지
      conn.on("rawData", (type: string, payload: unknown) => this.cacheFansClubLevel(type, payload)); // 팀멤버 레벨 원본 디코딩
    };

    attachListeners(this.connection);

    const doConnect = async () => {
      // 자체 서명일 때는 방 번호를 미리 뽑아 넘긴다 — 커넥터의 방 번호 조회는
      // 외부 서명 서비스를 거쳐서, 그대로 두면 provider 까지 가지도 못하고 앞단에서 막힌다.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const connectResult: any = selfSign
        ? await (this.connection!.connect as unknown as (roomId?: string) => Promise<unknown>)
            .call(this.connection, await signProvider.resolveRoomId(clean))
        : await this.connection!.connect();
      const roomId = String(connectResult?.roomId ?? "");
      const roomInfoData = ((connectResult?.roomInfo as Record<string,unknown>)?.data ?? connectResult?.roomInfo) as Record<string,unknown> ?? {};
      const ownerRaw = roomInfoData?.owner as Record<string,unknown> ?? {};
      const ownerId = String(roomInfoData?.owner_user_id_str ?? ownerRaw?.id_str ?? ownerRaw?.id ?? "");

      if (roomId && ownerId) {
        this.lastRoomId = roomId;
        this.lastAnchorId = ownerId;
      }
      this.lastSessionId = sessionId ?? null;   // gift/gallery 자체 세션 호출용

      this.setStatus("connected");
      void this.fetchAndEmitGiftImages();
      resetSession();
      void collectUser(clean);
      // await 하지 않으면 세션ID 가 생기기 전에 들어온 선물이 session-tracker 에서 그냥 버려진다.
      // 방송 시작 직후가 가장 붐비는 구간이라 손실이 눈에 띈다.
      await startSession(clean);
      if (sessionId && roomId && ownerId) {
        void collectRankSnapshot(sessionId, roomId, ownerId);
        // 리그 컷오프 자체 수집 — 연결 시 1회 + 3분 주기 (점수 변동에 따라 다른 percentile 보고)
        void collectLeagueCutoff(sessionId, roomId, ownerId, clean);
        if (this.leagueCutoffTimer) clearInterval(this.leagueCutoffTimer);
        this.leagueCutoffTimer = setInterval(() => {
          void collectLeagueCutoff(sessionId, roomId, ownerId, clean);
        }, 180_000);
      }
    };

    try {
      await doConnect();
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);

      // 자체 서명이 실패했으면 기존 서명 경로로 한 번 더 붙는다 — 연결이 끊기면 안 된다.
      // 성공하면 true. 이미 기존 경로면 false(부를 곳에서 평소대로 처리한다).
      const fallbackToLegacy = async (reason: string): Promise<boolean> => {
        if (!selfSign) return false;
        console.warn("[tiklive] 자체 서명 실패 — 기존 경로로 재시도:", reason.slice(0, 160));
        selfSign = false;
        try { this.connection?.disconnect(); } catch { /* 안 붙었을 수 있다 */ }
        try { this.connection?.removeAllListeners(); } catch { /* 이미 정리됨 */ }
        this.connection = new WebcastPushConnection(clean, buildOptions(extendedGiftEnabled) as unknown as ConstructorParameters<typeof WebcastPushConnection>[1]);
        attachListeners(this.connection);
        await doConnect();
        return true;
      };

      // WS200 같은 일시적 실패는 여기서 포기하지 않는다 — 몇 초 뒤면 붙는 것이라
      // 아래 조용한 재시도를 먼저 태우고, 그것마저 다 실패하면 그때 기존 경로로 넘긴다.
      // "방송 중이 아님"은 서명 실패가 아니다 — 기존 경로로 다시 물으면 외부 서명 쿼터(분당 5회)만
      // 태우고 같은 답이 온다(2026-10-08 앱 시뮬레이션에서 꺼진 방송마다 확인).
      // **커넥터의 방 정보 판정("isn't online")만** 본다. 서명 창이 방 번호를 못 뽑은 것은
      // 서명 실패라 기존 경로로 넘겨야 한다 — 한글 문구까지 잡았더니 라이브 방송도 "방송 아님"으로 끝났다(시뮬레이션 S5).
      const notLive = /isn'?t online|not online/i.test(raw);
      if (selfSign && !notLive && !isTransientWsFailure(raw)) {
        try {
          if (await fallbackToLegacy(raw)) return;
        } catch (fallbackErr) {
          const m = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
          this.connection = null;
          this.connectedUsername = null;
          const msg = mapTikLiveError(m);
          this.setStatus("error", msg);
          throw new Error(msg);
        }
      }

      const isGiftFetchFailure = /available gifts|status code 403/i.test(raw);

      // WS200 — "Websocket connection failed, Error: Unexpected server response: 200".
      // 라이브 감지 직후 방송 WS 가 아직 준비되지 않아 업그레이드 대신 200 이 오는 것으로,
      // 몇 초 뒤엔 붙는 일시적 실패다. 실패로 띄우면 사용자는 "연결 안 됨"으로 읽고 수동으로
      // 다시 누르는데, 그 사이 자동 재시도가 이미 성공해 있는 경우가 많았다.
      // error 이벤트 쪽은 이미 무시하고 있었지만(:515) 연결 자체가 이걸로 실패하는 경로에는
      // 분류가 없어 그대로 노출됐다. 여기서 조용히 한 번 더 시도한다.
      if (isTransientWsFailure(raw)) {
        console.warn("[tiklive] WS200 — 방송 WS 준비 전. 조용히 재시도:", raw);
        for (let attempt = 1; attempt <= WS200_RETRIES; attempt++) {
          await new Promise((r) => setTimeout(r, WS200_RETRY_DELAY_MS));
          try {
            await doConnect();
            return; // 붙었다 — 사용자에겐 아무 일도 없었던 것과 같다
          } catch (retryErr) {
            const m = retryErr instanceof Error ? retryErr.message : String(retryErr);
            if (!isTransientWsFailure(m)) {
              // 다른 이유로 바뀌었으면 그건 진짜 오류다 — 평소 경로로 보고한다
              this.connection = null;
              this.connectedUsername = null;
              const msg = mapTikLiveError(m);
              this.setStatus("error", msg);
              throw new Error(msg);
            }
            console.warn(`[tiklive] WS200 재시도 ${attempt}/${WS200_RETRIES} 실패`);
          }
        }
        // 재시도가 다 실패했다. 자체 서명 중이었다면 마지막으로 기존 경로를 태워 본다 —
        // 한쪽 경로가 막혀 있어도 다른 쪽으로는 붙는 경우가 있다(실측).
        try {
          if (await fallbackToLegacy(raw)) return;
        } catch { /* 둘 다 실패 — 아래에서 평소대로 알린다 */ }

        // 계속 같은 실패면 그때는 알린다 — 방송이 실제로 안 열렸을 수 있다.
        this.connection = null;
        this.connectedUsername = null;
        const msg = "방송 연결 준비가 아직 안 됐습니다. 잠시 후 자동으로 다시 시도합니다.";
        this.setStatus("error", msg);
        throw new Error(msg);
      }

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
      let diaChanged = false;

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
        // 다이아값 수집 — 신규 선물 포함 최신값. diamondCount=0 보정용.
        const dia = Number(g.diamond_count ?? g.diamondCount ?? g.coins);
        if (dia > 0 && this.giftDiamondCache[id] !== dia) { this.giftDiamondCache[id] = dia; diaChanged = true; }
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
      if (diaChanged) savePersistedGiftDiamonds(this.giftDiamondCache);

      // gift/gallery 직접 호출 — 전용/신규 선물 다이아값 보강 (자체 세션, availableGifts 누락분 커버)
      void this.fetchGiftGalleryAndMerge();
    } catch (err) {
      // 선물 목록 API 403 등 — 선물 이미지만 못 받음(연결/이벤트엔 영향 없음). 메시지만 로깅 (전체 객체 덤프=sessionid 누출 방지).
      console.warn("[tiklive] fetchAvailableGifts 실패 (무시):", err instanceof Error ? err.message : String(err));
    }
  }

  // gift/gallery 자체 세션 호출 → 다이아 캐시·이미지 캐시 병합·영구 저장. 실패해도 무해(폴백 유지).
  private async fetchGiftGalleryAndMerge(): Promise<void> {
    const sessionId = this.lastSessionId;
    const roomId = this.lastRoomId;
    const anchorId = this.lastAnchorId ?? "";
    if (!sessionId || !roomId) return;
    try {
      const gifts = await fetchGiftGallery(sessionId, roomId, anchorId, !this.giftGalleryLogged);
      this.giftGalleryLogged = true;
      if (gifts.length === 0) return;
      let changed = false;
      const imgMap: Record<number, string> = {};
      for (const g of gifts) {
        if (this.giftDiamondCache[g.id] !== g.diamond) { this.giftDiamondCache[g.id] = g.diamond; changed = true; }
        if (g.img && !this.giftImageCache[g.id]) imgMap[g.id] = g.img;
      }
      if (Object.keys(imgMap).length > 0) {
        this.giftImageCache = { ...this.giftImageCache, ...imgMap };
        for (const h of this.giftImagesHandlers) { try { h(imgMap); } catch {} }
      }
      if (changed) {
        savePersistedGiftDiamonds(this.giftDiamondCache);
        console.log(`[gift-gallery] 다이아 캐시 갱신 — 총 ${Object.keys(this.giftDiamondCache).length}개`);
      }
    } catch (err) {
      console.warn("[gift-gallery] 실패 (무시):", err instanceof Error ? err.message : String(err));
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
}

export const tikLiveService = new TikLiveService();
