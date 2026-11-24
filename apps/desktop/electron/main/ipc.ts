import { ipcMain, IpcMainInvokeEvent, BrowserWindow, shell, dialog, app, clipboard, net, session } from "electron";
import { randomUUID, randomBytes, createHash } from "crypto";
import WebSocket from "ws";
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join as pathJoin } from "path";
import JSZip from "jszip";
import { checkForUpdates, downloadUpdate, installUpdate, MANUAL_DOWNLOAD_URL } from "../services/updater";
import * as tikketonic from "../services/tikketonic-service";
import * as ytmp3 from "../services/ytmp3-service";
import { sendTelegramMessage } from "../services/telegram";
import { externalSources, EXT_KEYS, type ExtKey } from "../services/external";
import { listCards as crmListCards, getCard as crmGetCard, updateCard as crmUpdateCard, recomputeAllTiers as crmRecomputeAllTiers, type CrmTier } from "../services/crm-collector";
import { isLookupAdmin as viewerIsLookupAdmin, searchViewers as viewerSearch, getViewerProfile as viewerGetProfile } from "../services/viewer-lookup";
import { getFlags, setFlag } from "../services/feature-flags";
import { testRespond as cohostTestRespond, getLastResponse as cohostGetLast } from "../services/cohost-ai";
import { interestScoreService } from "../services/interest-score";
import { autoLikeService, type AutoLikeConfig } from "../services/auto-like";
import { rconSendCommand } from "../services/minecraft";
import { gtaPost, fillWebhookPlaceholders } from "../services/gta-bridge";
import { pushSettingsToCloud, pullSettingsFromCloud } from "../services/cloud-sync";
import { cloudOverlayService } from "../services/cloud-overlay";
import { getSetting, setSetting, getAllSettings } from "../services/settings";
import { setDeckCatalog, getDeckToken, rotateDeckToken, runDeckAction, type DeckActionInfo } from "../services/deck";
import { connectLive } from "../services/live-connect";
import { pingWorker } from "../services/ping";
import { setMonitorPaused } from "../services/live-monitor";
import { getDb } from "../services/db";
import {
  signInWithGoogle,
  signOut,
  getProfile,
  isSupabaseConfigured,
  getSupabaseClient,
} from "../services/supabase";
import { saveSession, clearSession } from "../services/session-store";
import { tikLiveService } from "../services/tiklive";
import { soundService } from "../services/sound-service";
import { overlayServer, type OverlayMessage } from "../services/overlay-server";
import { eventApiServer } from "../services/event-api-server";
import { overlayRulesService, type OverlayRule } from "../services/overlay-rules-service";
import { commandService, type Command } from "../services/command-service";
import { recognizePCM } from "../services/stt-service";
import { initTikfinityGifts, fetchTikfinityGifts, startPolling, stopPolling, isPolling, getCachedGifts } from "../services/tikfinity-gift-service";
import { topDonorService } from "../services/top-donor-service";
import { readSigItems, addSigBanners, setSigFile, updateSigItem, deleteSigItem, SIG_IMAGE_EXT, SIG_AUDIO_EXT } from "../services/sig-roulette";
import { semantleService } from "../services/semantle-service";
import { fruitBoxService } from "../services/fruitbox-service";
import { choseongQuizService } from "../services/choseong-quiz-service";
import { drawQuizService } from "../services/draw-quiz-service";
import { qwenTTSHealth, qwenTTSVoices, qwenTTSSynthesize, saveVoicePrompt, deleteCloneVoice, switchQwenModel, getQwenConfig } from "../services/qwen-tts-manager";
import type { AppSettings } from "../services/settings";
import type { TikkeEvent } from "@tikke/shared";
import type { Session } from "../services/supabase";
import type { SoundFile, SoundRule } from "../services/sound-service";

// 선물 이펙트 목록 최소 코인 — K 지시(5,000 이상만 공개)
const GIFT_FX_MIN_DIAMOND = 5000;


// 무료 번역 엔드포인트가 client=gtx 를 막기 시작했다 — 같은 IP에서 gtx 는 429, 다른 client 는 200.
// 살아 있는 것부터 쓰고, 성공한 것을 기억해 다음 요청은 거기서 시작한다.
const TRANSLATE_CLIENTS = ["dict-chrome-ex", "at", "gtx"] as const;
let translateClientIdx = 0;

// 번역 자막 진단용 — Chrome STT 창이 마지막으로 보낸 인식/번역 결과
let lastSttAt = 0;
let lastSttOriginal = "";
let lastSttTransLangs = 0;

let mockEventCallback: ((event: TikkeEvent) => void) | null = null;
let pushSession: ((session: Session | null) => void) | null = null;

// 신규 WS 연결 시 재전송할 sync 상태 캐시
const SYNC_TYPES = new Set(["menu_board_sync", "timer_sync", "interaction_carousel_sync", "roulette-config", "roulette-circular-config", "fan-config", "welcome_config", "minigame_versus"]);
const lastSyncCache = new Map<string, OverlayMessage>();

// TOP GIFT 추적 — 세션 내 최고 다이아 선물
let topGiftState = { name: "", coins: 0, giftName: "", timestamp: 0 };

// 번역 오버레이 스타일 빌더 — translation_result/translation_config 양쪽 단일 출처 (언어 드리프트 방지)
function buildTranslationStyle(s: AppSettings) {
  return {
    srcLang: String(s.translationSourceLang ?? "ko"),
    showOriginal: s.translationShowOriginal !== false,
    showFlags: s.translationShowFlags !== false,
    enabledLangs: {
      en:      s.translationLangEn    !== false,
      ja:      s.translationLangJa    !== false,
      "zh-CN": s.translationLangZhCN  !== false,
      "zh-TW": s.translationLangZhTW  === true,
      fr:      s.translationLangFr    === true,
      ar:      s.translationLangAr    === true,
      th:      s.translationLangTh    === true,
      de:      s.translationLangDe    === true,
      es:      s.translationLangEs    === true,
      pt:      s.translationLangPt    === true,
      ru:      s.translationLangRu    === true,
      vi:      s.translationLangVi    === true,
      id:      s.translationLangId    === true,
    },
    fontSizes: {
      ko:      Number(s.translationFontSizeKo   ?? 28),
      en:      Number(s.translationFontSizeEn   ?? 24),
      ja:      Number(s.translationFontSizeJa   ?? 22),
      "zh-CN": Number(s.translationFontSizeZhCN ?? 22),
      "zh-TW": Number(s.translationFontSizeZhTW ?? 22),
      fr:      Number(s.translationFontSizeFr   ?? 24),
      ar:      Number(s.translationFontSizeAr   ?? 24),
      th:      Number(s.translationFontSizeTh   ?? 22),
      de:      Number(s.translationFontSizeDe   ?? 24),
      es:      Number(s.translationFontSizeEs   ?? 24),
      pt:      Number(s.translationFontSizePt   ?? 24),
      ru:      Number(s.translationFontSizeRu   ?? 24),
      vi:      Number(s.translationFontSizeVi   ?? 24),
      id:      Number(s.translationFontSizeId   ?? 24),
    },
    colors: {
      ko:      String(s.translationColorKo    ?? "#FFFFFF"),
      en:      String(s.translationColorEn    ?? "#A7F3D0"),
      ja:      String(s.translationColorJa    ?? "#BAE6FD"),
      "zh-CN": String(s.translationColorZhCN  ?? "#FDE68A"),
      "zh-TW": String(s.translationColorZhTW  ?? "#FCD34D"),
      fr:      String(s.translationColorFr    ?? "#C4B5FD"),
      ar:      String(s.translationColorAr    ?? "#FCA5A5"),
      th:      String(s.translationColorTh    ?? "#86EFAC"),
      de:      String(s.translationColorDe    ?? "#FDE68A"),
      es:      String(s.translationColorEs    ?? "#FCA5A5"),
      pt:      String(s.translationColorPt    ?? "#86EFAC"),
      ru:      String(s.translationColorRu    ?? "#C4B5FD"),
      vi:      String(s.translationColorVi    ?? "#BAE6FD"),
      id:      String(s.translationColorId    ?? "#A7F3D0"),
    },
    strokeWidth:      Number(s.translationStrokeWidth      ?? 2),
    shadowBlur:       Number(s.translationShadowBlur       ?? 6),
    shadowColor:      String(s.translationShadowColor      ?? "#000000"),
    bgOpacity:        Number(s.translationBgOpacity        ?? 50),
    interimOpacity:   Number(s.translationInterimOpacity   ?? 55),
    displayTimeoutMs: Number(s.translationDisplayTimeoutMs ?? 10000),
    textAlign:        String(s.translationTextAlign         ?? "center"),
  };
}

export function registerIpcHandlers(
  onMockEvent: (event: TikkeEvent) => void,
  onPushSession: (session: Session | null) => void
): void {
  mockEventCallback = onMockEvent;
  pushSession = onPushSession;

  // 시맨틀 게임 서비스에 외부 fetch 헬퍼 주입
  semantleService.init(browserFetch as Parameters<typeof semantleService.init>[0]);

  // TikFinity 선물 서비스에 외부 fetch 헬퍼 주입
  initTikfinityGifts(browserFetch as Parameters<typeof initTikfinityGifts>[0]);

  // ── Settings ─────────────────────────────────────────────────────────────
  // 설정 키 검증 — 오버레이별 동적 키가 있어 완전 화이트리스트는 못 쓴다. 대신
  //  (1) 로그인 세션 키는 렌더러가 읽지도 쓰지도 못하게 막고
  //  (2) 키 형식·값 크기를 제한한다(예전엔 임의 키에 임의 JSON 을 그대로 저장했다).
  const SETTINGS_DENY = /^(auth_access_token|auth_refresh_token)$/;
  const settingsKeyOk = (k: unknown): k is keyof AppSettings =>
    typeof k === "string" && k.length > 0 && k.length <= 128 && /^[A-Za-z0-9_.:-]+$/.test(k) && !SETTINGS_DENY.test(k);

  ipcMain.handle("tikke:settings:get", (_e: IpcMainInvokeEvent, key: keyof AppSettings) => {
    if (!settingsKeyOk(key)) return undefined;
    return getSetting(key);
  });

  ipcMain.handle(
    "tikke:settings:set",
    (_e: IpcMainInvokeEvent, key: keyof AppSettings, value: AppSettings[keyof AppSettings]) => {
      if (!settingsKeyOk(key)) return;
      // 값이 과도하게 크면 DB 가 부풀고 저장이 느려진다(오버레이 설정도 수 KB 면 충분).
      try {
        if (JSON.stringify(value ?? null).length > 512_000) return;
      } catch { return; }   // 순환 참조 등 직렬화 불가 값
      setSetting(key, value as never);
      getDb().persistNow();
    }
  );

  ipcMain.handle("tikke:settings:getAll", () => {
    const all = getAllSettings() as unknown as Record<string, unknown>;
    for (const k of Object.keys(all)) if (SETTINGS_DENY.test(k)) delete all[k];
    return all;
  });
  ipcMain.handle("tikke:settings:persistNow", () => { getDb().persistNow(); return { ok: true }; });

  // ── 프리셋 (설정 전체 스냅샷) ────────────────────────────────────────────
  // 프리셋 저장/적용에서 제외할 키 (계정/세션/프리셋 목록 자체)
  const PRESET_EXCLUDE = new Set([
    "appPresets", "ttsSupertoneToken", "ttsTiktokSessionId", "tiktokSessionId",
    "tiktokStudioCookies", "cloudOverlayRoomKey", "lastConnectedUsername",
    "ttsGoogleApiKey", "ttsElevenLabsApiKey", "ttsNaverClientId", "ttsNaverClientSecret",
    "telegramBotToken", "telegramChatId", "speechGoogleApiKey",
    "gtaSecret", "minecraftPassword",
  ]);

  interface Preset {
    id: string;
    name: string;
    settings: Record<string, unknown>;
    soundFiles?: string;    // JSON — sound_files 테이블
    soundRules?: string;    // JSON — sound_rules 테이블
    overlayRules?: string;  // JSON — overlay_rules 테이블
    commands?: string;      // JSON — commands 테이블
  }

  function loadPresets(): Preset[] {
    try {
      const raw = getSetting("appPresets");
      return JSON.parse(typeof raw === "string" ? raw : "[]") as Preset[];
    } catch { return []; }
  }

  function savePresets(list: Preset[]): void {
    setSetting("appPresets", JSON.stringify(list));
    getDb().persistNow();
  }

  function snapshotSettings(): Record<string, unknown> {
    const all = getAllSettings() as unknown as Record<string, unknown>;
    return Object.fromEntries(Object.entries(all).filter(([k]) => !PRESET_EXCLUDE.has(k)));
  }

  ipcMain.handle("tikke:presets:list", () => {
    try { return loadPresets().map((p) => ({ id: p.id, name: p.name })); }
    catch { return []; }
  });
  function snapshotTable<T>(rows: T[]): string { return JSON.stringify(rows); }

  ipcMain.handle("tikke:presets:save", (_e: IpcMainInvokeEvent, name: unknown) => {
    try {
      if (typeof name !== "string" || !name.trim()) return { error: "이름을 입력하세요" };
      const db = getDb();
      const presets = loadPresets();
      const id = randomUUID();
      presets.push({
        id,
        name: name.trim(),
        settings: snapshotSettings(),
        soundFiles: snapshotTable(db.getSoundFiles()),
        soundRules: snapshotTable(db.getSoundRules()),
        overlayRules: snapshotTable(db.getOverlayRules()),
        commands: snapshotTable(db.getCommands()),
      });
      savePresets(presets);
      return { ok: true, id };
    } catch (e) { return { error: String(e) }; }
  });

  function replaceTable<T extends { id: string }>(
    getAll: () => T[],
    del: (id: string) => void,
    add: (row: T) => void,
    json: string | undefined,
  ): void {
    if (json === undefined) return;
    try {
      const rows = JSON.parse(json) as T[];
      for (const r of getAll()) del(r.id);
      for (const r of rows) add(r);
    } catch {}
  }

  ipcMain.handle("tikke:presets:apply", (_e: IpcMainInvokeEvent, id: unknown) => {
    try {
      const preset = loadPresets().find((p) => p.id === id);
      if (!preset) return { error: "프리셋 없음" };
      const db = getDb();

      // AppSettings 복원
      for (const [k, v] of Object.entries(preset.settings)) {
        if (PRESET_EXCLUDE.has(k)) continue;
        try { setSetting(k as keyof import("../services/settings").AppSettings, v as never); } catch {}
      }

      // DB 테이블 복원
      replaceTable(
        () => db.getSoundFiles(),
        (id2) => db.deleteSoundFile(id2),
        (r) => db.addSoundFile(r as import("../services/db").SoundFileRow),
        preset.soundFiles,
      );
      replaceTable(
        () => db.getSoundRules(),
        (id2) => db.deleteSoundRule(id2),
        (r) => db.addSoundRule(r as import("../services/db").SoundRuleRow),
        preset.soundRules,
      );
      replaceTable(
        () => db.getOverlayRules(),
        (id2) => db.deleteOverlayRule(id2),
        (r) => db.addOverlayRule(r as import("../services/db").OverlayRuleRow),
        preset.overlayRules,
      );
      replaceTable(
        () => db.getCommands(),
        (id2) => db.deleteCommand(id2),
        (r) => db.addCommand(r as import("../services/db").CommandRow),
        preset.commands,
      );

      soundService.reload();
      db.persistNow();
      return { ok: true, settings: getAllSettings() };
    } catch (e) { return { error: String(e) }; }
  });
  ipcMain.handle("tikke:presets:delete", (_e: IpcMainInvokeEvent, id: unknown) => {
    try { savePresets(loadPresets().filter((p) => p.id !== id)); return { ok: true }; }
    catch (e) { return { error: String(e) }; }
  });
  ipcMain.handle("tikke:presets:rename", (_e: IpcMainInvokeEvent, id: unknown, name: unknown) => {
    try {
      savePresets(loadPresets().map((p) => p.id === id ? { ...p, name: String(name).trim() } : p));
      return { ok: true };
    } catch (e) { return { error: String(e) }; }
  });

  // 설정 내보내기 — JSON 파일로 저장
  ipcMain.handle("tikke:settings:export", async () => {
    const { filePath } = await dialog.showSaveDialog({
      title: "설정 내보내기",
      defaultPath: `tikke-settings-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!filePath) return { ok: false, cancelled: true };
    try {
      const { writeFileSync } = await import("fs");
      const TOP_DONOR_TABS = ["a","b","c","d","e","f","g","h","i","j","anim"] as const;
      const topDonor: Record<string, unknown> = {};
      for (const t of TOP_DONOR_TABS) {
        const raw = getDb().getSettings(`topDonor:${t}:settings`);
        if (raw) topDonor[t] = JSON.parse(raw);
      }
      const payload = { ...getAllSettings(), __topDonor: topDonor };
      writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf-8");
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  // 설정 불러오기 — JSON 파일에서 읽어서 적용
  ipcMain.handle("tikke:settings:import", async () => {
    const { filePaths } = await dialog.showOpenDialog({
      title: "설정 불러오기",
      filters: [{ name: "JSON", extensions: ["json"] }],
      properties: ["openFile"],
    });
    if (!filePaths[0]) return { ok: false, cancelled: true };
    try {
      const { readFileSync } = await import("fs");
      const raw = readFileSync(filePaths[0], "utf-8");
      const data = JSON.parse(raw) as Partial<AppSettings> & { __topDonor?: Record<string, unknown> };
      const { __topDonor, ...appSettings } = data;
      let count = 0;
      for (const [k, v] of Object.entries(appSettings)) {
        setSetting(k as keyof AppSettings, v as never);
        count++;
      }
      if (__topDonor && typeof __topDonor === "object") {
        for (const [t, s] of Object.entries(__topDonor)) {
          getDb().setSettings(`topDonor:${t}:settings`, JSON.stringify(s));
          count++;
        }
      }
      getDb().persistNow();
      return { ok: true, count };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  // ── Events ────────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:event:mock", (_e: IpcMainInvokeEvent, event: unknown) => {
    if (!isValidEvent(event)) throw new Error("Invalid event payload");
    if (mockEventCallback) mockEventCallback(event as TikkeEvent);
  });

  // ── DB ────────────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:db:logEvent", (_e: IpcMainInvokeEvent, id: string, type: string, payload: string) => {
    if (typeof id !== "string" || typeof type !== "string" || typeof payload !== "string") {
      throw new Error("Invalid logEvent arguments");
    }
    getDb().logEvent(id, type, payload);
  });

  ipcMain.handle("tikke:db:getRecentEvents", (_e: IpcMainInvokeEvent, limit: unknown) => {
    const n = typeof limit === "number" && limit > 0 ? Math.min(limit, 1000) : 200;
    return getDb().getRecentEvents(n);
  });

  // ── Auth ──────────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:auth:signIn", async () => {
    if (!isSupabaseConfigured()) {
      return { error: "Supabase 환경변수가 설정되지 않았습니다. .env 파일에 VITE_SUPABASE_URL과 VITE_SUPABASE_ANON_KEY를 입력하세요." };
    }
    try {
      const session = await signInWithGoogle();
      saveSession(session);
      pushSession?.(session);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { error: msg };
    }
  });

  ipcMain.handle("tikke:auth:signOut", async () => {
    try {
      await signOut();
      clearSession();
      pushSession?.(null);
    } catch (err) {
      console.error("[auth] signOut error:", err);
    }
  });

  ipcMain.handle("tikke:auth:getSession", async () => {
    if (!isSupabaseConfigured()) return null;
    const { data } = await getSupabaseClient().auth.getSession();
    return data.session;
  });

  ipcMain.handle("tikke:auth:getProfile", async (_e: IpcMainInvokeEvent, userId: string) => {
    if (typeof userId !== "string") throw new Error("Invalid userId");
    return getProfile(userId);
  });

  // ── TikTok LIVE ───────────────────────────────────────────────────────────
  // TikTok 로그인 창 — sessionid 쿠키 자동 캡처
  // 세션이 아직 살아 있는지 판정 — 연결 직전에 렌더러가 부른다.
  //
  // 저장된 tiktokSessionId 는 **만료돼도 문자열이 그대로 남는다.** 그래서 "값이 있는가"만 보면
  // 만료된 세션으로 연결이 진행되고, 방송은 붙는데 리그 순위·조각컷만 조용히 실패한다
  // (서버가 status_code 20003 "User doesn't login" 을 준다).
  //
  // 판정 근거는 **쿠키**다. 세션이 만료되면 브라우저 세션에서 sessionid 쿠키가 사라지므로,
  // 저장값만 남고 쿠키가 없는 상태가 곧 만료다. 로그인 창이 쓰는 파티션 전부를 본다
  // (하이드레이션이 이 순서로 돌기 때문에 같은 목록을 쓴다).
  //
  // 네트워크를 타지 않으므로 오프라인·일시 장애로 연결이 막히는 일이 없다.
  ipcMain.handle("tikke:tiktok:session-status", async () => {
    // 연결에 쓰는 로그인 파티션을 먼저 본다. TTS·랭킹·유저정보 파티션의 쿠키까지 "로그인됨" 으로
    // 인정하면, 로그아웃으로 auth 를 비워도 다른 파티션 쿠키로 게이트가 열려 계정 전환이 새어 나간다.
    const parts = ["persist:tiktok-auth", "persist:tiktok-tts", "persist:tiktok-rank", "persist:tiktok-userinfo"];
    const saved = String(getSetting("tiktokSessionId") ?? "").trim();
    for (const part of parts) {
      try {
        const rows = await session.fromPartition(part).cookies.get({ domain: ".tiktok.com", name: "sessionid" });
        const v = String(rows?.[0]?.value ?? "").trim();
        if (!v) continue;
        // 쿠키가 저장값보다 새 것이면 갱신해 둔다(로그인 창 없이 재로그인한 경우).
        // 단 로그인 파티션(persist:tiktok-auth)일 때만 저장값을 덮어쓴다 — TTS·랭킹 파티션의
        // 쿠키로 덮어쓰면 로그아웃 후에도 옛 세션이 되살아나 계정 전환이 새어 나간다.
        if (v !== saved && part === "persist:tiktok-auth") setSetting("tiktokSessionId", v);
        return { valid: true };
      } catch { /* 다음 파티션 */ }
    }
    // 저장값도 없으면 애초에 로그인한 적이 없는 것 — 둘 다 같은 안내로 처리한다.
    return { valid: false, reason: saved ? "expired" : "none" };
  });

  ipcMain.handle("tikke:tiktok:login", async () => {
    const tikTokSession = session.fromPartition("persist:tiktok-auth");

    // 기존 저장된 세션에서 먼저 확인
    const existing = await tikTokSession.cookies.get({ domain: ".tiktok.com", name: "sessionid" });
    if (existing[0]?.value) {
      setSetting("tiktokSessionId", existing[0].value);
      return { sessionId: existing[0].value };
    }

    return new Promise<{ sessionId?: string; error?: string }>((resolve) => {
      const loginWin = new BrowserWindow({
        width: 480,
        height: 680,
        webPreferences: { nodeIntegration: false, contextIsolation: true, session: tikTokSession },
        title: "TikTok 로그인",
        autoHideMenuBar: true,
      });

      loginWin.loadURL("https://www.tiktok.com/login").catch(() => {});

      const check = async () => {
        const cookies = await tikTokSession.cookies.get({ domain: ".tiktok.com", name: "sessionid" });
        if (cookies[0]?.value) {
          setSetting("tiktokSessionId", cookies[0].value);
          if (!loginWin.isDestroyed()) loginWin.close();
          resolve({ sessionId: cookies[0].value });
        }
      };

      // 창이 닫힌 뒤에도 리스너가 남으면 쿠키가 바뀔 때마다 파괴된 창에 close() 를 불러 예외가 난다.
      const onChanged = () => void check().catch(() => {});
      tikTokSession.cookies.on("changed", onChanged);
      loginWin.on("closed", () => {
        tikTokSession.cookies.removeListener("changed", onChanged);
        resolve({ error: "로그인 창이 닫혔습니다." });
      });
    });
  });

  ipcMain.handle("tikke:live:connect", async (_e: IpcMainInvokeEvent, username: unknown) => {
    if (typeof username !== "string" || !username.trim()) {
      return { error: "유효한 사용자 이름을 입력하세요." };
    }
    // 수동 연결 → 감시 재개 (이전 수동 해제로 일시정지됐을 수 있음)
    setMonitorPaused(false);
    const r = await connectLive(username);
    // 접속 알림은 connectLive 내부에서 전송 — 수동/자동 연결 경로 공통.
    return r;
  });

  ipcMain.handle("tikke:live:disconnect", async () => {
    // 수동 해제 → 같은 방송에 자동 재연결 방지 (방송 종료 시 감시 자동 재개)
    setMonitorPaused(true);
    await tikLiveService.disconnect();
  });

  ipcMain.handle("tikke:live:getStatus", () => ({
    status: tikLiveService.getStatus(),
    username: tikLiveService.getUsername(),
  }));

  // 선물 이펙트 목록 — 서버 공용 카탈로그 + 내가 방송에서 캡처한 것을 합친다.
  // 캡처분만 쓰면 새 사용자는 목록이 텅 빈 채로 시작한다(큰 선물은 자주 안 온다).
  // 같은 giftId 는 캡처분을 우선한다 — 내 방송에서 실제로 받은 주소가 더 최신이다.
  ipcMain.handle("tikke:gifts:listCachedAssets", async () => {
    const { ensureCatalog, getCatalog } = await import("../services/gift-effect-catalog");
    await ensureCatalog();
    const merged = new Map<number, { giftId: number; name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number }>();
    for (const g of Object.values(getCatalog())) {
      merged.set(g.giftId, { ...g, capturedAt: 0 });
    }
    for (const g of tikLiveService.listCachedGiftAssets()) merged.set(g.giftId, g);
    return Array.from(merged.values())
      .filter((g) => g.videoUrl && g.diamond >= GIFT_FX_MIN_DIAMOND)
      .sort((a, b) => b.diamond - a.diamond);
  });

  // ── 시맨틀 라이브 게임 ────────────────────────────────────────────────────
  ipcMain.handle("tikke:semantle:listGames", () => semantleService.listGames());
  ipcMain.handle("tikke:semantle:getState", () => semantleService.getState());
  ipcMain.handle("tikke:semantle:start", async () => semantleService.start());
  ipcMain.handle("tikke:semantle:stop", () => { semantleService.stop(); return { ok: true }; });
  ipcMain.handle("tikke:semantle:reset", () => { semantleService.reset(); return { ok: true }; });
  ipcMain.handle("tikke:semantle:reveal", async () => semantleService.reveal());
  ipcMain.handle("tikke:semantle:setGame", (_e: IpcMainInvokeEvent, id: unknown) => {
    return { ok: semantleService.setActiveGame(String(id ?? "")) };
  });
  ipcMain.handle("tikke:semantle:hostGuess", async (_e: IpcMainInvokeEvent, word: unknown) => {
    await semantleService.hostGuess(String(word ?? ""));
    return { ok: true };
  });
  ipcMain.handle("tikke:semantle:setBgOpacity", (_e: IpcMainInvokeEvent, v: unknown) => {
    semantleService.setBgOpacity(Number(v));
    return { ok: true };
  });

  // ── 사과게임 라이브 ──────────────────────────────────────────────────────
  ipcMain.handle("tikke:fruitbox:getState", () => fruitBoxService.getState());
  ipcMain.handle("tikke:fruitbox:start", () => { fruitBoxService.start(); return { ok: true }; });
  ipcMain.handle("tikke:fruitbox:stop", () => { fruitBoxService.stop(); return { ok: true }; });
  ipcMain.handle("tikke:fruitbox:reshuffle", () => { fruitBoxService.reshuffle(); return { ok: true }; });
  ipcMain.handle("tikke:fruitbox:hostPick", (_e: IpcMainInvokeEvent, text: unknown) => {
    return { ok: fruitBoxService.hostPick(String(text ?? "")) };
  });
  // 플레이 보드 팝업 — 메인 renderer를 hash 라우팅으로 재사용 (채팅 PiP와 같은 방식)
  let fruitBoxPipWindow: BrowserWindow | null = null;
  ipcMain.handle("tikke:fruitbox:openPip", () => {
    if (fruitBoxPipWindow && !fruitBoxPipWindow.isDestroyed()) {
      fruitBoxPipWindow.show();
      fruitBoxPipWindow.focus();
      return { ok: true };
    }
    const preload = require("path").join(__dirname, "../preload/index.js");
    fruitBoxPipWindow = new BrowserWindow({
      width: 900,
      height: 620,
      minWidth: 420,
      minHeight: 320,
      title: "사과게임 보드",
      backgroundColor: "#0b0b14",
      webPreferences: { preload, nodeIntegration: false, contextIsolation: true },
    });
    if (process.env.NODE_ENV === "development" || process.env.ELECTRON_RENDERER_URL) {
      const base = process.env.ELECTRON_RENDERER_URL ?? "http://localhost:5173";
      void fruitBoxPipWindow.loadURL(`${base}?fruitboxpip=1#fruitbox-pip`);
    } else {
      void fruitBoxPipWindow.loadFile(require("path").join(__dirname, "../renderer/index.html"), {
        search: "?fruitboxpip=1",
        hash: "fruitbox-pip",
      });
    }
    fruitBoxPipWindow.on("closed", () => { fruitBoxPipWindow = null; });
    return { ok: true };
  });

  // 덱 팝업 — 방송 중 TTLS 위에 떠 있는 작은 버튼판. 항상 위 + 프레임 없음.
  let deckPipWindow: BrowserWindow | null = null;
  ipcMain.handle("tikke:deck:openPip", () => {
    if (deckPipWindow && !deckPipWindow.isDestroyed()) {
      deckPipWindow.show();
      deckPipWindow.focus();
      return { ok: true };
    }
    const preload = require("path").join(__dirname, "../preload/index.js");
    deckPipWindow = new BrowserWindow({
      width: 300,
      height: 420,
      minWidth: 180,
      minHeight: 180,
      title: "덱",
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      backgroundColor: "#0b0b14",
      webPreferences: { preload, nodeIntegration: false, contextIsolation: true },
    });
    deckPipWindow.setAlwaysOnTop(true, "screen-saver"); // 전체화면 TTLS 위에도 뜨게
    if (process.env.NODE_ENV === "development" || process.env.ELECTRON_RENDERER_URL) {
      const base = process.env.ELECTRON_RENDERER_URL ?? "http://localhost:5173";
      void deckPipWindow.loadURL(base + "?deckpip=1#deck-pip");
    } else {
      void deckPipWindow.loadFile(require("path").join(__dirname, "../renderer/index.html"), {
        search: "?deckpip=1",
        hash: "deck-pip",
      });
    }
    deckPipWindow.on("closed", () => { deckPipWindow = null; });
    return { ok: true };
  });
  ipcMain.handle("tikke:deck:closePip", () => {
    if (deckPipWindow && !deckPipWindow.isDestroyed()) deckPipWindow.close();
    return { ok: true };
  });

  // 미니게임 룸 대전 플레이 보드 팝업 — 방코드/게임 종류를 쿼리로 넘긴다.
  // 팝업은 본 화면과 같은 방에 같은 playerId(localStorage 공유)로 붙는다.
  let miniGamePipWindow: BrowserWindow | null = null;
  ipcMain.handle("tikke:minigame:openPip", (_e: IpcMainInvokeEvent, opts: unknown) => {
    const o = (opts ?? {}) as { kind?: string; code?: string; name?: string };
    const kind = o.kind === "tiles" ? "tiles" : "apple";
    const code = String(o.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    const name = String(o.name ?? "").slice(0, 20);
    const query = `minigamepip=1&kind=${kind}&code=${code}&name=${encodeURIComponent(name)}`;
    if (miniGamePipWindow && !miniGamePipWindow.isDestroyed()) {
      // 방을 바꿔 다시 열 수 있어야 하므로 기존 창을 그대로 두지 않고 새 방으로 이동시킨다
      miniGamePipWindow.show();
      miniGamePipWindow.focus();
      const cur = miniGamePipWindow.webContents.getURL();
      if (!cur.includes(`code=${code}`)) {
        if (process.env.NODE_ENV === "development" || process.env.ELECTRON_RENDERER_URL) {
          const base = process.env.ELECTRON_RENDERER_URL ?? "http://localhost:5173";
          void miniGamePipWindow.loadURL(`${base}?${query}#minigame-pip`);
        } else {
          void miniGamePipWindow.loadFile(require("path").join(__dirname, "../renderer/index.html"), {
            search: `?${query}`, hash: "minigame-pip",
          });
        }
      }
      return { ok: true };
    }
    const preload = require("path").join(__dirname, "../preload/index.js");
    miniGamePipWindow = new BrowserWindow({
      width: 1040,
      height: 780,
      minWidth: 460,
      minHeight: 380,
      title: kind === "tiles" ? "컬러 매치 보드" : "사과게임 보드",
      backgroundColor: "#FDF6EC",
      webPreferences: { preload, nodeIntegration: false, contextIsolation: true },
    });
    if (process.env.NODE_ENV === "development" || process.env.ELECTRON_RENDERER_URL) {
      const base = process.env.ELECTRON_RENDERER_URL ?? "http://localhost:5173";
      void miniGamePipWindow.loadURL(`${base}?${query}#minigame-pip`);
    } else {
      void miniGamePipWindow.loadFile(require("path").join(__dirname, "../renderer/index.html"), {
        search: `?${query}`, hash: "minigame-pip",
      });
    }
    miniGamePipWindow.on("closed", () => { miniGamePipWindow = null; });
    return { ok: true };
  });

  ipcMain.handle("tikke:fruitbox:setScale", (_e: IpcMainInvokeEvent, v: unknown) => {
    fruitBoxService.setScale(Number(v));
    return { ok: true };
  });
  ipcMain.handle("tikke:fruitbox:setBgOpacity", (_e: IpcMainInvokeEvent, v: unknown) => {
    fruitBoxService.setBgOpacity(Number(v));
    return { ok: true };
  });

  // ── 초성퀴즈 라이브 게임 ─────────────────────────────────────────────────
  ipcMain.handle("tikke:choseong:listCategories", () => choseongQuizService.listCategories());
  ipcMain.handle("tikke:choseong:getState", () => choseongQuizService.getState());
  ipcMain.handle("tikke:choseong:start", () => { choseongQuizService.start(); return { ok: true }; });
  ipcMain.handle("tikke:choseong:stop", () => { choseongQuizService.stop(); return { ok: true }; });
  ipcMain.handle("tikke:choseong:skip", () => { choseongQuizService.skip(); return { ok: true }; });
  ipcMain.handle("tikke:choseong:hint", () => { choseongQuizService.hint(); return { ok: true }; });
  ipcMain.handle("tikke:choseong:hostGuess", (_e: IpcMainInvokeEvent, word: unknown) => {
    choseongQuizService.hostGuess(String(word ?? ""));
    return { ok: true };
  });
  ipcMain.handle("tikke:choseong:setCategory", (_e: IpcMainInvokeEvent, cat: unknown) => {
    return { ok: choseongQuizService.setCategory(String(cat ?? "")) };
  });
  ipcMain.handle("tikke:choseong:setBgOpacity", (_e: IpcMainInvokeEvent, v: unknown) => {
    choseongQuizService.setBgOpacity(Number(v));
    return { ok: true };
  });

  // ── 그림 퀴즈(캐치마인드) 라이브 게임 ─────────────────────────────────────
  ipcMain.handle("tikke:drawquiz:listCategories", () => drawQuizService.listCategories());
  ipcMain.handle("tikke:drawquiz:getState", () => drawQuizService.getState());
  ipcMain.handle("tikke:drawquiz:start", () => { drawQuizService.start(); return { ok: true }; });
  ipcMain.handle("tikke:drawquiz:stop", () => { drawQuizService.stop(); return { ok: true }; });
  ipcMain.handle("tikke:drawquiz:skip", () => { drawQuizService.skip(); return { ok: true }; });
  ipcMain.handle("tikke:drawquiz:hint", () => { drawQuizService.hint(); return { ok: true }; });
  ipcMain.handle("tikke:drawquiz:hostGuess", (_e: IpcMainInvokeEvent, word: unknown) => {
    drawQuizService.hostGuess(String(word ?? "")); return { ok: true };
  });
  ipcMain.handle("tikke:drawquiz:setCategory", (_e: IpcMainInvokeEvent, cat: unknown) => {
    return { ok: drawQuizService.setCategory(String(cat ?? "")) };
  });
  ipcMain.handle("tikke:drawquiz:setBgOpacity", (_e: IpcMainInvokeEvent, v: unknown) => {
    drawQuizService.setBgOpacity(Number(v)); return { ok: true };
  });
  // 캔버스 스트로크/지우기 relay — 호스트 페이지 → 오버레이
  ipcMain.handle("tikke:drawquiz:stroke", (_e: IpcMainInvokeEvent, stroke: unknown) => {
    if (stroke && typeof stroke === "object") drawQuizService.sendCanvas({ action: "stroke", stroke });
    return { ok: true };
  });
  ipcMain.handle("tikke:drawquiz:clearCanvas", () => { drawQuizService.sendCanvas({ action: "clear" }); return { ok: true }; });
  // 범용 캔버스 페이로드 relay — 도형(shape)/색채우기(fill) 등 {action, ...} 그대로 전달
  ipcMain.handle("tikke:drawquiz:canvas", (_e: IpcMainInvokeEvent, payload: unknown) => {
    if (payload && typeof payload === "object") drawQuizService.sendCanvas(payload as Record<string, unknown>);
    return { ok: true };
  });

  ipcMain.handle("tikke:gifts:downloadMp4", async (_e: IpcMainInvokeEvent, giftId: unknown, zipUrl: unknown, name: unknown) => {
    if (typeof zipUrl !== "string" || typeof name !== "string") return { error: "invalid args" };
    try {
      const res = await browserFetch(zipUrl);
      if (!res.ok) return { error: `fetch 실패: HTTP ${res.status}` };
      const buf = Buffer.from(await res.arrayBuffer());
      const zip = await JSZip.loadAsync(buf);
      const mp4File = Object.values(zip.files).find((f) => !f.dir && f.name.toLowerCase().endsWith(".mp4"));
      if (!mp4File) return { error: "zip 안에 MP4 없음" };
      const safeName = String(name).replace(/[^\w가-힣\s\-\.]/g, "").trim() || `gift_${String(giftId)}`;
      const { filePath, canceled } = await dialog.showSaveDialog({
        title: "MP4 저장",
        defaultPath: `${safeName}.mp4`,
        filters: [{ name: "MP4 영상", extensions: ["mp4"] }],
      });
      if (canceled || !filePath) return { ok: false };
      const mp4Buf = Buffer.from(await mp4File.async("arraybuffer"));
      writeFileSync(filePath, mp4Buf);
      return { ok: true };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("tikke:gifts:extractMp4", async (_e: IpcMainInvokeEvent, giftId: unknown, zipUrl: unknown) => {
    if (typeof zipUrl !== "string" || typeof giftId !== "number") return { error: "invalid args" };
    try {
      const res = await browserFetch(zipUrl);
      if (!res.ok) return { error: `fetch 실패: HTTP ${res.status}` };
      const buf = Buffer.from(await res.arrayBuffer());
      const zip = await JSZip.loadAsync(buf);
      const mp4File = Object.values(zip.files).find((f) => !f.dir && f.name.toLowerCase().endsWith(".mp4"));
      if (!mp4File) return { error: "zip 안에 MP4 없음" };
      const mp4Buf = Buffer.from(await mp4File.async("arraybuffer"));
      return { base64: mp4Buf.toString("base64") };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // ── Sound ─────────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:sound:listFiles", () => soundService.getFiles());

  ipcMain.handle("tikke:sound:addFile", (_e: IpcMainInvokeEvent, file: unknown) => {
    if (!isValidSoundFile(file)) return { error: "잘못된 파일 데이터입니다." };
    return soundService.addFile(file as SoundFile);
  });

  ipcMain.handle("tikke:sound:deleteFile", (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== "string") return;
    soundService.removeFile(id);
  });

  ipcMain.handle("tikke:sound:updateVolume", (_e: IpcMainInvokeEvent, id: unknown, volume: unknown) => {
    if (typeof id !== "string" || typeof volume !== "number") return;
    soundService.updateVolume(id, volume);
  });

  ipcMain.handle("tikke:sound:updateRate", (_e: IpcMainInvokeEvent, id: unknown, rate: unknown) => {
    if (typeof id !== "string" || typeof rate !== "number") return;
    soundService.updateRate(id, rate);
  });

  ipcMain.handle("tikke:sound:listRules", () => soundService.getRules());

  ipcMain.handle("tikke:sound:addRule", (_e: IpcMainInvokeEvent, rule: unknown) => {
    if (!isValidSoundRule(rule)) return { error: "잘못된 규칙 데이터입니다." };
    return soundService.addRule(rule as SoundRule);
  });

  ipcMain.handle("tikke:sound:deleteRule", (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== "string") return;
    soundService.removeRule(id);
  });

  ipcMain.handle("tikke:sound:toggleRule", (_e: IpcMainInvokeEvent, id: unknown, enabled: unknown) => {
    if (typeof id !== "string" || typeof enabled !== "boolean") return;
    soundService.toggleRule(id, enabled);
  });

  ipcMain.handle("tikke:sound:playFile", (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== "string") return;
    soundService.playFile(id);
  });

  ipcMain.handle("tikke:sound:playFileWithVolume", (_e: IpcMainInvokeEvent, id: unknown, volume: unknown) => {
    if (typeof id !== "string") return;
    soundService.playFileWithVolume(id, typeof volume === "number" ? volume : 1);
  });

  ipcMain.handle("tikke:sound:readBuffer", async (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== "string") return null;
    const file = soundService.getFiles().find((f) => f.id === id);
    if (!file) return null;
    // 원격 URL: net.fetch로 main process에서 fetch (브라우저 보안 우회)
    if (file.filePath.startsWith("http://") || file.filePath.startsWith("https://")) {
      try {
        const res = await net.fetch(file.filePath);
        if (!res.ok) return null;
        const ab = await res.arrayBuffer();
        return ab;
      } catch {
        return null;
      }
    }
    // 로컬 파일
    if (!existsSync(file.filePath)) return null;
    try {
      const nodeBuf = readFileSync(file.filePath);
      return nodeBuf.buffer.slice(nodeBuf.byteOffset, nodeBuf.byteOffset + nodeBuf.byteLength);
    } catch {
      return null;
    }
  });

  // 페이지 URL에서 직접 오디오 URL 추출 (myinstants 등)
  ipcMain.handle("tikke:sound:resolveUrl", async (_e: IpcMainInvokeEvent, url: unknown) => {
    if (typeof url !== "string") return null;
    // 이미 직접 오디오 파일 URL이면 그대로 반환
    if (/\.(mp3|wav|ogg|m4a|flac)(\?|#|$)/i.test(url)) return url;
    try {
      const res = await net.fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" } });
      if (!res.ok) return null;
      const html = await res.text();
      // myinstants: onclick="SoundManager.play({'url': '/media/sounds/xxx.mp3'..."
      const patterns = [
        /SoundManager\.play\([^)]*'url'\s*:\s*'([^']+\.(?:mp3|wav|ogg|m4a|flac))'/i,
        /data-url="([^"]+\.(?:mp3|wav|ogg|m4a|flac))"/i,
        /"(\/media\/sounds\/[^"]+\.(?:mp3|wav|ogg|m4a|flac))"/i,
        /'(\/media\/sounds\/[^']+\.(?:mp3|wav|ogg|m4a|flac))'/i,
        /src="([^"]+\.(?:mp3|wav|ogg|m4a|flac))"/i,
      ];
      for (const p of patterns) {
        const m = html.match(p);
        if (m) {
          const found = m[1];
          if (found.startsWith("/")) {
            const base = new URL(url);
            return `${base.protocol}//${base.host}${found}`;
          }
          return found;
        }
      }
      return null;
    } catch {
      return null;
    }
  });

  ipcMain.handle("tikke:sound:stopAll", () => {
    soundService.stopAll();
  });

  ipcMain.handle("tikke:sound:openDialog", async (e: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const result = await dialog.showOpenDialog(win ?? BrowserWindow.getAllWindows()[0], {
      title: "사운드 파일 선택",
      filters: [
        { name: "오디오 파일", extensions: ["mp3", "wav", "ogg", "m4a", "flac"] },
        { name: "모든 파일", extensions: ["*"] },
      ],
      properties: ["openFile", "multiSelections"],
    });
    if (result.canceled) return { canceled: true, paths: [] };
    return { canceled: false, paths: result.filePaths };
  });

  ipcMain.handle("tikke:sound:newId", () => randomUUID());

  // ── 틱피니티 .tfc 사운드 설정 가져오기 ────────────────────────────────────────
  ipcMain.handle("tikke:tikfinity:import", async (e: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const result = await dialog.showOpenDialog(win ?? BrowserWindow.getAllWindows()[0], {
      title: "틱피니티 설정 파일 (.tfc) 선택",
      filters: [
        { name: "TikFinity 설정", extensions: ["tfc"] },
        { name: "모든 파일", extensions: ["*"] },
      ],
      properties: ["openFile"],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    try {
      const content = (await import("node:fs")).readFileSync(result.filePaths[0], "utf8").trim();
      const { importTikfinityTfc } = await import("../services/tikfinity-import");
      return await importTikfinityTfc(content);
    } catch (err) {
      return { error: String(err).slice(0, 200) };
    }
  });

  // ── 로컬 이미지 선택 → base64 data URL 반환 ───────────────────────────────
  ipcMain.handle("tikke:image:openDialog", async (e: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const result = await dialog.showOpenDialog(win ?? BrowserWindow.getAllWindows()[0], {
      title: "이미지 파일 선택",
      filters: [
        { name: "이미지", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg"] },
        { name: "모든 파일", extensions: ["*"] },
      ],
      properties: ["openFile"],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const filePath = result.filePaths[0];
    const ext = (filePath.split(".").pop() ?? "png").toLowerCase();
    const mimeMap: Record<string, string> = {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
      gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
    };
    const mime = mimeMap[ext] ?? "image/png";
    const data = readFileSync(filePath);
    return `data:${mime};base64,${data.toString("base64")}`;
  });

  // ── PNG 저장 ──────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:savePng", async (e: IpcMainInvokeEvent, base64: unknown, defaultName: unknown) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const result = await dialog.showSaveDialog(win ?? BrowserWindow.getAllWindows()[0], {
      title: "PNG로 저장",
      defaultPath: typeof defaultName === "string" ? defaultName : "export.png",
      filters: [{ name: "PNG 이미지", extensions: ["png"] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    const data = (base64 as string).replace(/^data:image\/png;base64,/, "");
    require("fs").writeFileSync(result.filePath, Buffer.from(data, "base64"));
    return { canceled: false, filePath: result.filePath };
  });

  // ── 공지사항 API (main process fetch — renderer CORS 우회) ───────────────
  const WORKER_BASE = "https://api.tikke.kr";

  // ── 사운드 브라우저 (myinstants 프록시 — renderer CSP 우회) ──────────────
  ipcMain.handle("tikke:sounds:index", async (_e: IpcMainInvokeEvent, lang: unknown, page: unknown) => {
    try {
      const l = typeof lang === "string" && /^[a-z]+$/.test(lang) ? lang : "kr";
      const p = typeof page === "number" && page > 0 ? Math.floor(page) : 1;
      const res = await browserFetch(`${WORKER_BASE}/sounds/index?lang=${l}&page=${p}`);
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return await res.json();
    } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; }
  });
  ipcMain.handle("tikke:sounds:search", async (_e: IpcMainInvokeEvent, q: unknown, page: unknown) => {
    if (typeof q !== "string" || !q.trim()) return { error: "invalid q" };
    try {
      const p = typeof page === "number" && page > 0 ? Math.floor(page) : 1;
      const res = await browserFetch(`${WORKER_BASE}/sounds/search?q=${encodeURIComponent(q.trim())}&page=${p}`);
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return await res.json();
    } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; }
  });

  ipcMain.handle("tikke:connect:ping", async (_e: IpcMainInvokeEvent, token: unknown) => {
    await pingWorker(typeof token === "string" ? token : null);
  });

  ipcMain.handle("tikke:announcement:get", async () => {
    try {
      const res = await browserFetch(`${WORKER_BASE}/announcement`);
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return await res.json();
    } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; }
  });
  ipcMain.handle("tikke:announcement:post", async (_e: IpcMainInvokeEvent, title: unknown, message: unknown) => {
    if (typeof title !== "string" || typeof message !== "string") return { error: "invalid args" };
    const secret = adminSecret();
    if (!secret) return { error: "TIKKE_ADMIN_SECRET 미설정" };
    try {
      const res = await browserFetch(`${WORKER_BASE}/announcement`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${secret}` },
        body: JSON.stringify({ title, message }),
      });
      const data = await res.json() as Record<string, unknown>;
      if (!res.ok) return { error: (data.error as string) ?? `HTTP ${res.status}` };
      return data;
    } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; }
  });
  ipcMain.handle("tikke:announcement:delete", async () => {
    const secret = adminSecret();
    if (!secret) return { error: "관리자 전용 기능입니다(개발 빌드 + TIKKE_ADMIN_SECRET 필요)" };
    try {
      const res = await browserFetch(`${WORKER_BASE}/announcement`, {
        method: "DELETE",
        headers: { "Authorization": `Bearer ${secret}` },
      });
      if (!res.ok) { const d = await res.json() as Record<string, unknown>; return { error: (d.error as string) ?? `HTTP ${res.status}` }; }
      return { ok: true };
    } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; }
  });

  // ── VIP 사용자 관리 ──────────────────────────────────────────────────────
  ipcMain.handle("tikke:vip:check", async (_e: IpcMainInvokeEvent, email: unknown) => {
    if (typeof email !== "string" || !email.trim()) return { vip: false };
    try {
      // 새 워커는 토큰으로 **본인 것만** 답한다(남의 이메일 열거 차단).
      // 구버전 워커는 토큰을 모르고 ?email= 만 본다. 둘 다 보내 배포 순서에 의존하지 않게 한다.
      // (새 워커는 토큰이 있으면 email 쿼리를 무시한다.)
      const { data } = await getSupabaseClient().auth.getSession();
      const token = data.session?.access_token;
      const res = await browserFetch(`${WORKER_BASE}/vip/check?email=${encodeURIComponent(email.trim())}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return { vip: false };
      const d = await res.json() as { vip?: boolean };
      return { vip: !!d.vip };
    } catch { return { vip: false }; }
  });
  ipcMain.handle("tikke:vip:list", async () => {
    const secret = adminSecret();
    if (!secret) return { error: "관리자 전용 기능입니다(개발 빌드 + TIKKE_ADMIN_SECRET 필요)" };
    try {
      const res = await browserFetch(`${WORKER_BASE}/vip/list`, { headers: { "Authorization": `Bearer ${secret}` } });
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return await res.json();
    } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; }
  });
  ipcMain.handle("tikke:vip:add", async (_e: IpcMainInvokeEvent, email: unknown) => {
    if (typeof email !== "string" || !email.trim()) return { error: "email 필수" };
    const secret = adminSecret();
    if (!secret) return { error: "관리자 전용 기능입니다(개발 빌드 + TIKKE_ADMIN_SECRET 필요)" };
    try {
      const res = await browserFetch(`${WORKER_BASE}/vip`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${secret}` },
        body: JSON.stringify({ email: email.trim() }),
      });
      const d = await res.json() as Record<string, unknown>;
      if (!res.ok) return { error: (d.error as string) ?? `HTTP ${res.status}` };
      return d;
    } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; }
  });
  ipcMain.handle("tikke:vip:remove", async (_e: IpcMainInvokeEvent, email: unknown) => {
    if (typeof email !== "string" || !email.trim()) return { error: "email 필수" };
    const secret = adminSecret();
    if (!secret) return { error: "관리자 전용 기능입니다(개발 빌드 + TIKKE_ADMIN_SECRET 필요)" };
    try {
      const res = await browserFetch(`${WORKER_BASE}/vip`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${secret}` },
        body: JSON.stringify({ email: email.trim() }),
      });
      const d = await res.json() as Record<string, unknown>;
      if (!res.ok) return { error: (d.error as string) ?? `HTTP ${res.status}` };
      return d;
    } catch (err) { return { error: err instanceof Error ? err.message : String(err) }; }
  });

  // ── Giphy GIF 검색 (Worker 프록시, 키는 Worker secret) ──────────────────────
  ipcMain.handle("tikke:giphy:search", async (_e: IpcMainInvokeEvent, q: unknown, type: unknown, offset: unknown) => {
    const query = typeof q === "string" ? q.trim() : "";
    const kind = type === "stickers" || type === "clips" ? type : "gifs";
    const off = typeof offset === "number" && offset > 0 ? Math.floor(offset) : 0;
    try {
      const { data } = await getSupabaseClient().auth.getSession();
      const token = data.session?.access_token;
      if (!token) return { error: "로그인이 필요합니다." };
      // query 없으면 worker가 트렌딩 반환
      const res = await browserFetch(
        `${WORKER_BASE}/api/giphy/search?q=${encodeURIComponent(query)}&type=${kind}&limit=24&offset=${off}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const d = await res.json() as Record<string, unknown>;
      if (!res.ok) return { error: (d.error as string) ?? `HTTP ${res.status}` };
      return d;
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // ── TikFinity 선물 스크래핑 ──────────────────────────────────────────────
  ipcMain.handle("tikke:gifts:fetch", async () => {
    try {
      const gifts = await fetchTikfinityGifts();
      return { gifts };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("tikke:gifts:startPolling", (_e: IpcMainInvokeEvent, intervalMs: unknown) => {
    const ms = typeof intervalMs === "number" ? intervalMs : 30 * 60 * 1000; // 기본 30분
    startPolling(ms, (gifts) => {
      const wins = BrowserWindow.getAllWindows();
      for (const win of wins) {
        try { win.webContents.send("tikke:gifts:updated", gifts); } catch { /* 창이 이미 파괴됨 */ }
      }
    });
    return { ok: true };
  });

  ipcMain.handle("tikke:gifts:stopPolling", () => {
    stopPolling();
    return { ok: true };
  });

  ipcMain.handle("tikke:gifts:isPolling", () => isPolling());

  // ── 차단 계정 관리 (개발 빌드 전용 화면) ───────────────────────────────────
  // 시크릿은 화면에서 그때그때 받아 이 호출에만 쓴다. 설정에 저장하지 않는다 —
  // 저장하면 클라우드 동기화를 타고 나가고, 배포본에도 남는다.

  ipcMain.handle("tikke:admin:blocked", async (_e: IpcMainInvokeEvent, req: unknown) => {
    const r = (req ?? {}) as { secret?: string; action?: string; kind?: string; value?: string; email?: string };
    const secret = String(r.secret ?? "").trim();
    if (!secret) return { error: "관리자 키가 필요합니다." };
    const action = r.action === "add" ? "add" : r.action === "remove" ? "remove" : "list";
    // kind 가 없으면 예전 호출(이메일 전용)로 본다 — 화면이 구버전이어도 그대로 동작한다.
    const kind = r.kind === "ip" ? "ip" : r.kind === "tiktokId" ? "tiktokId" : "email";
    const raw = String(r.value ?? r.email ?? "").trim();
    const value = kind === "email" ? raw.toLowerCase()
      : kind === "tiktokId" ? raw.replace(/^@/, "").toLowerCase()
      : raw;
    if (action !== "list") {
      if (kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        return { error: `이메일 형식이 아닙니다: ${value || "(빈 값)"}` };
      }
      // IPv4 / IPv6 둘 다 받는다 — 접속 알림에 IPv6 로 찍히는 사용자가 실제로 있다.
      if (kind === "ip" && !/^[0-9.]+$|^[0-9a-fA-F:]+$/.test(value)) {
        return { error: `IP 형식이 아닙니다: ${value || "(빈 값)"}` };
      }
      if (kind === "tiktokId" && !/^[a-z0-9._]{1,32}$/.test(value)) {
        return { error: `틱톡 아이디 형식이 아닙니다: ${value || "(빈 값)"}` };
      }
    }
    const url = `${WORKER_BASE}${action === "list" ? "/blocked/list" : "/blocked"}`;
    const method = action === "list" ? "GET" : action === "add" ? "POST" : "DELETE";
    try {
      const res = await browserFetch(url, {
        method,
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: action === "list" ? undefined : JSON.stringify({ [kind]: value }),
      } as RequestInit);
      if (res.status === 403) return { error: "관리자 키가 맞지 않습니다." };
      if (!res.ok) return { error: `서버 응답 ${res.status}` };
      const j = (await res.json()) as { emails?: unknown; tiktokIds?: unknown; ips?: unknown };
      const arr = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);
      return { emails: arr(j.emails), tiktokIds: arr(j.tiktokIds), ips: arr(j.ips) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // 접속 기록 역추적 — 이메일/IP/틱톡 아이디 중 하나로 최근 접속을 찾는다.
  // 차단할 대상의 IP 를 앱 안에서 바로 확인하기 위한 것(예전엔 Discord 를 뒤져야 했다).
  ipcMain.handle("tikke:admin:lookup", async (_e: IpcMainInvokeEvent, req: unknown) => {
    const r = (req ?? {}) as { secret?: string; kind?: string; value?: string };
    const secret = String(r.secret ?? "").trim();
    if (!secret) return { error: "관리자 키가 필요합니다." };
    const kind = r.kind === "ip" ? "ip" : r.kind === "tiktokId" ? "tiktokId" : "email";
    const value = String(r.value ?? "").trim();
    if (!value) return { error: "검색어가 필요합니다." };
    try {
      const res = await browserFetch(
        `${WORKER_BASE}/blocked/lookup?${kind}=${encodeURIComponent(value)}`,
        { headers: { Authorization: `Bearer ${secret}` } } as RequestInit,
      );
      if (res.status === 403) return { error: "관리자 키가 맞지 않습니다." };
      if (!res.ok) return { error: `서버 응답 ${res.status}` };
      const j = (await res.json()) as { rows?: unknown };
      return { rows: Array.isArray(j.rows) ? j.rows : [] };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // 마지막 수집분 — 화면이 켜지자마자 빈 목록 대신 이걸 먼저 보여준다.
  ipcMain.handle("tikke:gifts:cached", () => getCachedGifts());

  // ── Overlay ───────────────────────────────────────────────────────────────
  // --- 스트림덱 액션 ---
  ipcMain.handle("tikke:deck:setCatalog", (_e: IpcMainInvokeEvent, list: DeckActionInfo[]) => {
    setDeckCatalog(Array.isArray(list) ? list : []);
  });
  ipcMain.handle("tikke:deck:getInfo", () => ({
    token: getDeckToken(),
    port: overlayServer.getStatus().httpPort,
    layout: getSetting("deckLayout") || "",
  }));
  ipcMain.handle("tikke:deck:rotateToken", () => rotateDeckToken());
  // PiP 창은 별도 renderer라 자기 zustand 스토어를 따로 갖는다. 거기서 액션을 직접 실행하면
  // 본 창이 아니라 PiP의 사본 상태만 바뀐다 → 반드시 main 을 거쳐 본 창으로 보낸다.
  ipcMain.handle("tikke:deck:press", (_e: IpcMainInvokeEvent, id: unknown) => {
    const r = runDeckAction(String(id ?? ""));
    return { ok: r === "ok", reason: r };
  });
  ipcMain.handle("tikke:deck:saveLayout", (_e: IpcMainInvokeEvent, layout: string) => {
    setSetting("deckLayout", typeof layout === "string" ? layout.slice(0, 20000) : "");
  });

  // --- 유튜브 신청곡 ---
  ipcMain.handle("tikke:song:getState", async () => {
    const { getState } = await import("../services/song-request");
    return getState();
  });
  ipcMain.handle("tikke:song:skip", async () => {
    const { skip } = await import("../services/song-request");
    skip(); return { ok: true };
  });
  ipcMain.handle("tikke:song:remove", async (_e: IpcMainInvokeEvent, id: unknown) => {
    const { remove } = await import("../services/song-request");
    remove(String(id ?? "")); return { ok: true };
  });
  // 신청 실패 목록 비우기 — 화면에서 확인한 뒤 지운다.
  ipcMain.handle("tikke:song:clearFailures", async () => {
    const { clearFailures } = await import("../services/song-request");
    clearFailures(); return { ok: true };
  });
  ipcMain.handle("tikke:song:clearBlocked", async () => {
    const { clearBlocked } = await import("../services/song-request");
    clearBlocked(); return { ok: true };
  });
  ipcMain.handle("tikke:song:clear", async () => {
    const { clearQueue } = await import("../services/song-request");
    clearQueue(); return { ok: true };
  });
  ipcMain.handle("tikke:song:resend", async () => {
    const { resend } = await import("../services/song-request");
    resend(); return { ok: true };
  });
  // 오버레이가 재생 상태를 알려 준다(플레이 시작/종료/자동재생 차단)
  ipcMain.handle("tikke:song:report", async (_e: IpcMainInvokeEvent, state: unknown) => {
    const v = String(state ?? "");
    if (v !== "playing" && v !== "ended" && v !== "blocked" && v !== "paused") return { ok: false };
    const { reportPlayback } = await import("../services/song-request");
    reportPlayback(v); return { ok: true };
  });

  // 방송인이 그 곡을 직접 차단한다 — 넘기기와 분리돼 있다(넘기면 차단되지 않는다)
  ipcMain.handle("tikke:song:block", async (_e: IpcMainInvokeEvent, videoId?: unknown) => {
    const v = videoId === undefined ? undefined : String(videoId ?? "");
    const { block } = await import("../services/song-request");
    block(v || undefined); return { ok: true };
  });

  // 검색 구성요소(yt-dlp) 강제 재설치 — 자동 갱신(3주 낡음·차단 감지)이 못 잡는
  // 손상 상태에서 방송인이 직접 빠져나올 통로. 음원 추출 화면의 "다시 설치"와 같은 역할.
  ipcMain.handle("tikke:song:reinstall", async () => {
    const { ensureYtdlp } = await import("../services/ytmp3-service");
    const ok = await ensureYtdlp((l) => console.log("[song]", l.trim()), true);
    return { ok };
  });

  // 방송인이 앱에서 직접 곡을 담는다 — 검색어 또는 유튜브 링크
  ipcMain.handle("tikke:song:add", async (_e: IpcMainInvokeEvent, query: unknown) => {
    const q = String(query ?? "").trim();
    if (!q) return { ok: false, reason: "not-found" };
    const { requestByHost } = await import("../services/song-request");
    return requestByHost(q, "방송인");
  });

  // 앱의 재생/일시정지 버튼 → 오버레이. 자동재생이 막히면 TTLS 안에서 카드를 클릭하기
  // 어려워서 앱에서 풀 수 있어야 한다.
  ipcMain.handle("tikke:song:control", (_e: IpcMainInvokeEvent, action: unknown) => {
    const a = String(action ?? "");
    if (a !== "play" && a !== "pause") return { ok: false };
    overlayServer.broadcast({ type: "song-request-control", action: a } as never);
    void cloudOverlayService.broadcastMessage({ type: "song-request-control", action: a } as never);
    return { ok: true };
  });

  ipcMain.handle("tikke:overlay:getStatus", () => overlayServer.getStatus());
  ipcMain.handle("tikke:overlay:getUrls", () => overlayServer.getUrls());

  ipcMain.handle("tikke:overlay:reloadAll", () => {
    overlayServer.broadcast({ type: "reload" });
    void cloudOverlayService.broadcastMessage({ type: "reload" });
  });

  ipcMain.handle("tikke:overlay:send", (_e: IpcMainInvokeEvent, msg: unknown) => {
    if (!isValidOverlayMessage(msg)) return { error: "잘못된 메시지 형식입니다." };
    const overlayMsg = msg as OverlayMessage;
    // giphy: 슬롯별 고정 상태 캐시(재연결 복원), clear는 해당 슬롯 캐시 삭제
    if (overlayMsg.type === "giphy-show") lastSyncCache.set(`giphy-show-${overlayMsg.slot ?? 1}`, overlayMsg);
    else if (overlayMsg.type === "giphy-clear") lastSyncCache.delete(`giphy-show-${overlayMsg.slot ?? 1}`);
    // 레벨업 상패: 인스턴스별 설정 캐시 (상패 하나당 개별 URL, 동적 추가). nickname 비면(=삭제) 캐시 제거.
    else if (overlayMsg.type === "card-config" || overlayMsg.type === "plaque-config" || overlayMsg.type === "bar-config") {
      const k = `${overlayMsg.type}-${(overlayMsg as { inst?: string }).inst ?? 1}`;
      if (String((overlayMsg as { nickname?: string }).nickname ?? "").trim()) lastSyncCache.set(k, overlayMsg);
      else lastSyncCache.delete(k);
    }
    else if (overlayMsg.type === "overlay-config") {
      // 오버레이별 UI 설정 — target별 캐시 (재연결 시 복원)
      const t = (overlayMsg as { target?: string }).target;
      if (t) lastSyncCache.set(`overlay-config-${t}`, overlayMsg);
    }
    else if (/^(card|plaque|bar)-config$/.test(overlayMsg.type)) {
      // 레벨업 상패/카드/표시 — 슬롯(inst)마다 설정이 다르므로 inst 별로 캐시한다.
      // 예전엔 SYNC_TYPES 에 없어 로컬 재연결·새로고침 때 슬롯 설정이 복원되지 않았다
      // (클라우드 OverlayRoom 은 이미 inst 별로 재전송하고 있었다 — 로컬만 빠져 있던 비대칭).
      const inst = String((overlayMsg as { inst?: string; slot?: string }).inst
        ?? (overlayMsg as { slot?: string }).slot ?? "1");
      lastSyncCache.set(`${overlayMsg.type}-${inst}`, overlayMsg);
    }
    else if (SYNC_TYPES.has(overlayMsg.type)) lastSyncCache.set(overlayMsg.type, overlayMsg);
    overlayServer.broadcast(overlayMsg);
    void cloudOverlayService.broadcastMessage(overlayMsg);
  });

  // Forward translation_result from Chrome STT → local WS (LIVE Studio) + cloud WS
  overlayServer.onClientMessage((raw, sender) => {
    const msg = raw as { type?: string; original?: string; translations?: Record<string, string> };
    if (msg.type !== "translation_result" || !msg.original) return;
    // 진단용 — Chrome 창이 실제로 음성을 받아 번역까지 했는지 여부. 마이크가 막히면 여기까지 안 온다.
    lastSttAt = Date.now();
    lastSttOriginal = msg.original;
    lastSttTransLangs = Object.keys(msg.translations ?? {}).length;
    const s = getAllSettings();
    const style = buildTranslationStyle(s);
    const translationMsg = {
      type: "translation",
      payload: { subtitle: { original: msg.original, translations: msg.translations ?? {} }, style },
    } as unknown as OverlayMessage;

    // Chrome(sender) 제외하고 나머지 local WS 클라이언트(LIVE Studio 등)에 전달
    overlayServer.broadcastExcept(sender, translationMsg);
    // 클라우드 WS로도 전달
    void cloudOverlayService.broadcastMessage(translationMsg);
  });

  // Push cached sync states (menu_board_sync, timer_sync) to every newly connected WS client
  overlayServer.onClientConnect((send) => {
    for (const msg of lastSyncCache.values()) {
      try { send(msg); } catch {}
    }
  });

  // Push current translation style config to every newly connected WS client
  overlayServer.onClientConnect((send) => {
    const s = getAllSettings();
    send({
      type: "translation_config" as OverlayMessage["type"],
      payload: buildTranslationStyle(s),
    } as unknown as OverlayMessage);
  });

  // 신청곡 현재 상태를 새 WS 클라이언트에 push — 없으면 오버레이를 새로 열거나 새로고침했을 때
  // 다음 곡이 담길 때까지 화면이 비어 있다(지금 나가는 곡이 있어도 안 보인다).
  overlayServer.onClientConnect((send) => {
    void import("../services/song-request").then((m) => {
      try { m.resend(); } catch { /* 상태가 없으면 무시 */ }
    });
    void send;
  });

  // Push anchor badge config to every newly connected WS client (재연결/새로고침 시 설정 복원)
  overlayServer.onClientConnect((send) => {
    const s = getAllSettings();
    send({
      type: "anchor-badge-config",
      theme: String(s.anchorBadgeTheme ?? "pop"),
      show: {
        tier: s.anchorBadgeShowTier !== false,
        time: s.anchorBadgeShowTime !== false,
      },
    } as unknown as OverlayMessage);
  });

  // Push top donor current state + settings to every newly connected WS client
  overlayServer.onClientConnect((send) => {
    const top = topDonorService.getCurrentTop();
    const overlayEntries = [
      ["top-donor-a", "a"],
      ["top-donor-b", "b"],
      ["top-gift",    "anim"],
      ["top-donor-c", "c"],
      ["top-donor-d", "d"],
      ["top-donor-e", "e"],
      ["top-donor-f", "f"],
      ["top-donor-g", "g"],
      ["top-donor-h", "h"],
      ["top-donor-i", "i"],
      ["top-donor-j", "j"],
    ] as const;
    for (const [type, dbKey] of overlayEntries) {
      try {
        const raw = getDb().getSettings(`topDonor:${dbKey}:settings`);
        if (raw) send({ type, action: "settings", data: JSON.parse(raw) } as unknown as OverlayMessage);
      } catch {}
      if (top) {
        send({ type, action: "update", data: top } as unknown as OverlayMessage);
      }
    }
  });

  // 오버레이 클라이언트 연결/해제 → renderer 푸시 (Chrome 창 감지용)
  overlayServer.onOverlayClientChange((overlayId, connected) => {
    for (const win of BrowserWindow.getAllWindows()) {
      try { win.webContents.send("tikke:overlay:clientChange", { overlayId, connected }); } catch {}
    }
  });

  // ── Overlay Rules ─────────────────────────────────────────────────────────
  ipcMain.handle("tikke:overlayRules:list", () => overlayRulesService.getRules());

  ipcMain.handle("tikke:overlayRules:add", (_e: IpcMainInvokeEvent, rule: unknown) => {
    if (!isValidOverlayRule(rule)) return { error: "잘못된 규칙 데이터입니다." };
    overlayRulesService.addRule(rule as OverlayRule);
    return {};
  });

  ipcMain.handle("tikke:overlayRules:delete", (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id === "string") overlayRulesService.removeRule(id);
  });

  ipcMain.handle("tikke:overlayRules:toggle", (_e: IpcMainInvokeEvent, id: unknown, enabled: unknown) => {
    if (typeof id === "string" && typeof enabled === "boolean") overlayRulesService.toggleRule(id, enabled);
  });

  ipcMain.handle("tikke:overlayRules:newId", () => randomUUID());

  // ── 선물 영상 파일 (video 규칙용, userData/gift-videos) ─────────────────────
  const giftVideoDir = (): string => {
    const dir = require("path").join(app.getPath("userData"), "gift-videos") as string;
    const fs = require("fs") as typeof import("fs");
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const readGiftVideos = (): Array<{ id: string; name: string; file: string; category?: string }> => {
    try {
      const list = JSON.parse(String(getSetting("giftVideoFiles") || "[]")) as unknown;
      return Array.isArray(list) ? list as Array<{ id: string; name: string; file: string; category?: string }> : [];
    } catch { return []; }
  };

  ipcMain.handle("tikke:videoFx:list", () => readGiftVideos());

  ipcMain.handle("tikke:videoFx:add", async (e: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const result = await dialog.showOpenDialog(win ?? BrowserWindow.getAllWindows()[0], {
      title: "영상 파일 선택",
      filters: [{ name: "영상 파일", extensions: ["mp4", "webm"] }],
      properties: ["openFile", "multiSelections"],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true };
    const fs = require("fs") as typeof import("fs");
    const path = require("path") as typeof import("path");
    const dir = giftVideoDir();
    const entries: Array<{ id: string; name: string; file: string; category?: string }> = [];
    const skipped: string[] = [];
    for (const src of result.filePaths) {
      if (fs.statSync(src).size > 200 * 1024 * 1024) { skipped.push(path.basename(src)); continue; }
      const id = randomUUID();
      const file = `${id}${path.extname(src).toLowerCase()}`;
      fs.copyFileSync(src, path.join(dir, file));
      entries.push({ id, name: path.basename(src), file });
    }
    if (entries.length === 0) return { error: "200MB 이하 영상만 등록 가능합니다." };
    setSetting("giftVideoFiles", JSON.stringify([...readGiftVideos(), ...entries]));
    return { entry: entries[0], entries, skipped };
  });

  ipcMain.handle("tikke:videoFx:setCategory", (_e: IpcMainInvokeEvent, id: unknown, category: unknown) => {
    if (typeof id !== "string") return;
    const cat = String(category ?? "").trim().slice(0, 30);
    const next = readGiftVideos().map((v) => (v.id === id ? { ...v, category: cat } : v));
    setSetting("giftVideoFiles", JSON.stringify(next));
  });

  ipcMain.handle("tikke:videoFx:delete", (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== "string") return;
    const fs = require("fs") as typeof import("fs");
    const path = require("path") as typeof import("path");
    const list = readGiftVideos();
    const target = list.find((v) => v.id === id);
    if (target) { try { fs.unlinkSync(path.join(giftVideoDir(), target.file)); } catch {} }
    setSetting("giftVideoFiles", JSON.stringify(list.filter((v) => v.id !== id)));
  });

  // ── 시그니처 룰렛 (배너·음원 등록, userData/sig-roulette) ───────────────────
  ipcMain.handle("tikke:sigRoulette:list", () => readSigItems());

  ipcMain.handle("tikke:sigRoulette:addBanners", async (e: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const result = await dialog.showOpenDialog(win ?? BrowserWindow.getAllWindows()[0], {
      title: "시그니처 배너 이미지 선택",
      filters: [{ name: "이미지", extensions: SIG_IMAGE_EXT }],
      properties: ["openFile", "multiSelections"],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true };
    return addSigBanners(result.filePaths);
  });

  ipcMain.handle("tikke:sigRoulette:pickFile", async (e: IpcMainInvokeEvent, id: unknown, kind: unknown) => {
    if (typeof id !== "string" || (kind !== "image" && kind !== "audio")) return { error: "잘못된 요청입니다." };
    const win = BrowserWindow.fromWebContents(e.sender);
    const result = await dialog.showOpenDialog(win ?? BrowserWindow.getAllWindows()[0], {
      title: kind === "image" ? "배너 이미지 선택" : "시그니처 음원 선택",
      filters: [kind === "image" ? { name: "이미지", extensions: SIG_IMAGE_EXT } : { name: "음원", extensions: SIG_AUDIO_EXT }],
      properties: ["openFile"],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true };
    return setSigFile(id, kind, result.filePaths[0]);
  });

  ipcMain.handle("tikke:sigRoulette:update", (_e: IpcMainInvokeEvent, id: unknown, patch: unknown) => {
    if (typeof id !== "string" || !patch || typeof patch !== "object") return readSigItems();
    return updateSigItem(id, patch as { name?: unknown; weight?: unknown; clearAudio?: unknown });
  });

  ipcMain.handle("tikke:sigRoulette:delete", (_e: IpcMainInvokeEvent, id: unknown) =>
    typeof id === "string" ? deleteSigItem(id) : readSigItems());

  // ── Commands ──────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:commands:list", () => commandService.getCommands());
  ipcMain.handle("tikke:commands:logs", () => commandService.getRecentLogs());

  ipcMain.handle("tikke:commands:add", (_e: IpcMainInvokeEvent, cmd: unknown) => {
    if (!isValidCommand(cmd)) return { error: "잘못된 명령어 데이터입니다." };
    return commandService.addCommand(cmd as Command);
  });

  ipcMain.handle("tikke:commands:update", (_e: IpcMainInvokeEvent, cmd: unknown) => {
    if (!isValidCommand(cmd)) return { error: "잘못된 명령어 데이터입니다." };
    commandService.updateCommand(cmd as Command);
    return {};
  });

  ipcMain.handle("tikke:commands:delete", (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id === "string") commandService.removeCommand(id);
  });

  ipcMain.handle("tikke:commands:toggle", (_e: IpcMainInvokeEvent, id: unknown, enabled: unknown) => {
    if (typeof id === "string" && typeof enabled === "boolean") commandService.toggleCommand(id, enabled);
  });

  ipcMain.handle("tikke:commands:newId", () => randomUUID());

  // kill switch — 명령어/규칙 전체 활성화 토글
  ipcMain.handle("tikke:commands:setGlobalEnabled", (_e: IpcMainInvokeEvent, enabled: unknown) => {
    if (typeof enabled === "boolean") commandService.setGlobalEnabled(enabled);
  });
  ipcMain.handle("tikke:overlayRules:setGlobalEnabled", (_e: IpcMainInvokeEvent, enabled: unknown) => {
    if (typeof enabled === "boolean") overlayRulesService.setGlobalEnabled(enabled);
  });

  // ── TTS ───────────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:tts:synthesize", async (_e: IpcMainInvokeEvent, req: unknown) => {
    return synthesizeExternalTTS(req);
  });

  ipcMain.handle("tikke:tts:tiktokLogin", async (e: IpcMainInvokeEvent) => {
    return openTikTokLoginWindow(BrowserWindow.fromWebContents(e.sender));
  });

  // ── Tikketonic 로컬 TTS ─────────────────────────────────────────────────
  ipcMain.handle("tikke:tikketonic:status", () => tikketonic.getStatus());
  ipcMain.handle("tikke:tikketonic:checkInstalled", () => tikketonic.checkInstalled());
  ipcMain.handle("tikke:tikketonic:voices", () => tikketonic.getCommercialVoices());
  // 스로틀된 로그 송신기 — 100ms 윈도우, 8KB 최대 버퍼
  function createThrottledLog(win: BrowserWindow | null): (line: string) => void {
    let buf = "";
    let timer: NodeJS.Timeout | null = null;
    const flush = (): void => {
      if (!buf) return;
      const payload = buf;
      buf = "";
      try { if (win && !win.isDestroyed()) win.webContents.send("tikke:tikketonic:installLog", payload); } catch {}
    };
    return (line: string): void => {
      buf += line;
      if (buf.length > 8 * 1024) buf = buf.slice(-8 * 1024);
      if (!timer) {
        timer = setTimeout(() => { timer = null; flush(); }, 100);
      }
    };
  }

  ipcMain.handle("tikke:tikketonic:install", (e: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const safeLog = createThrottledLog(win);
    return tikketonic.installSupertonic(safeLog);
  });
  ipcMain.handle("tikke:tikketonic:start", (e: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const safeLog = createThrottledLog(win);
    const safePush = (result: { ok: boolean; error?: string }): void => {
      try { if (win && !win.isDestroyed()) win.webContents.send("tikke:tikketonic:started", result); } catch {}
    };
    void tikketonic.startServer(safeLog)
      .then((r) => safePush(r))
      .catch((e2: unknown) => safePush({ ok: false, error: String(e2) }));
    return { ok: true, status: "starting" };
  });
  ipcMain.handle("tikke:tikketonic:stop", () => { tikketonic.stopServer(); return { ok: true }; });
  ipcMain.handle("tikke:tikketonic:openLog", () => {
    const p = tikketonic.getLogFilePath();
    if (!p) return { ok: false };
    try { void shell.showItemInFolder(p); return { ok: true, path: p }; } catch (e) { return { ok: false, error: String(e) }; }
  });

  // ── 유튜브 음원 추출 (ytmp3) ─────────────────────────────────────────────
  ipcMain.handle("tikke:ytmp3:checkInstalled", () => ytmp3.checkInstalled());
  ipcMain.handle("tikke:ytmp3:install", (e: IpcMainInvokeEvent, force?: unknown) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const safeLog = (line: string): void => {
      try { if (win && !win.isDestroyed()) win.webContents.send("tikke:ytmp3:log", line); } catch {}
    };
    return ytmp3.install(safeLog, force === true);
  });
  ipcMain.handle("tikke:ytmp3:extract", (e: IpcMainInvokeEvent, url: string) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const safeSend = (ch: string, payload: unknown): void => {
      try { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); } catch {}
    };
    return ytmp3.extract(
      String(url ?? ""),
      (pct) => safeSend("tikke:ytmp3:progress", pct),
      (line) => safeSend("tikke:ytmp3:log", line),
    );
  });
  ipcMain.handle("tikke:ytmp3:cancel", () => ytmp3.cancel());
  ipcMain.handle("tikke:ytmp3:trim", (_e: IpcMainInvokeEvent, filePath: string, startSec: number, endSec: number, volumePct?: number) =>
    ytmp3.trim(String(filePath ?? ""), Number(startSec), Number(endSec), Number(volumePct ?? 100)));
  ipcMain.handle("tikke:ytmp3:showInFolder", (_e: IpcMainInvokeEvent, filePath: string) => {
    try { shell.showItemInFolder(String(filePath ?? "")); return { ok: true }; } catch (err) { return { ok: false, error: String(err) }; }
  });

  ipcMain.handle("tikke:tts:supertoneLogin", async (e: IpcMainInvokeEvent) => {
    return openSupertoneLoginWindow(BrowserWindow.fromWebContents(e.sender));
  });

  // 임시 — 세션 클리어(로그아웃). 새 유저 로그인 화면 확인용.
  ipcMain.handle("tikke:tts:supertoneLogout", async () => {
    try {
      await session.fromPartition("persist:supertone-tts").clearStorageData();
      setSetting("ttsSupertoneToken", "");
      _supertoneTokenCache = null;
      return { ok: true };
    } catch (err) {
      return { error: String(err) };
    }
  });

  ipcMain.handle("tikke:tts:supertoneVoices", async () => {
    try {
      const res = await fetch("https://play.voiceapi.net/voice/get-public-voices?pageSize=499", {
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return { error: `HTTP ${res.status}` };
      const data = await res.json() as { items?: unknown[] };
      return { items: data.items ?? [] };
    } catch (e) {
      return { error: (e as Error).message };
    }
  });

  // Typecast 한국어 보이스 목록 — Worker 프록시(한국어 필터 + 캐시)
  ipcMain.handle("tikke:tts:typecastVoices", async () => {
    try {
      const { data } = await getSupabaseClient().auth.getSession();
      const token = data.session?.access_token;
      if (!token) return { error: "로그인이 필요합니다." };
      const res = await fetch(`${WORKER_BASE}/api/tts/typecast/voices`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return await res.json();
    } catch (e) {
      return { error: (e as Error).message };
    }
  });

  ipcMain.handle("tikke:tts:supertoneCustomVoices", async (_e, token: unknown) => {
    if (typeof token !== "string" || !token) return { error: "no_token" };
    try {
      const res = await fetch("https://play.voiceapi.net/voice/get-custom-voices?pageSize=499", {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return { error: `HTTP ${res.status}` };
      const data = await res.json() as { items?: unknown[] };
      return { items: data.items ?? [] };
    } catch (e) {
      return { error: (e as Error).message };
    }
  });

  // 임시 디버그: 클로닝 voice + 멀티 스타일 확인
  ipcMain.handle("tikke:tts:supertoneDebug", async () => {
    const token = _supertoneTokenCache;
    if (!token) return { error: "no_token" };
    const fetchEmb = async (ids: string[]) => {
      const r = await fetch("https://play.voiceapi.net/voice/get-supertonic-embeddings-by-ids", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ voiceIds: ids }),
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) return { error: `emb ${r.status}` };
      return await r.json() as {
        items?: Array<{ id: string; styles?: Array<{ style: string; embeddings?: Array<{ model: string; language: string }> }> }>
      };
    };
    try {
      // 1. 커스텀(클로닝) voice
      const customRes = await fetch("https://play.voiceapi.net/voice/get-custom-voices?pageSize=499", {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      });
      const customData = customRes.ok
        ? await customRes.json() as { items?: Array<{ id: string; name: string }> }
        : { items: [] };
      const customVoices = customData.items ?? [];

      let cloneResult: unknown = "클로닝 voice 없음";
      if (customVoices.length > 0) {
        const cIds = customVoices.slice(0, 5).map(v => v.id);
        const cEmb = await fetchEmb(cIds);
        if ("error" in cEmb) {
          cloneResult = { embeddings_error: cEmb.error, note: "클로닝 voice는 임베딩 API 미지원 가능" };
        } else {
          cloneResult = (cEmb.items ?? []).map(item => {
            const v = customVoices.find(c => c.id === item.id);
            return {
              name: v?.name,
              styles: (item.styles ?? []).map(s => ({
                style: s.style,
                models: (s.embeddings ?? []).map(e => `${e.model}/${e.language}`),
              })),
            };
          });
        }
      }

      // 2. 멀티 스타일 — public voice 50개 스캔해서 style 2개 이상 찾기
      const pubRes = await fetch("https://play.voiceapi.net/voice/get-public-voices?pageSize=50", {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      });
      const pubData = await pubRes.json() as { items?: Array<{ id: string; name: string; styles?: unknown[] }> };
      const pubVoices = pubData.items ?? [];
      // get-public-voices 응답 자체의 styles 배열 길이로 멀티스타일 후보 추림
      const styleCount = pubVoices.map(v => ({ name: v.name, styleCount: (v.styles ?? []).length }));
      const multiStyleCandidates = pubVoices.filter(v => (v.styles ?? []).length > 1).slice(0, 3);

      let multiStyleEmb: unknown = "멀티 스타일 voice 없음 (전부 단일 스타일)";
      if (multiStyleCandidates.length > 0) {
        const mEmb = await fetchEmb(multiStyleCandidates.map(v => v.id));
        if (!("error" in mEmb)) {
          multiStyleEmb = (mEmb.items ?? []).map(item => {
            const v = multiStyleCandidates.find(c => c.id === item.id);
            return {
              name: v?.name,
              styles: (item.styles ?? []).map(s => s.style),
            };
          });
        }
      }

      return {
        custom_voice_count: customVoices.length,
        clone_embeddings: cloneResult,
        public_style_distribution: styleCount.slice(0, 10),
        max_styles_in_public: Math.max(0, ...pubVoices.map(v => (v.styles ?? []).length)),
        multi_style_embeddings: multiStyleEmb,
      };
    } catch (e) {
      return { error: (e as Error).message };
    }
  });

  // Tikketone 스트리밍 합성 — 문장별 청크를 렌더러로 전송
  ipcMain.handle("tikke:tts:tikketoneStream", (event, req: { text?: string; voiceId?: string; speed?: number }) => {
    const invId = Math.random().toString(36).slice(2);
    const channel = `tikke:tts:streamChunk:${invId}`;

    void (async () => {
      try {
        const body: Record<string, unknown> = { text: req.text ?? "" };
        if (req.voiceId) body.voiceId = req.voiceId;
        if (req.speed) body.speed = req.speed;

        const res = await fetch("http://127.0.0.1:18183/synthesize_stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(120000),
        });

        if (!res.ok) {
          // 503 등 오류 — JSON body에서 error 메시지 추출
          let errMsg = `HTTP ${res.status}`;
          try {
            const data = await res.json() as { error?: string };
            if (data.error) errMsg = data.error;
          } catch { /* body 파싱 실패 무시 */ }
          event.sender.send(channel, { error: errMsg, done: true });
          return;
        }
        if (!res.body) {
          event.sender.send(channel, { error: "스트림 없음", done: true });
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            try {
              const chunk = JSON.parse(line.slice(6)) as Record<string, unknown>;
              event.sender.send(channel, chunk);
            } catch { /* 파싱 실패 무시 */ }
          }
        }
        // 스트림 종료
        event.sender.send(channel, { done: true });
      } catch (err) {
        event.sender.send(channel, { error: String(err), done: true });
      }
    })();

    return invId;
  });

  // Tikketone 클로닝 보이스 목록
  ipcMain.handle("tikke:tts:tikketoneVoices", async () => {
    try {
      const res = await fetch("http://127.0.0.1:18183/voices", { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return { error: `HTTP ${res.status}` };
      const data = await res.json() as { voices?: unknown[] };
      return { voices: data.voices ?? [] };
    } catch {
      return { error: "Tikketone이 실행 중이지 않습니다." };
    }
  });

  // ── Qwen3-TTS 로컬 서버 ───────────────────────────────────────────────────
  ipcMain.handle("tikke:tts:qwenHealth", async () => qwenTTSHealth());

  ipcMain.handle("tikke:tts:qwenVoices", async () => qwenTTSVoices());

  ipcMain.handle("tikke:tts:qwenSynthesize", async (
    _e: IpcMainInvokeEvent,
    req: { text?: string; voiceId?: string; speed?: number; format?: "wav" | "mp3" }
  ) => {
    const text = String(req?.text ?? "").trim();
    if (!text) return { error: "text required" };
    return qwenTTSSynthesize(
      text,
      req?.voiceId ?? "default",
      req?.speed ?? 1.0,
      req?.format ?? "wav",
    );
  });

  ipcMain.handle("tikke:qwen:saveVoicePrompt", async (
    _e: IpcMainInvokeEvent,
    opts: { voiceId: string; displayName: string; refText: string; wavBuffer: ArrayBuffer }
  ) => {
    return saveVoicePrompt(opts);
  });

  ipcMain.handle("tikke:qwen:deleteVoice", async (
    _e: IpcMainInvokeEvent,
    voiceId: string
  ) => {
    return deleteCloneVoice(voiceId);
  });

  ipcMain.handle("tikke:qwen:getConfig", async () => getQwenConfig());

  ipcMain.handle("tikke:qwen:switchModel", async (
    _e: IpcMainInvokeEvent,
    modelPath: string
  ) => {
    if (typeof modelPath !== "string" || !modelPath.trim()) return { ok: false, error: "modelPath required" };
    return switchQwenModel(modelPath.trim());
  });

  // ── Cloud Overlay ─────────────────────────────────────────────────────────
  ipcMain.handle("tikke:cloudOverlay:getUrls", () => cloudOverlayService.getUrls());
  ipcMain.handle("tikke:cloudOverlay:getHealth", () => cloudOverlayService.getHealth());
  ipcMain.handle("tikke:cloudOverlay:getRoomKey", () => cloudOverlayService.getRoomKey());
  ipcMain.handle("tikke:cloudOverlay:setRoomKey", (_e, key: unknown) => {
    if (typeof key === "string" && /^[a-z0-9]{8,16}$/.test(key)) cloudOverlayService.setRoomKey(key);
  });
  ipcMain.handle("tikke:cloudOverlay:broadcast", (_e, msg: unknown) => {
    void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
  });

  // ── Cloud Sync ────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:cloud:push", async () => pushSettingsToCloud());
  ipcMain.handle("tikke:cloud:pull", async () => pullSettingsFromCloud());

  // ── STT ───────────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:stt:recognize", async (_e: IpcMainInvokeEvent, data: unknown) => {
    if (!(data instanceof ArrayBuffer) && !Buffer.isBuffer(data)) {
      return { text: "", error: "잘못된 오디오 데이터 형식" };
    }
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(new Uint8Array(data as ArrayBuffer));
    const userKey = getSetting("speechGoogleApiKey") as string | undefined;
    return recognizePCM(buf, "ko-KR", userKey || undefined);
  });

  // ── Shell ─────────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:shell:openExternal", (_e: IpcMainInvokeEvent, url: unknown) => {
    // startsWith("http") 만 보면 "httpx:", "http-evil:" 같은 커스텀 스킴도 통과해
    // OS 핸들러가 실행된다. 실제 스킴을 파싱해 http/https 만 연다.
    if (typeof url !== "string") return;
    try {
      const proto = new URL(url).protocol;
      if (proto !== "http:" && proto !== "https:") return;
    } catch { return; }
    void shell.openExternal(url);
  });

  // ── Translation (main process fetch — no CORS) ───────────────────────────
  ipcMain.handle("tikke:translate", async (_e: IpcMainInvokeEvent, text: unknown, source: unknown, target: unknown) => {
    if (typeof text !== "string" || typeof source !== "string" || typeof target !== "string") {
      return { text: "", error: "잘못된 인수" };
    }
    try {
      // 무료 번역 엔드포인트가 client=gtx 를 막기 시작했다 — 같은 IP에서 gtx 는 429,
      // 다른 client 는 200. 살아 있는 것부터 시도하고 막히면 다음 후보로 넘어간다.
      // 응답 형식이 같아 파싱은 그대로 쓴다.
      // 성공한 client 부터 시작한다. 매번 죽은 것부터 두드리면 요청이 3배로 늘어 차단을 더 부른다.
      let lastError = "";
      // 시작 지점은 이 호출 안에서 고정한다. 동시에 다른 번역이 성공해 인덱스를 바꾸면
      // 같은 client 를 두 번 두드리고 멀쩡한 후보를 건너뛴다.
      const startIdx = translateClientIdx;
      for (let k = 0; k < TRANSLATE_CLIENTS.length; k++) {
        const idx = (startIdx + k) % TRANSLATE_CLIENTS.length;
        const url = new URL("https://translate.googleapis.com/translate_a/single");
        url.searchParams.set("client", TRANSLATE_CLIENTS[idx]);
        url.searchParams.set("sl", source);
        url.searchParams.set("tl", target);
        url.searchParams.set("dt", "t");
        url.searchParams.set("q", text);
        try {
          const res = await browserFetch(url.toString());
          if (!res.ok) { lastError = `HTTP ${res.status}`; continue; }
          // 차단 페이지가 200 으로 오는 경우가 있어 파싱 실패도 다음 후보로 넘긴다
          const data = (await res.json()) as [string, ...unknown[]][][][];
          const translated = data[0].map((s) => String(s[0] ?? "")).join("").trim();
          translateClientIdx = idx;
          return { text: translated };
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e);
        }
      }
      return { text: "", error: lastError || "번역 실패" };
    } catch (err) {
      return { text: "", error: err instanceof Error ? err.message : String(err) };
    }
  });

  // ── League Cutoffs ────────────────────────────────────────────────────────
  ipcMain.handle("tikke:league:cutoffs", async () => {
    // 리그 조각컷 — 워커 /league/cutoffs 단일 출처.
    // 예전엔 여기서 Supabase를 직접 쿼리하고 자체 정리(최신값 채택)를 했는데, 워커 serve와 로직이
    // 갈라져 같은 데이터가 화면마다 다르게 보였다. 재구성 규칙(시간 정규화/에코 제거/이상치 배제/
    // 단조 하한 리프트)은 worker routes/cutoffs.ts에만 두고 여기서는 결과를 그대로 받는다.
    try {
      const res = await browserFetch("https://api.tikke.kr/league/cutoffs");
      if (!res.ok) return { error: `워커 HTTP ${res.status}` };
      const data = await res.json() as Record<string, unknown>;
      if (!data || typeof data !== "object" || (data as { error?: unknown }).error)
        return { error: String((data as { error?: unknown })?.error ?? "데이터 없음") };
      if (Object.keys(data).length === 0) return { error: "데이터 없음" };
      return { data, usingFallback: false };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // 연결 계정의 리그 tier 조회 — Tikke user_league_data
  ipcMain.handle("tikke:league:userTier", async (_e: IpcMainInvokeEvent, username: unknown) => {
    if (!username || typeof username !== "string") return { error: "username 없음" };
    const sbUrl = "https://ihdubmvdpggiecnmhpsu.supabase.co";
    const sbKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";
    try {
      const res = await browserFetch(
        `${sbUrl}/rest/v1/user_league_data?unique_id=eq.${encodeURIComponent(username)}&order=updated_at.desc&limit=1`,
        { headers: { "apikey": sbKey, "Authorization": `Bearer ${sbKey}` } }
      );
      if (!res.ok) return { error: `HTTP ${res.status}` };
      const rows = await res.json() as { class_type?: number }[];
      const classType = rows[0]?.class_type ?? null;
      return { classType };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });


  // L3 — rank_type 다양화: 임의 rank_type으로 fetchRank 호출
  // 0=Hourly, 1=Weekly, 2=HourlyStar, 4=WeeklyRising, 5=WeeklyRookie,
  // 8=Daily, 9=FirstGift, 10=Game, 12=HallOfFame, 13=RankLeague
  ipcMain.handle("tikke:league:fetchRank", async (_e: IpcMainInvokeEvent, opts: unknown) => {
    const o = (opts ?? {}) as { rankType?: number; roomId?: string; anchorId?: string; raw?: boolean };
    const info = tikLiveService.getLastRoomInfo();
    const roomId = o.roomId ?? info?.roomId;
    const anchorId = o.anchorId ?? info?.anchorId;
    if (!roomId || !anchorId) return { error: "라이브 미연결 (roomId/anchorId 필요)" };
    const rankType = typeof o.rankType === "number" ? o.rankType : 8;
    const sessionId = String(getSetting("tiktokSessionId") ?? "");
    try {
      if (o.raw) {
        const { captureRankRaw } = await import("../services/rank-browser");
        const raw = await captureRankRaw(sessionId, roomId, anchorId, rankType);
        return { ok: true, rankType, raw };
      }
      const { fetchRankViaBrowser } = await import("../services/rank-browser");
      const entries = await fetchRankViaBrowser(sessionId, roomId, anchorId, rankType);
      return { ok: true, rankType, entries };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // AP7 — 연결된 앵커 리그 배지 (class_type + tier + 현재 점수 + 백분위)
  ipcMain.handle("tikke:anchor:getLeagueBadge", async (_e: IpcMainInvokeEvent, opts: unknown) => {
    const o = (opts ?? {}) as { uniqueId?: string; displayId?: string };
    const uid = (o.uniqueId ?? "").trim();
    const did = (o.displayId ?? "").trim();
    if (!uid && !did) return { error: "uniqueId 또는 displayId 필요" };

    const sbUrl = "https://ihdubmvdpggiecnmhpsu.supabase.co";
    const sbKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";
    const headers = { apikey: sbKey, Authorization: `Bearer ${sbKey}` };

    try {
      // 1) user_league_data — class_type / league_tier_id / score (가장 최근값)
      // user_league_data.unique_id에는 displayId(@핸들)가 저장된다 (league-cutoff-collector 참고).
      // 예전 구현은 Promise.any로 두 쿼리를 경쟁시켰는데, 한쪽이 없으면 즉시 이행되는
      // Promise.resolve([])가 레이스를 이겨 결과가 항상 비는 함정이 있었다. did 우선 순차 조회.
      type LeagueRow = { class_type?: number; league_tier_id?: string; score?: number; nickname?: string };
      let leagueRows: LeagueRow[] = [];
      for (const ident of [did, uid].filter((v, i, a) => v && a.indexOf(v) === i)) {
        try {
          const r = await browserFetch(`${sbUrl}/rest/v1/user_league_data?unique_id=eq.${encodeURIComponent(ident)}&order=updated_at.desc&limit=1`, { headers });
          if (!r.ok) continue;
          const arr = (await r.json()) as LeagueRow[];
          if (Array.isArray(arr) && arr.length > 0) { leagueRows = arr; break; }
        } catch { /* 다음 식별자 시도 */ }
      }

      const lr = leagueRows[0] ?? null;
      const classType = lr?.class_type ?? null;

      // 2) broadcaster_rank_snapshots — 오늘 순위 + 점수 (snapshot_date 는 KST)
      const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
      let rankRow: { rank?: number; score?: number; nickname?: string; display_id?: string } | null = null;
      const rankFilter = uid && /^\d+$/.test(uid)
        ? `broadcaster_unique_id=eq.${encodeURIComponent(uid)}`
        : did
          ? `display_id=eq.${encodeURIComponent(did)}`
          : null;
      if (rankFilter) {
        const r = await browserFetch(`${sbUrl}/rest/v1/broadcaster_rank_snapshots?${rankFilter}&snapshot_date=eq.${today}&order=created_at.desc&limit=1`, { headers });
        if (r.ok) {
          const arr = (await r.json()) as Array<{ rank?: number; score?: number; nickname?: string; display_id?: string }>;
          rankRow = arr[0] ?? null;
        }
        // 오늘 스냅샷 없으면 최근 스냅샷으로 fallback (라이브 미연결/수집 누락 대비)
        if (!rankRow) {
          const rf = await browserFetch(`${sbUrl}/rest/v1/broadcaster_rank_snapshots?${rankFilter}&order=snapshot_date.desc,created_at.desc&limit=1`, { headers });
          if (rf.ok) {
            const arr = (await rf.json()) as Array<{ rank?: number; score?: number; nickname?: string; display_id?: string }>;
            rankRow = arr[0] ?? null;
          }
        }
      }

      // 3) league_cutoffs — class_type 매치되는 오늘 cutoff 가져와서 백분위 계산
      let percentile: number | null = null;
      let leagueTier: string | null = lr?.league_tier_id ?? null;
      const effScore = rankRow?.score ?? lr?.score ?? null;
      if (classType != null && effScore != null) {
        const cr = await browserFetch(`${sbUrl}/rest/v1/league_cutoffs?class_type=eq.${classType}&league_date=eq.${today}&order=created_at.desc&limit=200`, { headers });
        if (cr.ok) {
          // 컷 = 앵커 점수 + 남은 다이아. 저장된 cutoff_score 는 옛 관측이 섞여 부풀려질 수 있어
          // 원자료로 다시 계산한다(worker cutoffs.ts / anchor.ts 와 같은 규칙).
          type CRow = { percentile: number; cutoff_score: number; league_tier_id: string; created_at: string; owner_score?: number; gap_amount?: number };
          const cutOf = (r: CRow): number => {
            const raw = Number(r.owner_score ?? 0) + Number(r.gap_amount ?? 0);
            return raw > 0 ? raw : Number(r.cutoff_score);
          };
          const cutoffs = (await cr.json()) as CRow[];
          // class_type + percentile 조합별 최신 1개
          const seen = new Set<string>();
          const latest: CRow[] = [];
          for (const r of cutoffs) {
            const k = String(r.percentile);
            if (seen.has(k)) continue;
            seen.add(k);
            latest.push(r);
          }
          // 점수가 어떤 percentile 컷오프 이상인지 가장 좋은(작은 percentile) 컷 찾기
          const score = Number(effScore);
          const ranked = latest.sort((a, b) => a.percentile - b.percentile);
          for (const c of ranked) {
            if (score >= cutOf(c)) {
              percentile = c.percentile;
              if (!leagueTier && c.league_tier_id) leagueTier = c.league_tier_id;
              break;
            }
          }
        }
      }

      return {
        ok: true,
        uniqueId: uid,
        displayId: did || rankRow?.display_id || "",
        nickname: rankRow?.nickname ?? lr?.nickname ?? "",
        classType,
        leagueTier,
        currentScore: rankRow?.score ?? lr?.score ?? null,
        currentRank: rankRow?.rank ?? null,
        percentile,
        fetchedAt: Date.now(),
      };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // ── 방송 기록 — Tikke 자체 Supabase 조회 (live_sessions + broadcaster_rank_snapshots) ──
  ipcMain.handle("tikke:league:broadcasterHistory", async (_e: IpcMainInvokeEvent, username: unknown) => {
    if (!username || typeof username !== "string") return { error: "username 없음" };
    const sbUrl = "https://ihdubmvdpggiecnmhpsu.supabase.co";
    const sbKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";
    const headers = { "apikey": sbKey, "Authorization": `Bearer ${sbKey}` };
    const raw = username.trim();
    const isNumericId = /^\d+$/.test(raw);
    const uid = encodeURIComponent(raw);
    // 숫자 ID면 broadcaster_unique_id로, 문자 아이디면 display_id로 랭킹 조회
    const rankFilter = isNumericId
      ? `broadcaster_unique_id=eq.${uid}`
      : `display_id=eq.${uid}`;
    try {
      const [sessionsRes, rankRes] = await Promise.all([
        browserFetch(
          `${sbUrl}/rest/v1/live_sessions?broadcaster_unique_id=eq.${uid}&order=started_at.desc&limit=500`,
          { headers }
        ),
        browserFetch(
          `${sbUrl}/rest/v1/broadcaster_rank_snapshots?${rankFilter}&order=snapshot_date.desc&limit=365`,
          { headers }
        ),
      ]);
      const sessions = sessionsRes.ok ? await sessionsRes.json() : [];
      const rankSnapshots = rankRes.ok ? await rankRes.json() : [];
      return { sessions, rankSnapshots };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // 오늘 전체 랭킹 스냅샷 조회
  ipcMain.handle("tikke:league:todayRank", async () => {
    const sbUrl = "https://ihdubmvdpggiecnmhpsu.supabase.co";
    const sbKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";
    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    try {
      const res = await browserFetch(
        `${sbUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${today}&order=rank.asc&limit=100`,
        { headers: { "apikey": sbKey, "Authorization": `Bearer ${sbKey}` } }
      );
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return { ranks: await res.json() };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // ── Minecraft RCON ────────────────────────────────────────────────────────
  ipcMain.handle("tikke:minecraft:test", async (_e: IpcMainInvokeEvent) => {
    const host     = getSetting("minecraftHost");
    const port     = getSetting("minecraftPort");
    const password = getSetting("minecraftPassword");
    if (!host || !password) return { ok: false, error: "Host 또는 Password가 설정되지 않았습니다." };
    return rconSendCommand(host, port, password, "say [Tikke] RCON 연결 테스트 성공!");
  });

  // ── GTA Bridge ────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:gta:test", async (_e: IpcMainInvokeEvent) => {
    const url    = getSetting("gtaUrl");
    const secret = getSetting("gtaSecret");
    if (!url) return { ok: false, error: "URL이 설정되지 않았습니다." };
    return gtaPost(url, { type: "ping", message: "Tikke GTA Bridge 연결 테스트" }, secret);
  });

  // 선물별 웹훅 테스트 — 실제 선물 페이로드와 동일한 형식으로 전송해 게임 효과 직접 확인
  ipcMain.handle("tikke:gta:testWebhook", async (_e: IpcMainInvokeEvent, raw: unknown) => {
    const r = raw as { url?: string; label?: string; giftId?: number; giftName?: string } | null;
    let url = typeof r?.url === "string" ? r.url.trim() : "";
    if (!/^https?:\/\//.test(url)) return { ok: false, error: "유효한 http(s) URL이 아닙니다." };
    url = fillWebhookPlaceholders(url, {
      nickname: "테스터", username: "tester",
      giftId: typeof r?.giftId === "number" ? r.giftId : 0,
      giftName: typeof r?.giftName === "string" ? r.giftName : "",
      repeatCount: 1, diamonds: 1,
    });
    return gtaPost(url, {
      type:        "gift",
      effect:      typeof r?.label === "string" ? r.label : "",
      nickname:    "테스터",
      userId:      "tester",
      giftId:      typeof r?.giftId === "number" ? r.giftId : 0,
      giftName:    typeof r?.giftName === "string" ? r.giftName : "",
      repeatCount: 1,
      diamonds:    1,
    }, getSetting("gtaSecret"));
  });

  // ── Event API (틱피니티 호환) ─────────────────────────────────────────────
  ipcMain.handle("tikke:eventApi:getStatus", () => eventApiServer.getStatus());

  // ── Telegram ──────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:telegram:test", async (_e: IpcMainInvokeEvent, text: unknown) => {
    const msg = typeof text === "string" && text.trim() ? text : "✅ Tikke Telegram 연결 테스트";
    return sendTelegramMessage(msg);
  });

  // ── 외부 플랫폼 연동 (유튜브·투네이션·펀네이션) — services/external ──
  const extKey = (k: unknown): ExtKey | null => (typeof k === "string" && (EXT_KEYS as string[]).includes(k) ? k as ExtKey : null);
  ipcMain.handle("tikke:ext:states", () => externalSources.states());
  ipcMain.handle("tikke:ext:connect", async (_e: IpcMainInvokeEvent, key: unknown, input: unknown) => {
    const k = extKey(key);
    if (!k) return { ok: false, error: "알 수 없는 연동입니다." };
    try {
      return { ok: true, state: await externalSources.connect(k, typeof input === "string" ? input : "") };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), state: externalSources.state(k) };
    }
  });
  ipcMain.handle("tikke:ext:disconnect", async (_e: IpcMainInvokeEvent, key: unknown) => {
    const k = extKey(key);
    if (!k) return { ok: false, error: "알 수 없는 연동입니다." };
    return { ok: true, state: await externalSources.disconnect(k) };
  });

  // ── Clipboard ─────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:clipboard:write", (_: IpcMainInvokeEvent, text: string) => {
    clipboard.writeText(String(text));
  });

  // ── App / Updater ─────────────────────────────────────────────────────────
  ipcMain.handle("tikke:app:getVersion", () => app.getVersion());
  ipcMain.handle("tikke:app:getBrand", () => ({ name: "Tikke", downloadUrl: MANUAL_DOWNLOAD_URL }));

  // PC 시작 시 자동 실행 — OS 로그인 항목(레지스트리 Run)이 진실의 원천, 설정은 부팅 시 경로 갱신용
  ipcMain.handle("tikke:app:getAutoLaunch", () => {
    if (!app.isPackaged) return Boolean(getSetting("autoLaunch"));
    return app.getLoginItemSettings().openAtLogin;
  });
  ipcMain.handle("tikke:app:setAutoLaunch", (_e: IpcMainInvokeEvent, enabled: unknown) => {
    if (typeof enabled !== "boolean") return;
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: enabled });
    setSetting("autoLaunch", enabled);
  });

  ipcMain.handle("tikke:updater:checkForUpdates", () => {
    checkForUpdates();
  });

  ipcMain.handle("tikke:updater:downloadUpdate", () => {
    downloadUpdate();
  });

  ipcMain.handle("tikke:updater:installUpdate", () => {
    installUpdate();
  });

  // ── Window ────────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:window:minimize", (e: IpcMainInvokeEvent) => {
    BrowserWindow.fromWebContents(e.sender)?.minimize();
  });

  ipcMain.handle("tikke:window:maximize", (e: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win?.isMaximized()) win.unmaximize();
    else win?.maximize();
  });

  ipcMain.handle("tikke:window:close", (e: IpcMainInvokeEvent) => {
    BrowserWindow.fromWebContents(e.sender)?.close();
  });

  // ── 번역 자막 Chrome 자동 실행 ────────────────────────────────────────
  let translationChromeProc: import("child_process").ChildProcess | null = null;

  function findChromePath(): string | null {
    const candidates = [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      `${process.env.LOCALAPPDATA ?? ""}\\Google\\Chrome\\Application\\chrome.exe`,
    ];
    const fs = require("fs");
    for (const p of candidates) {
      try { if (p && fs.existsSync(p)) return p; } catch {}
    }
    return null;
  }

  let lastTranslationUrl = "";

  // 번역 Chrome 실행 — IPC(시작 버튼)와 제어 요청(마이크 바꾸기)이 같은 경로를 쓴다
  async function launchTranslationChrome(url: string, resetMic: boolean): Promise<{ ok?: boolean; error?: string; alreadyRunning?: boolean }> {
    lastTranslationUrl = url;
    if (translationChromeProc && !translationChromeProc.killed) {
      if (!resetMic) return { ok: true, alreadyRunning: true };
      // 마이크를 바꾸려면 프로필을 비워야 하는데 Chrome이 잡고 있으면 못 지운다 → 먼저 닫는다
      try { translationChromeProc.kill(); } catch { /* 이미 종료 */ }
      translationChromeProc = null;
      await new Promise((r) => setTimeout(r, 1200));
    }
    const chromePath = findChromePath();
    if (!chromePath) return { error: "Chrome 설치 안 됨. https://www.google.com/chrome 에서 설치" };

    // 프로필은 유지한다 — 매번 지우면 마이크를 바꾸지 않는 사람까지 켤 때마다 권한 창을 눌러야 하고
    // Chrome도 매번 초기 상태로 뜬다. 기기를 바꿀 때만 프로필을 비우고 다시 연다.
    const fs = require("fs");
    const path = require("path");
    const userDataDir = path.join(require("os").tmpdir(), "tikke-translation-chrome-profile");
    if (resetMic) {
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* 잠겨 있으면 권한 창이 안 뜬다 — 창을 닫고 다시 시도 */ }
    }
    const { spawn } = require("child_process");
    // Tikke 앱 트리거 표시 — translation.html이 ?autostart=1 일 때만 STT 시작
    const finalUrl = url.includes("autostart=") ? url : url + (url.includes("?") ? "&" : "?") + "autostart=1";
    try {
      translationChromeProc = spawn(chromePath, [
        `--app=${finalUrl}`,
        `--user-data-dir=${userDataDir}`,
        // --use-fake-ui-for-media-stream 은 쓰지 않는다. 권한을 자동 수락해 버려서
        // 기기 선택 드롭다운이 있는 Chrome 권한 창 자체가 뜨지 않는다.
        "--no-first-run",
        "--no-default-browser-check",
        "--test-type",                         // unsupported flag 경고 배너 억제
        "--window-size=420,300",
        "--window-position=100,100",
      ], { detached: false, stdio: "ignore" });
      const proc = translationChromeProc;
      if (proc) {
        proc.on("exit", () => { translationChromeProc = null; });
        proc.on("error", () => { translationChromeProc = null; });
      }
      return { ok: true };
    } catch (err) {
      translationChromeProc = null;
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  // 번역 자막 진단 — 앱 안에서는 알 수 없는 Chrome 창 쪽 상태를 모아준다.
  // 번역 API·IPC 전송만 검사하면 둘 다 성공인데 자막이 안 나오는 경우(마이크 권한 등)를 못 잡는다.
  ipcMain.handle("tikke:translation:diag", () => ({
    chromeRunning: !!translationChromeProc && !translationChromeProc.killed,
    overlayClients: overlayServer.getStatus().clientCount,
    lastSttAt,
    lastSttOriginal,
    lastSttTransLangs,
    cloudHealth: cloudOverlayService.getHealth().status,
  }));

  // ── 신청곡 플레이어 Chrome ────────────────────────────────────────────
  // 왜 별도 창인가: 유튜브 프리미엄(광고 없음)은 **그 브라우저가 프리미엄 계정으로 로그인돼
  // 있을 때만** 적용된다. TikTok LIVE Studio 브라우저 소스는 자체 프로필이라 로그인이 안 되고,
  // 그래서 프리미엄 구독자도 광고를 본다. 앱이 띄우는 Chrome 창에 각자 한 번 로그인해 두면
  // 그 창에서 나오는 재생은 광고가 없다.
  //
  // 프로필은 userData 밑에 **영구 보관**한다 — 임시 폴더에 두면 청소될 때 로그인이 날아간다.
  let songChromeProc: import("child_process").ChildProcess | null = null;

  function songProfileDir(): string {
    const path = require("path");
    return path.join(app.getPath("userData"), "song-chrome-profile");
  }

  function spawnSongChrome(args: string[], track: boolean): { ok?: boolean; error?: string } {
    const chromePath = findChromePath();
    if (!chromePath) return { error: "Chrome 설치 안 됨. https://www.google.com/chrome 에서 설치" };
    const { spawn } = require("child_process");
    try {
      const proc = spawn(chromePath, [
        `--user-data-dir=${songProfileDir()}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--test-type",
        // 브라우저는 기본적으로 소리 나는 자동재생을 막는다 — 사용자가 그 창을 클릭한 적이
        // 없기 때문이다. 그래서 신청곡이 담겨도 조용히 멈춰 있었다. 이 창은 우리가 띄우므로
        // 정책을 풀어 준다(TikTok LIVE Studio 브라우저 소스는 우리가 못 건드린다).
        "--autoplay-policy=no-user-gesture-required",
        ...args,
      ], { detached: false, stdio: "ignore" });
      if (track) {
        songChromeProc = proc;
        proc.on("exit", () => { songChromeProc = null; });
        proc.on("error", () => { songChromeProc = null; });
      }
      return { ok: true };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  // 로그인 창 — 일반 Chrome 창으로 유튜브를 연다(--app 이면 주소창이 없어 로그인 진행이 막힌다)
  ipcMain.handle("tikke:song:login", () => spawnSongChrome(["https://www.youtube.com/"], false));

  // 재생 창 — 같은 프로필이라 위에서 한 로그인이 그대로 적용된다.
  // player=1 은 "이 창이 소리를 낸다"는 표시. TTLS 쪽 오버레이는 설정으로 재생을 끈다.
  ipcMain.handle("tikke:song:openPlayer", (_e: IpcMainInvokeEvent, url: unknown) => {
    if (typeof url !== "string" || !url) return { error: "URL 필요" };
    if (songChromeProc && !songChromeProc.killed) return { ok: true, alreadyRunning: true };
    const finalUrl = url + (url.includes("?") ? "&" : "?") + "player=1";
    return spawnSongChrome([`--app=${finalUrl}`, "--window-size=420,220", "--window-position=140,140"], true);
  });

  ipcMain.handle("tikke:translation:startChrome", async (_e: IpcMainInvokeEvent, url: unknown, opts?: unknown) => {
    if (typeof url !== "string" || !url) return { error: "URL 필요" };
    return launchTranslationChrome(url, !!(opts as { resetMic?: boolean } | undefined)?.resetMic);
  });

  // 번역 창의 "마이크 바꾸기" — 그 창은 Electron이 아니라 IPC가 없어 로컬 서버로 요청한다
  overlayServer.onControl("mic-reset", () => {
    if (!lastTranslationUrl) return;
    void launchTranslationChrome(lastTranslationUrl, true);
  });

  ipcMain.handle("tikke:translation:stopChrome", () => {
    if (translationChromeProc && !translationChromeProc.killed) {
      try { translationChromeProc.kill(); } catch {}
    }
    translationChromeProc = null;
    return { ok: true };
  });

  ipcMain.handle("tikke:translation:isChromeRunning", () => {
    return !!(translationChromeProc && !translationChromeProc.killed);
  });

  // ── 채팅 PiP 윈도우 ───────────────────────────────────────────────────
  let chatPipWindow: BrowserWindow | null = null;
  ipcMain.handle("tikke:chatPip:open", async (_e: IpcMainInvokeEvent, params?: { roomKey?: string; opacity?: number }) => {
    if (chatPipWindow && !chatPipWindow.isDestroyed()) {
      chatPipWindow.show();
      chatPipWindow.focus();
      return { ok: true };
    }
    const preload = require("path").join(__dirname, "../preload/index.js");
    chatPipWindow = new BrowserWindow({
      width: 360,
      height: 540,
      minWidth: 240,
      minHeight: 200,
      frame: false,
      alwaysOnTop: true,
      transparent: true,
      backgroundColor: "#00000000",
      skipTaskbar: false,
      resizable: true,
      webPreferences: {
        preload,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    const op = typeof params?.opacity === "number" ? Math.max(0.2, Math.min(1, params.opacity)) : 0.92;
    chatPipWindow.setOpacity(op);

    // 메인 renderer URL + hash "chat-pip" — App.tsx에서 hash 감지하여 ChatPip 컴포넌트 렌더
    const room = params?.roomKey ? `&room=${encodeURIComponent(params.roomKey)}` : "";
    if (process.env.NODE_ENV === "development" || process.env.ELECTRON_RENDERER_URL) {
      const base = process.env.ELECTRON_RENDERER_URL ?? "http://localhost:5173";
      chatPipWindow.loadURL(`${base}?chatpip=1${room}#chat-pip`);
    } else {
      chatPipWindow.loadFile(require("path").join(__dirname, "../renderer/index.html"), {
        search: `?chatpip=1${room}`,
        hash: "chat-pip",
      });
    }
    chatPipWindow.on("closed", () => { chatPipWindow = null; });
    return { ok: true };
  });

  ipcMain.handle("tikke:chatPip:close", () => {
    if (chatPipWindow && !chatPipWindow.isDestroyed()) chatPipWindow.close();
    chatPipWindow = null;
  });

  ipcMain.handle("tikke:chatPip:setOpacity", (_e: IpcMainInvokeEvent, opacity: unknown) => {
    const v = typeof opacity === "number" ? Math.max(0.2, Math.min(1, opacity)) : 1;
    if (chatPipWindow && !chatPipWindow.isDestroyed()) chatPipWindow.setOpacity(v);
  });

  ipcMain.handle("tikke:chatPip:isOpen", () => {
    return !!(chatPipWindow && !chatPipWindow.isDestroyed());
  });

  // ── 최고 후원자 (Type A/B) ──────────────────────────────────────────────
  const TOP_DONOR_TYPES = new Set(["a", "b", "anim", "c", "d", "e", "f", "g", "h", "i", "j"]);
  const TOP_DONOR_OVERLAY_KEY: Record<string, string> = {
    a: "top-donor-a",
    b: "top-donor-b",
    anim: "top-gift",
    c: "top-donor-c",
    d: "top-donor-d",
    e: "top-donor-e",
    f: "top-donor-f",
    g: "top-donor-g",
    h: "top-donor-h",
    i: "top-donor-i",
    j: "top-donor-j",
  };

  ipcMain.handle("tikke:topDonor:getSettings", (_e: IpcMainInvokeEvent, type: unknown) => {
    if (typeof type !== "string" || !TOP_DONOR_TYPES.has(type)) return { error: "invalid type" };
    try {
      const raw = getDb().getSettings(`topDonor:${type}:settings`);
      return { settings: raw ? JSON.parse(raw) : null };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("tikke:topDonor:setSettings", (_e: IpcMainInvokeEvent, type: unknown, settings: unknown) => {
    if (typeof type !== "string" || !TOP_DONOR_TYPES.has(type)) return { error: "invalid type" };
    if (!settings || typeof settings !== "object") return { error: "invalid settings" };
    try {
      getDb().setSettings(`topDonor:${type}:settings`, JSON.stringify(settings));
      const overlayKey = TOP_DONOR_OVERLAY_KEY[type];
      const msg = { type: overlayKey as "top-donor-a" | "top-donor-b" | "top-donor-c" | "top-donor-d" | "top-donor-e" | "top-donor-f" | "top-donor-g" | "top-donor-h" | "top-donor-i" | "top-donor-j", action: "settings" as const, data: settings };
      overlayServer.broadcast(msg);
      void cloudOverlayService.broadcastMessage(msg);
      return { ok: true };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // ── 디자인 갤러리 ────────────────────────────────────────────────
  // 권한은 전부 Supabase RLS·SECURITY DEFINER 함수가 강제한다. 여기서는 전달만 한다.
  ipcMain.handle("tikke:gallery:list", async (_e: IpcMainInvokeEvent, kind: unknown, sort: unknown, page: unknown) => {
    if (typeof kind !== "string") return { error: "invalid kind" };
    const { listPresets } = await import("../services/preset-gallery");
    return listPresets(kind, sort === "recent" ? "recent" : "popular", Number(page) || 0);
  });
  ipcMain.handle("tikke:gallery:mine", async (_e: IpcMainInvokeEvent, userId: unknown) => {
    if (typeof userId !== "string" || !userId) return { error: "로그인이 필요합니다." };
    const { listMine } = await import("../services/preset-gallery");
    return listMine(userId);
  });
  ipcMain.handle("tikke:gallery:upload", async (_e: IpcMainInvokeEvent, input: unknown) => {
    const i = input as Record<string, unknown> | null;
    if (!i || typeof i.kind !== "string" || typeof i.name !== "string"
      || typeof i.shareCode !== "string" || typeof i.authorId !== "string") {
      return { error: "invalid input" };
    }
    const { uploadPreset } = await import("../services/preset-gallery");
    return uploadPreset({
      kind: i.kind, name: i.name, shareCode: i.shareCode, authorId: i.authorId,
      description: typeof i.description === "string" ? i.description : undefined,
      authorName: typeof i.authorName === "string" ? i.authorName : undefined,
    });
  });
  ipcMain.handle("tikke:gallery:delete", async (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== "string") return { error: "invalid id" };
    const { deletePreset } = await import("../services/preset-gallery");
    return deletePreset(id);
  });
  ipcMain.handle("tikke:gallery:use", async (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== "string") return { ok: false };
    const { markUsed } = await import("../services/preset-gallery");
    await markUsed(id);
    return { ok: true };
  });
  ipcMain.handle("tikke:gallery:report", async (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== "string") return { error: "invalid id" };
    const { reportPreset } = await import("../services/preset-gallery");
    return reportPreset(id);
  });
  ipcMain.handle("tikke:gallery:adminQueue", async () => {
    const { adminQueue } = await import("../services/preset-gallery");
    return adminQueue();
  });
  ipcMain.handle("tikke:gallery:adminClear", async (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== "string") return { error: "invalid id" };
    const { adminClear } = await import("../services/preset-gallery");
    return adminClear(id);
  });
  ipcMain.handle("tikke:gallery:adminHide", async (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== "string") return { error: "invalid id" };
    const { adminHide } = await import("../services/preset-gallery");
    return adminHide(id);
  });

  ipcMain.handle("tikke:topDonor:reset", () => {
    topDonorService.reset();
    return { ok: true };
  });

  ipcMain.handle("tikke:topDonor:rolloverInfo", () => topDonorService.getRolloverInfo());
  ipcMain.handle("tikke:topDonor:keepDay", () => { topDonorService.keepAndAcknowledge(); return { ok: true }; });

  ipcMain.handle("tikke:topDonor:getTop", () => {
    return { top: topDonorService.getCurrentTop() };
  });

  ipcMain.handle("tikke:topDonor:getLeaderboard", (_e: IpcMainInvokeEvent, limit: unknown) => {
    const n = typeof limit === "number" && limit > 0 ? Math.floor(limit) : 10;
    return { leaderboard: topDonorService.getLeaderboard(n) };
  });

  // ── A5: CSV/JSON 익스포트 ────────────────────────────────────────────────
  function toCSV(rows: Array<Record<string, unknown>>): string {
    if (rows.length === 0) return "";
    const keys = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
    const esc = (v: unknown): string => {
      if (v == null) return "";
      const s = typeof v === "object" ? JSON.stringify(v) : String(v);
      if (s.includes(",") || s.includes("\"") || s.includes("\n")) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const header = keys.join(",");
    const body = rows.map((r) => keys.map((k) => esc(r[k])).join(",")).join("\n");
    return header + "\n" + body;
  }

  ipcMain.handle("tikke:export:run", async (_e: IpcMainInvokeEvent, opts: unknown) => {
    const o = (opts ?? {}) as { dataset?: "crm" | "events" | "gifts"; format?: "csv" | "json" };
    const dataset = o.dataset ?? "crm";
    const format = o.format ?? "csv";

    try {
      let rows: Array<Record<string, unknown>> = [];
      if (dataset === "crm") {
        // 예전엔 방송인 필터가 없어 내보내기 한 번에 다른 방송인의 시청자까지 내려받았다
        rows = (await crmListCards({ limit: 10000 })) as unknown as Array<Record<string, unknown>>;
      } else if (dataset === "events") {
        // 로컬 SQLite 이벤트 로그
        const db = (await import("../services/db")).getDb();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const all = (db as any).db?.prepare?.("SELECT id, type, payload, created_at FROM events ORDER BY created_at DESC LIMIT 50000").all?.() as Array<{ id: string; type: string; payload: string; created_at: string }> | undefined;
        rows = (all ?? []).map((r) => ({
          id: r.id, type: r.type, created_at: r.created_at,
          ...(() => { try { return JSON.parse(r.payload); } catch { return { payload: r.payload }; } })(),
        }));
      } else if (dataset === "gifts") {
        const cached = tikLiveService.listCachedGiftAssets();
        rows = cached.map((g) => ({ ...g }));
      }

      if (rows.length === 0) return { error: "데이터 없음" };

      const today = new Date().toISOString().slice(0, 10);
      const defaultName = `tikke-${dataset}-${today}.${format}`;
      const { filePath, canceled } = await dialog.showSaveDialog({
        title: `${dataset} ${format.toUpperCase()} 익스포트`,
        defaultPath: defaultName,
        filters: format === "csv"
          ? [{ name: "CSV", extensions: ["csv"] }]
          : [{ name: "JSON", extensions: ["json"] }],
      });
      if (canceled || !filePath) return { canceled: true };

      const content = format === "csv" ? toCSV(rows) : JSON.stringify(rows, null, 2);
      writeFileSync(filePath, format === "csv" ? "﻿" + content : content, "utf-8");
      return { ok: true, filePath, count: rows.length };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // ── 가상 코호스트 AI (N15) ──────────────────────────────────────────────────
  ipcMain.handle("tikke:cohost:test", async () => {
    return await cohostTestRespond();
  });
  ipcMain.handle("tikke:cohost:getLast", () => cohostGetLast());

  // 음성 인식 — Groq Whisper STT (Web Speech API Electron 미지원 대체)
  ipcMain.handle("tikke:speech:transcribe", async (_e: IpcMainInvokeEvent, audioBuffer: ArrayBuffer, lang: string) => {
    const apiKey = getSetting("cohostApiKey");
    if (!apiKey) return { error: "Groq API 키 미설정 — 코호스트 설정에서 API 키 입력 필요" };
    try {
      const blob = new Blob([audioBuffer], { type: "audio/webm" });
      const form = new FormData();
      form.append("file", blob, "audio.webm");
      form.append("model", "whisper-large-v3-turbo");
      form.append("language", lang.split("-")[0]); // "ko-KR" → "ko"
      form.append("response_format", "text");
      const res = await net.fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => String(res.status));
        return { error: `Groq STT 오류 (${res.status}): ${errText.slice(0, 200)}` };
      }
      const text = (await res.text()).trim();
      return { text };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });

  // N1 — 흥미도 점수 스냅샷
  ipcMain.handle("tikke:interest:snapshot", () => interestScoreService.getSnapshot());

  // 자동 좋아요 (입력 자동화). 설정은 저장된 값을 읽어 쓰고, 렌더러가 넘긴 값으로 덮어쓴다.
  ipcMain.handle("tikke:autolike:start", (_e: IpcMainInvokeEvent, override?: Partial<AutoLikeConfig>) => {
    const cfg: AutoLikeConfig = {
      clickEnabled: getSetting("autoLikeClickEnabled"),
      clickPerTenSec: getSetting("autoLikeClickPerTenSec"),
      keyEnabled: getSetting("autoLikeKeyEnabled"),
      keyPerTenSec: getSetting("autoLikeKeyPerTenSec"),
      key: getSetting("autoLikeKey"),
      countdownSec: getSetting("autoLikeCountdownSec"),
      autoStopMin: getSetting("autoLikeAutoStopMin"),
      hotkey: getSetting("autoLikeHotkey"),
      ...(override ?? {}),
    };
    return autoLikeService.start(cfg);
  });
  ipcMain.handle("tikke:autolike:stop", () => autoLikeService.stop());
  ipcMain.handle("tikke:autolike:status", () => autoLikeService.getStatus());

  // P2 — 다중 룸 관찰
  ipcMain.handle("tikke:rooms:list", async () => {
    const { listWatched, getSnapshots } = await import("../services/room-observer");
    return { rooms: listWatched(), snapshots: getSnapshots() };
  });
  ipcMain.handle("tikke:rooms:add", async (_e: IpcMainInvokeEvent, uniqueId: unknown, nickname: unknown) => {
    if (typeof uniqueId !== "string") return { error: "invalid uniqueId" };
    const { addRoom } = await import("../services/room-observer");
    const list = addRoom(uniqueId, typeof nickname === "string" ? nickname : undefined);
    return { rooms: list };
  });
  ipcMain.handle("tikke:rooms:remove", async (_e: IpcMainInvokeEvent, uniqueId: unknown) => {
    if (typeof uniqueId !== "string") return { error: "invalid uniqueId" };
    const { removeRoom } = await import("../services/room-observer");
    const list = removeRoom(uniqueId);
    return { rooms: list };
  });
  ipcMain.handle("tikke:rooms:refetch", async () => {
    const { refetchAll, getSnapshots, listWatched } = await import("../services/room-observer");
    await refetchAll();
    return { rooms: listWatched(), snapshots: getSnapshots() };
  });
  // 리그 순위에서 한 명만 라이브 확인 (목록 전체 조회는 서명 쿼터를 태움)
  ipcMain.handle("tikke:rooms:check", async (_e: IpcMainInvokeEvent, uniqueId: unknown) => {
    if (typeof uniqueId !== "string" || !uniqueId) return { error: "invalid uniqueId" };
    const { fetchRoomSnapshot } = await import("../services/room-observer");
    const snap = await fetchRoomSnapshot(uniqueId);
    return { snapshot: snap };
  });
  ipcMain.handle("tikke:rooms:matchState", async () => {
    const { getMatchInfo } = await import("../services/match-observer");
    return getMatchInfo();
  });

  // ── 시청자 CRM ─────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:crm:list", async (_e: IpcMainInvokeEvent, opts: unknown) => {
    const o = (opts ?? {}) as { orderBy?: string; limit?: number; tier?: string; search?: string };
    const validOrder = new Set(["total_diamond", "visit_count", "last_seen", "follower_count"]);
    const validTier: Set<CrmTier> = new Set(["new", "regular", "vip", "legend"]);
    try {
      const cards = await crmListCards({
        orderBy: validOrder.has(o.orderBy ?? "") ? (o.orderBy as "total_diamond" | "visit_count" | "last_seen" | "follower_count") : "total_diamond",
        limit: typeof o.limit === "number" && o.limit > 0 ? Math.min(1000, Math.floor(o.limit)) : 200,
        tier: validTier.has(o.tier as CrmTier) ? (o.tier as CrmTier) : undefined,
        search: typeof o.search === "string" && o.search.trim() ? o.search.trim() : undefined,
      });
      return { cards };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("tikke:crm:get", async (_e: IpcMainInvokeEvent, uniqueId: unknown) => {
    if (typeof uniqueId !== "string" || !uniqueId) return { error: "invalid uniqueId" };
    try {
      const card = await crmGetCard(uniqueId);
      return { card };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("tikke:crm:update", async (_e: IpcMainInvokeEvent, uniqueId: unknown, patch: unknown) => {
    if (typeof uniqueId !== "string" || !uniqueId) return { error: "invalid uniqueId" };
    const p = (patch ?? {}) as { notes?: unknown; tags?: unknown };
    const clean: { notes?: string; tags?: string[] } = {};
    if (typeof p.notes === "string") clean.notes = p.notes;
    if (Array.isArray(p.tags)) clean.tags = p.tags.filter((t) => typeof t === "string").slice(0, 10) as string[];
    try {
      const card = await crmUpdateCard(uniqueId, clean);
      return { card };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // 등급 기준 변경 후 전체 카드 tier 재계산
  ipcMain.handle("tikke:crm:recomputeTiers", async () => {
    try {
      return await crmRecomputeAllTiers();
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // dev 빌드 판정 — 개발자 전용 통로(기능 스위치·시청자 조회)를 배포 앱에서 닫는다
  const isDevBuild = (): boolean =>
    process.env.NODE_ENV === "development" || !!process.env.ELECTRON_RENDERER_URL;

  // 관리자 시크릿 — 예전엔 하드코딩 fallback 시크릿이 있어서 배포 앱만 뜯으면
  // 누구나 공지 등록·VIP 관리 API 를 호출할 수 있었다. 이제 env 에 있을 때만 쓴다.
  // (dev 빌드로 제한하지는 않는다 — 관리자는 설치본에서도 공지·VIP 를 관리한다.
  //  일반 사용자 PC 에는 이 env 가 없으므로 노출은 없다.)
  const adminSecret = (): string => String(process.env.TIKKE_ADMIN_SECRET ?? "").trim();

  // ── 기능 원격 스위치 (조회는 누구나, 변경은 워커가 admin 검증) ─────────────
  ipcMain.handle("tikke:flags:get", async () => getFlags());
  // 변경은 dev 빌드에서만. 서버(워커)가 admin 화이트리스트로 다시 검증하지만,
  // 배포 앱에는 이 통로 자체를 두지 않는다 — 사용자 화면에 흔적도 남기지 않는다.
  ipcMain.handle("tikke:flags:set", async (_e: IpcMainInvokeEvent, key: unknown, on: unknown) => {
    if (!isDevBuild()) return { ok: false, error: "unavailable" };
    if (key !== "tiktokGate") return { ok: false, error: "unknown flag" };
    return setFlag("tiktokGate", on !== false);
  });

  // ── 시청자 크로스 호스트 조회 (dev 빌드 + admin 계정 전용) ──────────────────
  // 렌더러 게이트만으로는 배포 빌드에서 IPC가 그대로 살아 있다. main에서도 dev가 아니면 닫는다.

  ipcMain.handle("tikke:viewer:isAdmin", async () => {
    if (!isDevBuild()) return { admin: false };
    return { admin: await viewerIsLookupAdmin() };
  });

  ipcMain.handle("tikke:viewer:search", async (_e: IpcMainInvokeEvent, query: unknown, limit: unknown) => {
    if (!isDevBuild()) return { rows: [] };
    if (typeof query !== "string" || !query.trim()) return { rows: [] };
    try {
      const rows = await viewerSearch(query, typeof limit === "number" && limit > 0 ? Math.min(100, Math.floor(limit)) : 20);
      return { rows };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("tikke:viewer:profile", async (_e: IpcMainInvokeEvent, uniqueId: unknown, opts: unknown) => {
    if (!isDevBuild()) return { error: "unavailable" };
    if (typeof uniqueId !== "string" || !uniqueId) return { error: "invalid uniqueId" };
    const o = (opts ?? {}) as { broadcasterId?: unknown; days?: unknown };
    try {
      const profile = await viewerGetProfile(uniqueId, {
        broadcasterId: typeof o.broadcasterId === "string" && o.broadcasterId ? o.broadcasterId : undefined,
        days: typeof o.days === "number" && o.days > 0 ? Math.min(365, Math.floor(o.days)) : undefined,
      });
      return { profile };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

}

// ── Browser-like external fetch ──────────────────────────────────────────────
// 외부 API 호출 시 WAF/봇 차단 방지용 공통 헬퍼.
// net.fetch 직접 사용 금지 — 반드시 이 함수 사용.
function browserFetch(url: string, extra: RequestInit = {}): ReturnType<typeof net.fetch> {
  const origin = (() => { try { const u = new URL(url); return u.origin; } catch { return ""; } })();
  return net.fetch(url, {
    ...extra,
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
      "Origin": origin,
      "Referer": origin + "/",
      "Accept": "application/json, */*;q=0.9",
      "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
      "Accept-Encoding": "gzip, deflate, br",
      "sec-ch-ua": '"Google Chrome";v="136", "Chromium";v="136", "Not-A.Brand";v="99"',
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"Windows"',
      "sec-fetch-dest": "empty",
      "sec-fetch-mode": "cors",
      "sec-fetch-site": "same-origin",
      "Cache-Control": "no-cache",
      "Pragma": "no-cache",
      ...(extra.headers ?? {}),
    },
  });
}

function isValidOverlayMessage(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const m = raw as Record<string, unknown>;
  return typeof m.type === "string";
}

function isValidEvent(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const e = raw as Record<string, unknown>;
  return (
    typeof e.id === "string" &&
    typeof e.type === "string" &&
    typeof e.timestamp === "number"
  );
}

function isValidSoundFile(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const f = raw as Record<string, unknown>;
  return (
    typeof f.id === "string" &&
    typeof f.name === "string" &&
    typeof f.filePath === "string" &&
    typeof f.volume === "number" &&
    typeof f.createdAt === "number"
  );
}

function isValidSoundRule(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  return (
    typeof r.id === "string" &&
    typeof r.eventType === "string" &&
    typeof r.soundId === "string" &&
    typeof r.enabled === "boolean" &&
    typeof r.createdAt === "number"
  );
}

function isValidOverlayRule(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  return (
    typeof r.id === "string" &&
    typeof r.triggerType === "string" &&
    typeof r.overlayType === "string" &&
    typeof r.enabled === "boolean" &&
    typeof r.createdAt === "number"
  );
}

function isValidCommand(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const c = raw as Record<string, unknown>;
  return (
    typeof c.id === "string" &&
    typeof c.command === "string" &&
    typeof c.actionType === "string" &&
    typeof c.cooldownSeconds === "number" &&
    typeof c.enabled === "boolean" &&
    typeof c.createdAt === "number"
  );
}

// ── External TTS Synthesis ────────────────────────────────────────────────────

interface SynthesizeRequest {
  provider: string;
  text: string;
  tiktokSessionId?: string;
  tiktokVoiceId?: string;
  edgeVoiceName?: string;
  googleSpeechV2Key?: string;
  googleSpeechV2Lang?: string;
  googleSpeechV2Gender?: string;
  googleSpeechV2Speed?: number;
  googleSpeechV2Pitch?: number;
  rate?: number;
  pitch?: number;
  supertoneToken?: string;
  supertoneVoiceId?: string;
  supertoneCloneVoiceId?: string;
  supertoneStyle?: string;
  supertoneModel?: string;
  supertoneLanguage?: string;
  tikketoneVoiceId?: string;
  tikketonicVoice?: string;
  tikketonicLang?: string;
  tikketonicSteps?: number;
  qwenVoiceId?: string;
  typecastVoiceId?: string;
}

// Tikketone 로컬 엔진 연동 (localhost:18183)
async function synthesizeTikketone(text: string, voiceId?: string): Promise<{ audioBase64?: string; error?: string }> {
  try {
    const body: Record<string, unknown> = { text };
    const effectiveVoiceId = voiceId?.trim() || String(getSetting("ttsTikketoneVoiceId") ?? "");
    if (effectiveVoiceId) body.voiceId = effectiveVoiceId;
    const res = await fetch("http://127.0.0.1:18183/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000),
    });
    if (res.status === 503) {
      const data = await res.json().catch(() => ({})) as { error?: string };
      return { error: data.error ?? "Tikketone 엔진이 준비되지 않았습니다. 엔진을 먼저 시작하세요." };
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({})) as { error?: string };
      return { error: data.error ?? `Tikketone 오류 (${res.status})` };
    }
    return await res.json() as { audioBase64?: string; error?: string; rateApplied?: boolean };
  } catch (e) {
    const msg = String(e);
    if (msg.includes("ECONNREFUSED") || msg.includes("fetch failed")) {
      return { error: "Tikketone이 실행 중이지 않습니다. Tikketone 앱을 먼저 실행하세요." };
    }
    if (msg.includes("TimeoutError") || msg.includes("AbortError")) {
      return { error: "Tikketone 합성 타임아웃. 텍스트가 너무 길거나 엔진이 응답하지 않습니다." };
    }
    return { error: `Tikketone 오류: ${msg}` };
  }
}

// Typecast 무료 체험 — Worker 프록시(/api/tts/typecast) 호출. 키는 Worker secret, 일일 쿼터는 Worker가 관리.
async function synthesizeTypecast(text: string, voiceId?: string): Promise<{ audioBase64?: string; error?: string }> {
  const vid = voiceId?.trim() || String(getSetting("ttsTypecastVoiceId") ?? "");
  if (!vid) return { error: "Typecast 음성을 선택하세요." };
  try {
    const { data } = await getSupabaseClient().auth.getSession();
    const token = data.session?.access_token;
    if (!token) return { error: "로그인이 필요합니다. 먼저 로그인하세요." };
    const url = `https://api.tikke.kr/api/tts/typecast?${new URLSearchParams({ voice: vid, text })}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      return { error: j.error ?? `Typecast 오류 (${res.status})` };
    }
    const buf = await res.arrayBuffer();
    return { audioBase64: Buffer.from(buf).toString("base64") };
  } catch (e) {
    return { error: `Typecast 오류: ${String(e)}` };
  }
}

async function synthesizeExternalTTS(req: unknown): Promise<{ audioBase64?: string; audioUrl?: string; error?: string }> {
  if (!req || typeof req !== "object") return { error: "Invalid request" };
  const r = req as SynthesizeRequest;
  if (!r.text?.trim()) return { error: "Empty text" };

  try {
    if (r.provider === "supertone") {
      const result = await synthesizeSupertone(r);
      // 401/세션 만료 → 자동 갱신 후 재시도
      if (result.error?.includes("세션 만료") || result.error?.includes("401")) {
        const newToken = await recoverSupertoneToken();
        if (newToken) {
          return synthesizeSupertone({ ...r, supertoneToken: newToken });
        }
      }
      return result;
    }
    if (r.provider === "supertone-clone") {
      // 클로닝 voice — voiceId를 supertoneCloneVoiceId로 교체, 나머지 동일
      const cloneVoiceId = r.supertoneCloneVoiceId?.trim() || String(getSetting("ttsSupertoneCloneVoiceId") ?? "");
      if (!cloneVoiceId) return { error: "클로닝 음성을 선택해주세요." };
      const result = await synthesizeSupertone({ ...r, supertoneVoiceId: cloneVoiceId });
      if (result.error?.includes("세션 만료") || result.error?.includes("401")) {
        const newToken = await recoverSupertoneToken();
        if (newToken) {
          return synthesizeSupertone({ ...r, supertoneToken: newToken, supertoneVoiceId: cloneVoiceId });
        }
      }
      return result;
    }
    if (r.provider === "tiktok") {
      // Neural 음성 ID → Edge TTS로 자동 라우팅
      const vid = r.tiktokVoiceId ?? "";
      if (vid.includes("Neural")) return await synthesizeEdge({ ...r, edgeVoiceName: vid });
      return await synthesizeTikTok(r);
    }
    if (r.provider === "edge") return await synthesizeEdge(r);
    if (r.provider === "google-speech-v2") return await synthesizeGoogleSpeechV2(r);
    if (r.provider === "tikketone") return await synthesizeTikketone(r.text, r.tikketoneVoiceId);
    if (r.provider === "typecast") return await synthesizeTypecast(r.text, r.typecastVoiceId);
    if (r.provider === "qwen3-tts") return await qwenTTSSynthesize(
      r.text,
      String(getSetting("ttsQwenVoiceId") ?? r.qwenVoiceId ?? "default"),
      r.rate ?? 1.0,
      "wav",
    );
    if (r.provider === "tikketonic") {
      // DB에서 직접 읽어 renderer 캐시 stale 문제 방지
      const tv = String(getSetting("ttsTikketonicVoice") ?? r.tikketonicVoice ?? "M1");
      const isPreset = /^[FM][1-5]$/.test(tv);
      const baseReq = {
        text: r.text,
        lang: String(getSetting("ttsTikketonicLang") ?? r.tikketonicLang ?? "ko"),
        steps: Number(getSetting("ttsTikketonicSteps") ?? r.tikketonicSteps ?? 8),
        speed: r.rate ?? 1.0,
        // 프리셋(M1-F5)은 로컬 voice, 그 외는 Tikke voiceId → 토큰으로 임베딩 발급 후 fetch
        voice: isPreset ? tv : undefined,
        commercialVoiceId: isPreset ? undefined : tv,
        commercialStyle: isPreset ? undefined : String(getSetting("ttsTikketonicStyle") ?? ""),
      };
      const tk = String(getSetting("ttsSupertoneToken") ?? "");
      let res = await tikketonic.synthesize({ ...baseReq, supertoneToken: isPreset ? undefined : tk });
      // 토큰 만료(401) → 쿠키로 무창 갱신 후 1회 재시도
      if (!isPreset && res.error && /401|로그인 만료|로그인 필요/.test(res.error)) {
        const fresh = await recoverSupertoneToken();
        if (fresh) res = await tikketonic.synthesize({ ...baseReq, supertoneToken: fresh });
      }
      return res;
    }
    return { error: "Unknown provider" };
  } catch (e) {
    return { error: String(e) };
  }
}

const TIKTOK_SINGING_VOICES = [
  "en_female_f08_salut_damour",
  "en_male_m03_lobby",
  "en_female_f08_warmy_breeze",
  "en_male_m03_sunshine_soon",
];

const TIKTOK_VOICE_ALIAS: Record<string, string> = {
  "en_random_singing": "", // resolveTikTokVoiceId에서 런타임 처리
};

// TikTok TTS 엔드포인트 우선순위 목록 (앞에서부터 시도)
const TIKTOK_TTS_ENDPOINTS = [
  "https://api16-normal-v6.tiktokv.com",
  "https://api19-core-c-useast1a.tiktokv.com",
];

function resolveTikTokVoiceId(raw: string): string {
  if (raw === "en_random_singing") {
    return TIKTOK_SINGING_VOICES[Math.floor(Math.random() * TIKTOK_SINGING_VOICES.length)];
  }
  return TIKTOK_VOICE_ALIAS[raw] ?? raw;
}

interface TikTokTTSResponse {
  status_code?: number;
  message?: string;
  data?: { v_str?: string };
}

async function fetchTikTokTTSChunk(
  chunk: string,
  voiceId: string,
  cookieStr: string,
): Promise<{ data?: TikTokTTSResponse; error?: string }> {
  const encoded = encodeURIComponent(chunk);
  const path = `/media/api/text/speech/invoke/?text_speaker=${voiceId}&req_text=${encoded}&speaker_map_type=0&aid=1233`;
  const headers = {
    "User-Agent": "com.zhiliaoapp.musically/2022600030 (Linux; U; Android 7.1.2; es_ES; SM-G988N; Build/NRD90M;tt-ok/3.12.13.1)",
    "Cookie": cookieStr,
  };

  for (const base of TIKTOK_TTS_ENDPOINTS) {
    try {
      // 무응답 stall 방어 — 8초 내 응답 없으면 abort 후 다음 엔드포인트로. 없으면 TTS 큐 전체가 무기한 동결됨.
      const res = await fetch(base + path, { method: "POST", headers, signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const json = await res.json() as TikTokTTSResponse;
      if (json.status_code === 4) return { data: json };
      if (json.status_code === 0 && json.data?.v_str) return { data: json };
    } catch {
      // 연결 실패 — 다음 엔드포인트로
    }
  }
  return { error: "모든 TikTok TTS 엔드포인트 실패" };
}

async function buildTikTokCookieStr(fallbackSessionId: string): Promise<string> {
  try {
    // persist:tiktok-tts 세션에 로그인 시 저장된 전체 쿠키 수집
    // (msToken, s_v_web_id, tt_csrf_token 등 포함 — sessionid만으론 code 4 발생)
    const ses = session.fromPartition("persist:tiktok-tts");
    const cookies = await ses.cookies.get({ domain: ".tiktok.com" });
    if (cookies.length > 0) {
      return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    }
  } catch { /* 세션 접근 실패 시 폴백 */ }
  return `sessionid=${fallbackSessionId}`;
}

async function synthesizeTikTokViaProxy(
  text: string,
  voiceId: string,
): Promise<{ audioBase64?: string; error?: string } | null> {
  // webspeech: voice는 TikTok API 경유 불가
  if (voiceId.startsWith("webspeech:")) return null;
  const workerUrl = process.env.CLOUDFLARE_API_BASE_URL?.replace(/\/$/, "");
  if (!workerUrl) return null; // 프록시 미설정 → 직접 API로 폴백

  const chunks = chunkText(text, 280);
  const buffers: Buffer[] = [];

  for (const chunk of chunks) {
    const url = `${workerUrl}/api/tts?${new URLSearchParams({ voice: voiceId, text: chunk })}`;
    try {
      const res = await browserFetch(url);
      if (!res.ok) {
        // Worker가 JSON 에러 반환 시 직접 API로 폴백
        return null;
      }
      const ct = res.headers.get("content-type") ?? "";
      if (!ct.includes("audio")) return null;
      buffers.push(Buffer.from(await res.arrayBuffer()));
    } catch {
      return null;
    }
  }

  return { audioBase64: Buffer.concat(buffers).toString("base64") };
}

async function synthesizeTikTok(r: SynthesizeRequest): Promise<{ audioBase64?: string; audioUrl?: string; error?: string }> {
  const rawVoiceId = r.tiktokVoiceId ?? "kr_002";


  // gspeech:LANG:GENDER → Google Speech API v2
  if (rawVoiceId.startsWith("gspeech:")) {
    const parts = rawVoiceId.split(":");
    const lang = parts[1] ?? "ko-KR";
    const gender = parts[2] ?? "female";
    return await synthesizeGoogleSpeechV2({ ...r, googleSpeechV2Lang: lang, googleSpeechV2Gender: gender });
  }

  // webspeech:* → 렌더러 Web Speech API 처리 신호
  if (rawVoiceId.startsWith("webspeech:")) {
    return { useWebSpeech: true, wsVoiceName: rawVoiceId.slice(10) } as unknown as { audioBase64?: string; audioUrl?: string; error?: string };
  }

  const voiceId = resolveTikTokVoiceId(rawVoiceId);

  // 프록시 서버 우선 시도 (CLOUDFLARE_API_BASE_URL 설정 시)
  const proxyResult = await synthesizeTikTokViaProxy(r.text, voiceId);
  if (proxyResult) return proxyResult;

  // 프록시 미설정 or 실패 → 직접 TikTok API
  if (!r.tiktokSessionId) return { error: "TikTok Session ID가 없습니다. TTS 설정에서 로그인하세요." };
  const cookieStr = await buildTikTokCookieStr(r.tiktokSessionId);

  const chunks = chunkText(r.text, 280);
  const buffers: Buffer[] = [];

  for (const chunk of chunks) {
    const result = await fetchTikTokTTSChunk(chunk, voiceId, cookieStr);
    if (result.error) return { error: result.error };

    const json = result.data!;
    if (json.status_code === 4) {
      return {
        error: `음성 '${r.tiktokVoiceId}' 사용 불가 (code: 4). ` +
          "TTS 설정에서 재로그인 후 다시 시도하세요. 로그인해도 안 되면 계정 타입 제한일 수 있습니다.",
      };
    }
    if (json.status_code === 5) {
      return { error: "TikTok 세션 만료. TTS 설정에서 재로그인하세요." };
    }
    if (json.status_code !== 0 || !json.data?.v_str) {
      return { error: `TikTok TTS 실패: ${json.message ?? "알 수 없는 오류"} (code: ${json.status_code ?? "?"})` };
    }

    buffers.push(Buffer.from(json.data.v_str, "base64"));
  }

  return { audioBase64: Buffer.concat(buffers).toString("base64") };
}

// ── Microsoft Edge TTS — Sec-MS-GEC 토큰 방식 (tts.best 동일 구현) ────────────
// Microsoft Edge WebSocket에 Sec-MS-GEC (SHA-256 시간 토큰) + Sec-MS-GEC-Version 필수.
// 이 파라미터 없으면 403. Node.js ws 패키지에서 직접 사용 가능.

const EDGE_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const EDGE_GEC_VERSION = "1-143.0.3650.75";
const EDGE_CHROME_VER = "143";

function generateSecMsGec(): string {
  // Windows epoch = Unix epoch + 11,644,473,600 seconds
  const secsSinceWindowsEpoch = BigInt(Math.floor(Date.now() / 1000)) + 11644473600n;
  const ticks = (secsSinceWindowsEpoch - (secsSinceWindowsEpoch % 300n)) * 10000000n;
  return createHash("sha256").update(`${ticks}${EDGE_TOKEN}`, "utf8").digest("hex").toUpperCase();
}

function edgeVoiceToMsFormat(voice: string): string {
  const m = /^([a-z]{2,})-([A-Z]{2,})-(.+Neural)$/.exec(voice);
  if (!m) return voice;
  let [, lang, country, name] = m;
  if (name.includes("-")) { const p = name.split("-"); country += `-${p[0]}`; name = p[1]; }
  return `Microsoft Server Speech Text to Speech Voice (${lang}-${country}, ${name})`;
}

function edgeTimestamp(): string {
  return new Date().toUTCString().replace("GMT", "GMT+0000 (Coordinated Universal Time)");
}

// Google Speech API v2 — browserFetch로 오디오 데이터 수신 → base64 + mimeType 반환
// renderer에서 blob URL 생성 후 <audio> 재생 (AudioContext.decodeAudioData 오버헤드 없음)
async function synthesizeGoogleSpeechV2(r: SynthesizeRequest): Promise<{ audioBytes?: Uint8Array<ArrayBuffer>; audioMimeType?: string; error?: string }> {
  const key = r.googleSpeechV2Key?.trim() || "AIzaSyBOti4mM-6x9WDnZIjIeyEU21OpBXqWBgw";
  const params = new URLSearchParams({
    key,
    enc: "mpeg",
    lang: r.googleSpeechV2Lang ?? "ko-KR",
    text: r.text,
    speed: String(r.googleSpeechV2Speed ?? 0.50),
    pitch: String(r.googleSpeechV2Pitch ?? 0.50),
    rate: "48000",
    gender: r.googleSpeechV2Gender ?? "female",
  });
  const googleUrl = `https://www.google.com/speech-api/v2/synthesize?${params.toString()}`;
  try {
    // 이 엔드포인트는 평상시 0.3초인데 열 번에 한 번꼴로 15~42초가 걸린다(2026-08-08 실측 55건).
    // 그동안 TTS 큐가 잠기고, 20초 넘게 기다린 채팅은 스테일 드롭으로 통째로 버려진다.
    // 기다려도 이득이 없으므로 다른 TTS 경로와 같은 방식으로 끊는다.
    const res = await browserFetch(googleUrl, {
      headers: { Accept: "audio/mpeg, audio/*;q=0.9" },
      signal: AbortSignal.timeout(8000),
    } as RequestInit);
    if (!res.ok) return { error: `Google TTS 오류 (${res.status})` };
    const mimeType = res.headers.get("Content-Type") ?? "audio/mpeg";
    const ab = await res.arrayBuffer();
    return { audioBytes: new Uint8Array(ab), audioMimeType: mimeType };
  } catch (e) {
    return { error: `Google TTS 네트워크 오류: ${String(e)}` };
  }
}

// ── Edge TTS Persistent Connection Pool ────────────────────────────────────────
// 매 요청마다 새 WS 연결 대신 하나의 연결을 유지하며 순차 처리.
// WS handshake 오버헤드(~200-400ms) 제거.
const EDGE_WS_HEADERS = {
  "Pragma": "no-cache",
  "Cache-Control": "no-cache",
  "Origin": "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
  "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${EDGE_CHROME_VER}.0.0.0 Safari/537.36 Edg/${EDGE_CHROME_VER}.0.0.0`,
  "Accept-Encoding": "gzip, deflate, br",
  "Accept-Language": "en-US,en;q=0.9",
};

interface EdgePoolItem {
  text: string;
  msVoice: string;
  voiceName: string;
  rateStr: string;
  pitchStr: string;
  resolve: (r: { audioBase64?: string; error?: string }) => void;
}

class EdgeTTSPool {
  private ws: WebSocket | null = null;
  private ready = false;
  private queue: EdgePoolItem[] = [];
  private current: { chunks: Buffer[]; item: EdgePoolItem; timer: ReturnType<typeof setTimeout> } | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly IDLE_CLOSE_MS = 30_000; // 30초 idle이면 연결 종료

  private buildUrl(): string {
    const connId = randomBytes(16).toString("hex").toUpperCase();
    return `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1` +
      `?TrustedClientToken=${EDGE_TOKEN}` +
      `&Sec-MS-GEC=${generateSecMsGec()}` +
      `&Sec-MS-GEC-Version=${EDGE_GEC_VERSION}` +
      `&ConnectionId=${connId}`;
  }

  private scheduleIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { this.close(); }, this.IDLE_CLOSE_MS);
  }

  close(): void {
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    this.ready = false;
    if (this.ws) { try { this.ws.terminate(); } catch {} this.ws = null; }
  }

  private connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.buildUrl(), { headers: EDGE_WS_HEADERS, perMessageDeflate: false });
      ws.once("open", () => {
        ws.send(
          `X-Timestamp:${edgeTimestamp()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
          `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`
        );
        this.ws = ws;
        this.ready = true;
        this.setupHandlers(ws);
        resolve();
      });
      ws.once("error", (err: Error) => { this.ready = false; this.ws = null; reject(err); });
    });
  }

  private setupHandlers(ws: WebSocket): void {
    ws.on("message", (rawData: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      if (!this.current) return;
      if (isBinary) {
        const data = Buffer.isBuffer(rawData) ? rawData : Buffer.from(rawData as ArrayBuffer);
        if (data.length < 2) return;
        const headerLen = data.readUInt16BE(0);
        if (headerLen > data.length - 2) return;
        const header = data.slice(2, 2 + headerLen).toString();
        if (header.includes("Path:audio")) this.current.chunks.push(data.slice(2 + headerLen));
      } else {
        const msg = Buffer.isBuffer(rawData) ? rawData.toString() : String(rawData);
        if (msg.includes("Path:turn.end")) {
          const { chunks, item, timer } = this.current;
          clearTimeout(timer);
          this.current = null;
          const merged = Buffer.concat(chunks);
          item.resolve(merged.length > 0
            ? { audioBase64: merged.toString("base64") }
            : { error: `Edge TTS: 음성 '${item.voiceName}' 오디오 없음` });
          this.scheduleIdle();
          this.processNext();
        }
      }
    });
    ws.on("error", () => this.handleDisconnect("WS 오류"));
    ws.on("close", () => this.handleDisconnect("WS 연결 종료"));
  }

  private handleDisconnect(reason: string): void {
    this.ready = false;
    this.ws = null;
    if (this.current) {
      clearTimeout(this.current.timer);
      this.current.item.resolve({ error: `Edge TTS ${reason}` });
      this.current = null;
    }
    // 대기 중인 항목은 fallback으로 처리
    const pending = this.queue.splice(0);
    for (const item of pending) {
      item.resolve({ error: `Edge TTS ${reason} (재연결 필요)` });
    }
  }

  private processNext(): void {
    if (this.current || this.queue.length === 0) return;
    if (!this.ready || !this.ws || this.ws.readyState !== 1) return;
    const item = this.queue.shift()!;
    const reqId = randomBytes(16).toString("hex").toUpperCase();
    const escaped = item.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
    const ssml =
      `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>` +
      `<voice name='${item.msVoice}'><prosody pitch='${item.pitchStr}' rate='${item.rateStr}' volume='+0%'>${escaped}</prosody></voice></speak>`;
    const ts = edgeTimestamp();
    const timer = setTimeout(() => {
      if (this.current?.item === item) {
        this.current = null;
        item.resolve({ error: "Edge TTS 시간 초과" });
        this.close();
        this.processNext();
      }
    }, 12000);
    this.current = { chunks: [], item, timer };
    this.ws.send(`X-RequestId:${reqId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n${ssml}`);
  }

  async synthesize(text: string, voiceName: string, rateStr: string, pitchStr: string): Promise<{ audioBase64?: string; error?: string }> {
    const msVoice = edgeVoiceToMsFormat(voiceName);
    // 연결 없으면 연결 시도
    if (!this.ready || !this.ws || this.ws.readyState !== 1) {
      try { await this.connect(); } catch (e) {
        return { error: `Edge TTS 연결 실패: ${String(e)}` };
      }
    }
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    return new Promise((resolve) => {
      this.queue.push({ text, msVoice, voiceName, rateStr, pitchStr, resolve });
      this.processNext();
    });
  }
}

const edgePool = new EdgeTTSPool();

async function synthesizeEdge(r: SynthesizeRequest): Promise<{ audioBase64?: string; audioUrl?: string; rateApplied?: boolean; error?: string }> {
  const voice = r.edgeVoiceName?.trim() || "ko-KR-SunHiNeural";
  const rate = r.rate ?? 1.0;
  const pitch = r.pitch ?? 1.0;
  const rateStr = `${rate > 1 ? "+" : ""}${Math.round((rate - 1.0) * 100)}%`;
  const pitchSt = Math.round(Math.log2(pitch) * 12);
  const pitchStr = `${pitchSt >= 0 ? "+" : ""}${pitchSt}st`;
  const chunks = chunkText(r.text, 900);
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    let result: { audioBase64?: string; error?: string } = { error: "미시도" };
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        await new Promise<void>((res) => setTimeout(res, 600 * attempt));
        edgePool.close(); // 실패 후 재연결 강제
      }
      result = await edgePool.synthesize(chunk, voice, rateStr, pitchStr);
      if (result.audioBase64) break;
    }
    if (result.error) return result;
    if (result.audioBase64) buffers.push(Buffer.from(result.audioBase64, "base64"));
  }
  return { audioBase64: Buffer.concat(buffers).toString("base64"), rateApplied: true };
}

function chunkText(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > 0) {
    let cut = maxLen;
    // 문장 경계에서 자르기
    const boundary = remaining.lastIndexOf(" ", maxLen);
    if (boundary > maxLen * 0.5) cut = boundary;
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  return chunks.filter((c) => c.length > 0);
}

// ── Supertone TTS ─────────────────────────────────────────────────────────────

// 오디오 캐시 — text+voiceId+style+language 조합 → base64 audio
const _supertoneCache = new Map<string, { audio: string; ts: number }>();
const CACHE_TTL = 60 * 60 * 1000; // 1시간
function supertoneCache(key: string, audio?: string): string | null {
  if (audio) {
    _supertoneCache.set(key, { audio, ts: Date.now() });
    // 오래된 항목 정리 (100개 초과 시)
    if (_supertoneCache.size > 100) {
      const oldest = [..._supertoneCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
      if (oldest) _supertoneCache.delete(oldest[0]);
    }
    return audio;
  }
  const cached = _supertoneCache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL) return cached.audio;
  _supertoneCache.delete(key);
  return null;
}

// preview API 프로액티브 throttle — 60초 슬라이딩 윈도우, 요청 간 최소 6초 간격 (분당 10회 이하 유지)
const PREVIEW_MIN_INTERVAL_MS = 6000;
let _previewLastCallTime = 0;
let _previewRateLimitUntil = 0;

// preview API (무료 플랜 폴백 / rate limit: 60초 윈도우)
async function synthesizeSupertonePreview(
  token: string,
  opts: { voiceId: string; text: string; language: string; style: string }
): Promise<{ audioBase64?: string; error?: string }> {
  const body: Record<string, unknown> = { voiceId: opts.voiceId, text: opts.text, language: opts.language };
  if (opts.style && opts.style.length <= 20) body.style = opts.style.toLowerCase();

  // 429로 설정된 cooldown이 남아 있으면 즉시 실패 (큐 block 방지)
  if (_previewRateLimitUntil > Date.now()) {
    return { error: "rate_limited" };
  }

  // 프로액티브 throttle — 이전 요청으로부터 최소 6초 대기 (429 자체를 안 맞힘)
  const sinceLastCall = Date.now() - _previewLastCallTime;
  if (sinceLastCall < PREVIEW_MIN_INTERVAL_MS) {
    await new Promise<void>(r => setTimeout(r, PREVIEW_MIN_INTERVAL_MS - sinceLastCall));
  }
  _previewLastCallTime = Date.now();

  try {
    const res = await fetch("https://play.voiceapi.net/voice/generate-preview-tts", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "x-timezone": "Asia/Seoul", "x-client-version": "2026-05-14_15:44:26_4023b2b" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get("Retry-After") ?? 60);
      _previewRateLimitUntil = Date.now() + retryAfter * 1000;
      console.warn("[supertone:429] Retry-After:", retryAfter, "s — cooldown 설정됨");
      return { error: "rate_limited" };
    }
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      if (res.status === 401) return { error: "세션 만료. 다시 로그인하세요." };
      return { error: `TTS 실패 (${res.status}): ${t.slice(0, 80)}` };
    }
    const audio = Buffer.from(await res.arrayBuffer()).toString("base64");
    supertoneCache(`${opts.voiceId}|${opts.language}|${opts.style}|${opts.text}`, audio);
    return { audioBase64: audio };
  } catch (e) { return { error: `TTS 요청 실패: ${(e as Error).message}` }; }
}

// Supertone 동시 합성 제한 — 최대 1개 in-flight (rate limit 방지)
let _supertoneQueue: Array<() => void> = [];
let _supertoneInFlight = 0;
const SUPERTONE_MAX_CONCURRENT = 1;

function supertoneAcquire(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (_supertoneInFlight < SUPERTONE_MAX_CONCURRENT) {
      _supertoneInFlight++;
      resolve();
    } else {
      _supertoneQueue.push(() => { _supertoneInFlight++; resolve(); });
    }
  });
}

function supertoneRelease(): void {
  _supertoneInFlight--;
  const next = _supertoneQueue.shift();
  if (next) next();
}

// 프로젝트+라인 캐시 — 재사용으로 데이터 누적 방지
let _supertoneProjectId: string | null = null;
let _supertoneLineId: string | null = null;

async function synthesizeSupertone(r: SynthesizeRequest): Promise<{ audioBase64?: string; error?: string }> {
  const token = r.supertoneToken?.trim() || _supertoneTokenCache || null;
  const voiceId = r.supertoneVoiceId?.trim();
  if (!token) return { error: "AI 음성 로그인이 필요합니다. TTS 설정에서 로그인하세요." };
  if (!voiceId) return { error: "AI 음성을 선택해주세요." };

  const language = r.supertoneLanguage || "ko";
  const styleVal = r.supertoneStyle?.trim();
  const style = (styleVal && styleVal.length <= 20 ? styleVal : "Neutral").toLowerCase();
  const text = r.text.slice(0, 500);

  // 캐시 히트 → API 호출 없이 즉시 반환
  const cacheKey = `${voiceId}|${language}|${style}|${text}`;
  const cached = supertoneCache(cacheKey);
  if (cached) return { audioBase64: cached };

  const playH: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    "x-timezone": "Asia/Seoul",
    "x-client-version": "2026-05-14_15:44:26_4023b2b",
  };

  try {
    await supertoneAcquire();
    try {
    // 1. 프로젝트 확보 (캐시 우선)
    if (!_supertoneProjectId) {
      const projRes = await fetch("https://play.voiceapi.net/project/v3/create-project", {
        method: "POST", headers: playH,
        body: JSON.stringify({ name: "Tikke TTS", language }),
        signal: AbortSignal.timeout(10000),
      });
      if (!projRes.ok) {
        if (projRes.status === 401) return { error: "세션 만료. 재로그인 중..." };
        return { error: `프로젝트 생성 실패 (${projRes.status})` };
      }
      const proj = await projRes.json() as { id?: string; projectId?: string };
      _supertoneProjectId = proj.id || proj.projectId || null;
      if (!_supertoneProjectId) return { error: "프로젝트 ID 획득 실패" };
    }

    // 2. 라인 확보 (캐시 우선, 없으면 생성 / 있으면 업데이트)
    let lineId = _supertoneLineId;
    const draft = { text, voiceId, style, language, parameter: { pitchShift: 0, pitchVariance: 1, speed: r.rate ?? 1 } };

    if (!lineId) {
      const lineRes = await fetch("https://play.voiceapi.net/project/v3/create-line", {
        method: "POST", headers: playH,
        body: JSON.stringify({ projectId: _supertoneProjectId, draft }),
        signal: AbortSignal.timeout(10000),
      });
      if (!lineRes.ok) {
        _supertoneProjectId = null;
        _supertoneLineId = null;
        return { error: `라인 생성 실패 (${lineRes.status}) — 재시도하세요` };
      }
      const line = await lineRes.json() as { id?: string };
      lineId = line.id ?? null;
      if (!lineId) return { error: "라인 ID 획득 실패" };
      _supertoneLineId = lineId;
    } else {
      // 기존 라인 텍스트/음성 업데이트
      await fetch("https://play.voiceapi.net/project/v3/update-line", {
        method: "POST", headers: playH,
        body: JSON.stringify({ id: lineId, draft }),
        signal: AbortSignal.timeout(10000),
      }).catch(() => {});
    }

    // 3. TTS 작업 시작
    const jobRes = await fetch("https://play.voiceapi.net/voice/start-tts-with-take", {
      method: "POST", headers: playH,
      body: JSON.stringify({ lineId, voiceId, text, language, style, parameter: { pitchShift: 0, pitchVariance: 1, speed: r.rate ?? 1 } }),
      signal: AbortSignal.timeout(10000),
    });
    if (!jobRes.ok) {
      _supertoneProjectId = null;
      _supertoneLineId = null;
      if (jobRes.status === 403) {
        // 권한 없음 → preview API 폴백
        return synthesizeSupertonePreview(token, { voiceId, text, language, style });
      }
      return { error: `TTS 시작 실패 (${jobRes.status}) — 재시도하세요` };
    }
    const job = await jobRes.json() as { jobId?: string };
    if (!job.jobId) return { error: "Job ID 획득 실패" };

    // 4. SSE 스트림에서 완료 대기
    const streamRes = await fetch(`https://play.voiceapi.net/voice/stream/tts-job/${job.jobId}`, {
      headers: { Authorization: `Bearer ${token}`, "x-timezone": "Asia/Seoul" },
      signal: AbortSignal.timeout(30000),
    });
    if (!streamRes.ok) return { error: `스트림 실패 (${streamRes.status})` };

    let resourceId: string | null = null;
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        try {
          const d = JSON.parse(line.slice(5).trim()) as { type: string; resourceId?: string };
          if (d.type === "complete" && d.resourceId) { resourceId = d.resourceId; break; }
        } catch {}
      }
      if (resourceId) break;
    }
    if (!resourceId) return { error: "TTS 완료 이벤트 없음" };

    // 5. 리소스 URL 조회
    const resInfo = await fetch(`https://screenplay.api.supertone.ai/resources/${resourceId}`, {
      headers: { Authorization: `Bearer ${token}`, "x-timezone": "Asia/Seoul", "x-client-version": "2026-05-14_15:44:26_4023b2b" },
      signal: AbortSignal.timeout(10000),
    }).then(res => res.json()) as { data?: { transcoded?: { url: string }[]; original?: { url: string } } };

    const audioUrl = resInfo.data?.transcoded?.[0]?.url ?? resInfo.data?.original?.url;
    if (!audioUrl) return { error: "오디오 URL 없음" };

    // 6. 오디오 다운로드
    const audioRes = await fetch(audioUrl, { signal: AbortSignal.timeout(15000) });
    if (!audioRes.ok) return { error: `오디오 다운로드 실패 (${audioRes.status})` };
    const audioBuf = Buffer.from(await audioRes.arrayBuffer());
    const audioBase64 = audioBuf.toString("base64");
    supertoneCache(cacheKey, audioBase64);
    return { audioBase64 };

   } finally {
    supertoneRelease();
   }
  } catch (e) {
    return { error: `TTS 요청 실패: ${(e as Error).message}` };
  }
}

// ── Supertone Login Window ────────────────────────────────────────────────────

// 메인 프로세스 레벨 토큰 캐시 — 렌더러 전달 실패 시 폴백
let _supertoneTokenCache: string | null = null;
let _supertoneRefreshing: Promise<string | null> | null = null;

// 30분마다 세션 자동 갱신 (세션 만료 방지)
setInterval(async () => {
  if (!_supertoneTokenCache) return; // 로그인 안 된 상태면 스킵
  const newToken = await silentRefreshSupertoneToken().catch(() => null);
  if (newToken) console.log("[supertone] 세션 자동 갱신 완료");
}, 30 * 60 * 1000);

// persist:supertone-tts 세션 쿠키로 토큰 자동 갱신 (로그인 창 없이)
async function silentRefreshSupertoneToken(): Promise<string | null> {
  if (_supertoneRefreshing) return _supertoneRefreshing;
  _supertoneRefreshing = (async () => {
    try {
      // 히든 창으로 play.supertone.ai 로드 → 영구 세션(persist:supertone-tts)으로 Auth0 무음 재인증
      // → 토큰 캡처. 세션 살아있으면 로그인 폼 없이 새 토큰. auth 폼으로 튕기면 세션 만료 → 무음 실패(null).
      return await new Promise<string | null>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let done = false;
        const win = new BrowserWindow({
          show: false,
          webPreferences: { nodeIntegration: false, contextIsolation: true, partition: "persist:supertone-tts" },
        });
        win.webContents.setUserAgent(
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        );
        // 창 닫히면 webRequest 리스너 해제 — 전용 세션(persist:supertone-tts)이라 안전. 미해제 시 닫힌 창 콜백 잔존.
        const ses = win.webContents.session;
        win.on("closed", () => { try { ses.webRequest.onBeforeSendHeaders(null); } catch { /* noop */ } });
        const finish = (token: string | null) => {
          if (done) return;
          done = true;
          if (timer) clearTimeout(timer);
          if (token) { _supertoneTokenCache = token; setSetting("ttsSupertoneToken", token); }
          try { if (!win.isDestroyed()) win.destroy(); } catch { /* noop */ }
          resolve(token);
        };
        timer = setTimeout(() => finish(null), 12000);
        // 1) supertone 앱이 보내는 voiceapi 요청의 Bearer 캡처
        win.webContents.session.webRequest.onBeforeSendHeaders(
          { urls: ["*://play.voiceapi.net/*"] },
          (details, callback) => {
            const h = details.requestHeaders as Record<string, string>;
            const auth = h["authorization"] || h["Authorization"];
            if (auth?.startsWith("Bearer ") && auth.length > 60) finish(auth.slice(7).trim());
            callback({ requestHeaders: details.requestHeaders });
          }
        );
        // 2) play 로드 시 Auth0 localStorage access_token 추출. auth 폼으로 가면 세션 만료 → 무음 실패.
        win.webContents.on("did-navigate", async (_e, url) => {
          if (url.includes("auth.supertone.ai")) { finish(null); return; }
          if (!url.startsWith("https://play.supertone.ai")) return;
          await new Promise<void>((r) => setTimeout(r, 1500));
          const tok = await win.webContents.executeJavaScript(
            `(function(){try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);try{var v=JSON.parse(localStorage.getItem(k));var t=(v&&v.body&&v.body.access_token)||(v&&v.access_token);if(typeof t==='string'&&t.length>60)return t;}catch(e){}}}catch(e){}return null;})()`
          ).catch(() => null);
          if (typeof tok === "string" && tok.length > 60) { finish(tok); return; }
          win.webContents.executeJavaScript(`fetch('https://play.voiceapi.net/user/get-user-credit-balance',{credentials:'include'}).catch(()=>{});`).catch(() => {});
        });
        win.webContents.on("did-fail-load", (_e, _c, _d, validatedURL) => { if (validatedURL.startsWith("https://play.supertone.ai")) finish(null); });
        win.loadURL("https://play.supertone.ai").catch(() => finish(null));
      });
    } catch {
      return null;
    } finally {
      _supertoneRefreshing = null;
    }
  })();
  return _supertoneRefreshing;
}

// 401 복구 — 무창 갱신 먼저, 실패하면(쿠키도 만료) 로그인 창 1회 띄워 재로그인.
// 가드로 동시 401이 와도 창은 하나만. 항상 resolve(토큰/닫힘/5분 타임아웃)되므로 행 안 걸림.
let _supertoneRecovering: Promise<string | null> | null = null;
async function recoverSupertoneToken(): Promise<string | null> {
  if (_supertoneRecovering) return _supertoneRecovering;
  _supertoneRecovering = (async () => {
    try {
      const silent = await silentRefreshSupertoneToken().catch(() => null);
      if (silent) return silent;
      const parent = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && !w.getParentWindow()) ?? null;
      const r = await openSupertoneLoginWindow(parent).catch(() => null);
      return r?.token ?? null;
    } finally {
      _supertoneRecovering = null;
    }
  })();
  return _supertoneRecovering;
}

function openSupertoneLoginWindow(
  parent: BrowserWindow | null
): Promise<{ token?: string; error?: string }> {
  return new Promise((resolve) => {
    const win = new BrowserWindow({
      width: 320,
      height: 170,
      parent: parent ?? undefined,
      modal: true,
      title: "AI 음성 로그인",
      resizable: false,
      minimizable: false,
      maximizable: false,
      autoHideMenuBar: true, // File/Edit/View 메뉴바 숨김 (제목바·X는 유지)
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        partition: "persist:supertone-tts",
      },
    });

    win.webContents.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    );

    // 창 닫히면 webRequest 리스너 해제 — 전용 세션(persist:supertone-tts)이라 안전. 미해제 시 닫힌 창 콜백 잔존.
    const ses = win.webContents.session;
    win.on("closed", () => { try { ses.webRequest.onBeforeSendHeaders(null); } catch { /* noop */ } });

    let resolved = false;

    const finish = (token: string) => {
      if (resolved) return;
      resolved = true;
      _supertoneTokenCache = token;
      setSetting("ttsSupertoneToken", token); // DB 저장 — synthesize가 getSetting으로 읽음
      win.close();
      resolve({ token });
    };

    // play.voiceapi.net 모든 요청에서 Bearer 토큰 캡처
    win.webContents.session.webRequest.onBeforeSendHeaders(
      { urls: ["*://play.voiceapi.net/*"] },
      (details, callback) => {
        const headers = details.requestHeaders as Record<string, string>;
        const auth = headers["authorization"] || headers["Authorization"];
        if (auth?.startsWith("Bearer ") && auth.length > 60) {
          finish(auth.slice(7).trim());
        }
        callback({ requestHeaders: details.requestHeaders });
      }
    );

    // 로그인 완료 후 play.supertone.ai 로드 → Auth0 localStorage access_token 직접 추출 + voiceapi 트리거
    win.webContents.on("did-navigate", async (_e, url) => {
      if (!url.startsWith("https://play.supertone.ai")) return;
      if (url.includes("auth.supertone.ai")) return;
      await new Promise<void>((r) => setTimeout(r, 1500));
      // 1) Auth0 SPA가 localStorage에 둔 access_token 추출 (voiceapi Bearer와 동일)
      const tok = await win.webContents.executeJavaScript(
        `(function(){try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);try{var v=JSON.parse(localStorage.getItem(k));var t=(v&&v.body&&v.body.access_token)||(v&&v.access_token);if(typeof t==='string'&&t.length>60)return t;}catch(e){}}}catch(e){}return null;})()`
      ).catch(() => null);
      if (typeof tok === "string" && tok.length > 60) { finish(tok); return; }
      // 2) fallback: voiceapi 요청 유도 (Bearer onBeforeSendHeaders 캡처)
      win.webContents.executeJavaScript(
        `fetch('https://play.voiceapi.net/user/get-user-credit-balance',{credentials:'include'}).catch(()=>{});`
      ).catch(() => {});
    });

    // 미니 로그인 버튼 페이지 → 버튼 클릭 시 실제 로그인 페이지로 이동
    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!DOCTYPE html><html><head><meta charset="UTF-8"><style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#1a1a2e;display:flex;align-items:center;justify-content:center;height:100vh;gap:8px;flex-direction:column;padding:16px}p{color:rgba(255,255,255,0.55);font-size:11px;text-align:center;line-height:1.5}.warn{color:#fbbf24;font-size:10.5px;text-align:center;line-height:1.5;background:rgba(251,191,36,0.08);border:1px solid rgba(251,191,36,0.25);border-radius:6px;padding:6px 10px}button{background:linear-gradient(135deg,#6c3fc7,#9b59e2);color:#fff;border:none;border-radius:8px;padding:9px 28px;font-size:13px;font-weight:700;cursor:pointer}button:hover{opacity:0.85}</style></head><body><p>AI 음성 서비스</p><div class="warn">⚠ Google 로그인 대신<br><b>이메일/비밀번호</b> 로그인을 사용하세요</div><button onclick="location.href='https://play.supertone.ai'">로그인</button></body></html>`)}`);

    // 로그인 후 play.supertone.ai 로드되면 창 크기 확대 (실제 로그인 폼 표시)
    win.webContents.on("will-navigate", (_e, url) => {
      if (url.startsWith("https://auth.supertone.ai")) {
        win.setSize(400, 560); // 로그인/회원가입 폼
        win.center();
      } else if (url.startsWith("https://play.supertone.ai")) {
        // 랜딩(마케팅)은 보일 필요 없음 — 상단 로그인/회원가입 줄만 보이게 더 작게(프로모 배너 잘라냄).
        // 페이지는 백그라운드로 완전 로드되니 토큰 캡처(네트워크/localStorage)는 그대로 동작.
        win.setSize(440, 84);
        win.center();
      }
    });

    // 창 제목 고정 — 페이지가 "Supertone Play"로 덮어쓰는 것 방지
    win.setTitle("AI 음성 로그인");
    win.on("page-title-updated", (e) => { e.preventDefault(); win.setTitle("AI 음성 로그인"); });

    // 로그인 폼(auth)은 Supertone 브랜드만 숨김, 로그인 후 메인 대시보드(play)는 통째 가림(곧 닫힘)
    win.webContents.on("dom-ready", () => {
      win.webContents.executeJavaScript(`(function(){
        function hide(){
          // body 숨김 금지 — supertone 앱이 정상 동작해야 voiceapi 토큰이 캡처됨.
          // Supertone 브랜드(로고/소셜/문구)만 숨김.
          document.querySelectorAll('img[alt*="Supertone" i]').forEach(function(e){ e.style.display='none'; });
          // 나브 좌측 로고(svg) 숨김 — 헤더 내 왼쪽(left<150) svg의 섹션 통째.
          // css 해시 클래스 대신 좌표 기반(빌드마다 클래스 바뀌어도 안정). Playwright로 검증함.
          (function(){ var hdr=document.querySelector('header'); if(!hdr)return; hdr.querySelectorAll('svg').forEach(function(s){ var r=s.getBoundingClientRect(); if(r.left<150&&r.width>0){ var sec=s.closest('section')||s; sec.style.display='none'; } }); })();
          // 소셜 로그인 버튼(Google/Facebook/LINE/Kakao 계정으로 계속) 제거
          document.querySelectorAll('a,button,[role="button"]').forEach(function(el){
            if(/계정으로 계속|continue with/i.test(el.textContent||'')) el.style.display='none';
          });
          // 환영문구 / "또는" 구분선 / Supertone 텍스트 제거
          document.querySelectorAll('h1,h2,h3,h4,p,span,label,small,b,strong,div,hr').forEach(function(el){
            var t=(el.textContent||'').trim();
            if(el.tagName==='HR'){ return; }
            if(el.children.length===0 && (t==='환영합니다'||t==='또는'||/superton/i.test(t))) el.style.display='none';
          });
        }
        hide();
        try{ new MutationObserver(hide).observe(document.documentElement,{childList:true,subtree:true}); }catch(e){}
      })();`).catch(() => {});
    });

    win.on("closed", () => {
      if (!resolved) resolve({ error: "로그인 창이 닫혔습니다." });
    });

    setTimeout(() => {
      if (!resolved) {
        resolved = true;
        if (!win.isDestroyed()) win.close();
        resolve({ error: "로그인 시간 초과 (5분)" });
      }
    }, 5 * 60 * 1000);
  });
}

// ── TikTok Login Window ───────────────────────────────────────────────────────

function openTikTokLoginWindow(
  parent: BrowserWindow | null
): Promise<{ sessionId?: string; error?: string }> {
  return new Promise((resolve) => {
    const win = new BrowserWindow({
      width: 520,
      height: 720,
      parent: parent ?? undefined,
      modal: true,
      title: "TikTok 로그인",
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        partition: "persist:tiktok-tts",
      },
    });

    win.loadURL("https://www.tiktok.com/login");

    let resolved = false;

    const checkCookies = async (): Promise<void> => {
      const cookies = await win.webContents.session.cookies.get({
        domain: ".tiktok.com",
        name: "sessionid",
      });
      const found = cookies.find((c) => c.value && c.value.length > 10);
      if (found && !resolved) {
        resolved = true;
        win.close();
        resolve({ sessionId: found.value });
      }
    };

    win.webContents.session.cookies.on("changed", () => { void checkCookies(); });

    win.on("closed", () => {
      if (!resolved) {
        resolved = true;
        resolve({ error: "로그인 창이 닫혔습니다." });
      }
    });

    setTimeout(() => {
      if (!resolved) {
        resolved = true;
        if (!win.isDestroyed()) win.close();
        resolve({ error: "로그인 시간 초과 (5분)" });
      }
    }, 5 * 60 * 1000);
  });
}
