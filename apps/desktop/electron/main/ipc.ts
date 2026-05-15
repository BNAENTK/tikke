import { ipcMain, IpcMainInvokeEvent, BrowserWindow, shell, dialog, app, clipboard, net } from "electron";
import { randomUUID, randomBytes, createHash } from "crypto";
import WebSocket from "ws";
import { readFileSync, existsSync } from "fs";
import { checkForUpdates, downloadUpdate, installUpdate } from "../services/updater";
import { sendTelegramMessage } from "../services/telegram";
import { rconSendCommand } from "../services/minecraft";
import { gtaPost } from "../services/gta-bridge";
import { pushSettingsToCloud, pullSettingsFromCloud } from "../services/cloud-sync";
import { cloudOverlayService } from "../services/cloud-overlay";
import { getSetting, setSetting, getAllSettings } from "../services/settings";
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
import { overlayRulesService, type OverlayRule } from "../services/overlay-rules-service";
import { commandService, type Command } from "../services/command-service";
import { recognizePCM } from "../services/stt-service";
import type { AppSettings } from "../services/settings";
import type { TikkeEvent } from "@tikke/shared";
import type { Session } from "../services/supabase";
import type { SoundFile, SoundRule } from "../services/sound-service";


let mockEventCallback: ((event: TikkeEvent) => void) | null = null;
let pushSession: ((session: Session | null) => void) | null = null;

// 신규 WS 연결 시 재전송할 sync 상태 캐시
const SYNC_TYPES = new Set(["menu_board_sync", "timer_sync"]);
const lastSyncCache = new Map<string, OverlayMessage>();

export function registerIpcHandlers(
  onMockEvent: (event: TikkeEvent) => void,
  onPushSession: (session: Session | null) => void
): void {
  mockEventCallback = onMockEvent;
  pushSession = onPushSession;

  // ── Settings ─────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:settings:get", (_e: IpcMainInvokeEvent, key: keyof AppSettings) => {
    return getSetting(key);
  });

  ipcMain.handle(
    "tikke:settings:set",
    (_e: IpcMainInvokeEvent, key: keyof AppSettings, value: AppSettings[keyof AppSettings]) => {
      setSetting(key, value as never);
      getDb().persistNow();
    }
  );

  ipcMain.handle("tikke:settings:getAll", () => getAllSettings());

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
  ipcMain.handle("tikke:live:connect", async (_e: IpcMainInvokeEvent, username: unknown) => {
    if (typeof username !== "string" || !username.trim()) {
      return { error: "유효한 사용자 이름을 입력하세요." };
    }
    try {
      await tikLiveService.connect(username);
      return { ok: true };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("tikke:live:disconnect", async () => {
    await tikLiveService.disconnect();
  });

  ipcMain.handle("tikke:live:getStatus", () => ({
    status: tikLiveService.getStatus(),
    username: tikLiveService.getUsername(),
  }));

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

  ipcMain.handle("tikke:sound:readBuffer", (_e: IpcMainInvokeEvent, id: unknown) => {
    if (typeof id !== "string") return null;
    const file = soundService.getFiles().find((f) => f.id === id);
    if (!file) return null;
    if (!existsSync(file.filePath)) return null;
    try {
      const nodeBuf = readFileSync(file.filePath);
      // Slice to get a clean ArrayBuffer (Node Buffer may share backing store)
      return nodeBuf.buffer.slice(nodeBuf.byteOffset, nodeBuf.byteOffset + nodeBuf.byteLength);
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

  // ── Overlay ───────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:overlay:getStatus", () => overlayServer.getStatus());
  ipcMain.handle("tikke:overlay:getUrls", () => overlayServer.getUrls());

  ipcMain.handle("tikke:overlay:send", (_e: IpcMainInvokeEvent, msg: unknown) => {
    if (!isValidOverlayMessage(msg)) return { error: "잘못된 메시지 형식입니다." };
    const overlayMsg = msg as OverlayMessage;
    if (SYNC_TYPES.has(overlayMsg.type)) lastSyncCache.set(overlayMsg.type, overlayMsg);
    overlayServer.broadcast(overlayMsg);
    void cloudOverlayService.broadcastMessage(overlayMsg);
  });

  // Forward translation_result from Chrome STT → local WS (LIVE Studio) + cloud WS
  overlayServer.onClientMessage((raw, sender) => {
    const msg = raw as { type?: string; original?: string; translations?: Record<string, string> };
    if (msg.type !== "translation_result" || !msg.original) return;
    const s = getAllSettings();
    const style = {
      showOriginal: s.translationShowOriginal !== false,
      enabledLangs: {
        en:      s.translationLangEn    !== false,
        ja:      s.translationLangJa    !== false,
        "zh-CN": s.translationLangZhCN  !== false,
        "zh-TW": s.translationLangZhTW  === true,
        fr:      s.translationLangFr    === true,
        ar:      s.translationLangAr    === true,
        th:      s.translationLangTh    === true,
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
      },
      strokeWidth:      Number(s.translationStrokeWidth      ?? 2),
      shadowBlur:       Number(s.translationShadowBlur       ?? 6),
      shadowColor:      String(s.translationShadowColor      ?? "#000000"),
      bgOpacity:        Number(s.translationBgOpacity        ?? 50),
      displayTimeoutMs: Number(s.translationDisplayTimeoutMs ?? 10000),
    };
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
      payload: {
        showOriginal: s.translationShowOriginal !== false,
        enabledLangs: {
          en:      s.translationLangEn    !== false,
          ja:      s.translationLangJa    !== false,
          "zh-CN": s.translationLangZhCN  !== false,
          "zh-TW": s.translationLangZhTW  === true,
          fr:      s.translationLangFr    === true,
          ar:      s.translationLangAr    === true,
          th:      s.translationLangTh    === true,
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
        },
        strokeWidth:      Number(s.translationStrokeWidth      ?? 2),
        shadowBlur:       Number(s.translationShadowBlur       ?? 6),
        shadowColor:      String(s.translationShadowColor      ?? "#000000"),
        bgOpacity:        Number(s.translationBgOpacity        ?? 50),
        displayTimeoutMs: Number(s.translationDisplayTimeoutMs ?? 10000),
        textAlign:        String(s.translationTextAlign         ?? "left"),
      },
    } as unknown as OverlayMessage);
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

  // ── TTS ───────────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:tts:synthesize", async (_e: IpcMainInvokeEvent, req: unknown) => {
    return synthesizeExternalTTS(req);
  });

  ipcMain.handle("tikke:tts:tiktokLogin", async (e: IpcMainInvokeEvent) => {
    return openTikTokLoginWindow(BrowserWindow.fromWebContents(e.sender));
  });

  ipcMain.handle("tikke:tts:typecastActors", async () => {
    try {
      const res = await browserFetch("https://typecast.ai/api/actor/noauth?role=prosody");
      if (!res.ok) return { error: `HTTP ${res.status}` };
      const json = await res.json() as { result?: { actor_id: string; name: { en?: string; ko?: string } }[] };
      return { actors: json.result ?? [] };
    } catch (e) {
      return { error: String(e) };
    }
  });

  // ── Cloud Overlay ─────────────────────────────────────────────────────────
  ipcMain.handle("tikke:cloudOverlay:getUrls", () => cloudOverlayService.getUrls());
  ipcMain.handle("tikke:cloudOverlay:getRoomKey", () => cloudOverlayService.getRoomKey());
  ipcMain.handle("tikke:cloudOverlay:setRoomKey", (_e, key: unknown) => {
    if (typeof key === "string" && /^[a-z0-9]{8,16}$/.test(key)) cloudOverlayService.setRoomKey(key);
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
    if (typeof url !== "string" || !url.startsWith("http")) return;
    void shell.openExternal(url);
  });

  // ── Translation (main process fetch — no CORS) ───────────────────────────
  ipcMain.handle("tikke:translate", async (_e: IpcMainInvokeEvent, text: unknown, source: unknown, target: unknown) => {
    if (typeof text !== "string" || typeof source !== "string" || typeof target !== "string") {
      return { text: "", error: "잘못된 인수" };
    }
    try {
      const url = new URL("https://translate.googleapis.com/translate_a/single");
      url.searchParams.set("client", "gtx");
      url.searchParams.set("sl", source);
      url.searchParams.set("tl", target);
      url.searchParams.set("dt", "t");
      url.searchParams.set("q", text);
      const res = await browserFetch(url.toString());
      if (!res.ok) return { text: "", error: `HTTP ${res.status}` };
      const data = (await res.json()) as [string, ...unknown[]][][][];
      const translated = data[0].map((s) => String(s[0] ?? "")).join("").trim();
      return { text: translated };
    } catch (err) {
      return { text: "", error: err instanceof Error ? err.message : String(err) };
    }
  });

  // ── League Cutoffs (tikdo.kr proxy — no CORS) ────────────────────────────
  ipcMain.handle("tikke:league:cutoffs", async () => {
    const url = "https://tikdo.kr/api/league/cutoffs/compare?leagues=2000,1900,1800,1500,1400,1300,1200,1100,1000,900,800,700,600,500,400,300,200,100";
    try {
      const res = await browserFetch(url);
      if (!res.ok) return { error: `HTTP ${res.status}: ${await res.text().catch(() => "")}` };
      const data = await res.json();
      return { data };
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

  // ── Telegram ──────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:telegram:test", async (_e: IpcMainInvokeEvent, text: unknown) => {
    const msg = typeof text === "string" && text.trim() ? text : "✅ Tikke Telegram 연결 테스트";
    return sendTelegramMessage(msg);
  });

  // ── Clipboard ─────────────────────────────────────────────────────────────
  ipcMain.handle("tikke:clipboard:write", (_: IpcMainInvokeEvent, text: string) => {
    clipboard.writeText(String(text));
  });

  // ── App / Updater ─────────────────────────────────────────────────────────
  ipcMain.handle("tikke:app:getVersion", () => app.getVersion());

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
  naverClientId?: string;
  naverClientSecret?: string;
  naverSpeaker?: string;
  edgeVoiceName?: string;
  typecastApiKey?: string;
  typecastActorId?: string;
}

async function synthesizeExternalTTS(req: unknown): Promise<{ audioBase64?: string; error?: string }> {
  if (!req || typeof req !== "object") return { error: "Invalid request" };
  const r = req as SynthesizeRequest;
  if (!r.text?.trim()) return { error: "Empty text" };

  try {
    if (r.provider === "tiktok") return await synthesizeTikTok(r);
    if (r.provider === "naver") return await synthesizeNaver(r);
    if (r.provider === "edge") return await synthesizeEdge(r);
    if (r.provider === "typecast") return await synthesizeTypecast(r);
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
  "en_random_singing": "", // resolved at runtime by resolveTikTokVoiceId
};

function resolveTikTokVoiceId(raw: string): string {
  if (raw === "en_random_singing") {
    return TIKTOK_SINGING_VOICES[Math.floor(Math.random() * TIKTOK_SINGING_VOICES.length)];
  }
  return TIKTOK_VOICE_ALIAS[raw] ?? raw;
}

async function synthesizeTikTok(r: SynthesizeRequest): Promise<{ audioBase64?: string; error?: string }> {
  if (!r.tiktokSessionId) return { error: "TikTok Session ID가 없습니다. 브라우저 쿠키에서 sessionid 값을 복사하세요." };
  const voiceId = resolveTikTokVoiceId(r.tiktokVoiceId ?? "default");

  // TikTok TTS는 요청당 최대 ~300자이므로 청크 분할 후 병합
  const chunks = chunkText(r.text, 280);
  const buffers: Buffer[] = [];

  for (const chunk of chunks) {
    const encoded = encodeURIComponent(chunk);
    const url = `https://api16-normal-v6.tiktokv.com/media/api/text/speech/invoke/?text_speaker=${voiceId}&req_text=${encoded}&speaker_map_type=0&aid=1233`;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "User-Agent": "com.zhiliaoapp.musically/2022600030 (Linux; U; Android 7.1.2; es_ES; SM-G988N; Build/NRD90M;tt-ok/3.12.13.1)",
        "Cookie": `sessionid=${r.tiktokSessionId}`,
      },
    });

    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      return { error: `TikTok TTS 오류 (${res.status}): ${err}` };
    }

    const json = await res.json() as { status_code?: number; message?: string; data?: { v_str?: string } };
    if (json.status_code !== 0 || !json.data?.v_str) {
      return { error: `TikTok TTS 실패: ${json.message ?? "알 수 없는 오류"} (code: ${json.status_code ?? "?"})` };
    }

    buffers.push(Buffer.from(json.data.v_str, "base64"));
  }

  const merged = Buffer.concat(buffers);
  return { audioBase64: merged.toString("base64") };
}

async function synthesizeNaver(r: SynthesizeRequest): Promise<{ audioBase64?: string; error?: string }> {
  if (!r.naverClientId || !r.naverClientSecret) {
    return { error: "네이버 Client ID / Client Secret이 없습니다. TTS 설정에서 입력하세요." };
  }
  const speaker = r.naverSpeaker || "nara";
  const chunks = chunkText(r.text, 500); // Naver 최대 600자, 여유 있게 500
  const buffers: Buffer[] = [];

  for (const chunk of chunks) {
    const body = new URLSearchParams({
      speaker,
      text: chunk,
      volume: "0",
      speed: "0",
      pitch: "0",
      format: "mp3",
    });

    const res = await fetch("https://naveropenapi.apigw.ntruss.com/tts-premium/v1/tts", {
      method: "POST",
      headers: {
        "X-NCP-APIGW-API-KEY-ID": r.naverClientId,
        "X-NCP-APIGW-API-KEY": r.naverClientSecret,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });

    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      return { error: `Naver TTS 오류 (${res.status}): ${err}` };
    }

    const arrayBuf = await res.arrayBuffer();
    buffers.push(Buffer.from(arrayBuf));
  }

  const merged = Buffer.concat(buffers);
  return { audioBase64: merged.toString("base64") };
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

async function synthesizeEdge(r: SynthesizeRequest): Promise<{ audioBase64?: string; error?: string }> {
  const voice = r.edgeVoiceName?.trim() || "ko-KR-SunHiNeural";
  const chunks = chunkText(r.text, 900);
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    let result: { audioBase64?: string; error?: string } = { error: "미시도" };
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise<void>((res) => setTimeout(res, 600 * attempt));
      result = await synthesizeEdgeChunk(chunk, voice);
      if (result.audioBase64) break;
    }
    if (result.error) return result;
    if (result.audioBase64) buffers.push(Buffer.from(result.audioBase64, "base64"));
  }
  return { audioBase64: Buffer.concat(buffers).toString("base64") };
}

async function synthesizeEdgeChunk(
  text: string,
  voiceName: string,
): Promise<{ audioBase64?: string; error?: string }> {
  const connId = randomBytes(16).toString("hex").toUpperCase();
  const wsUrl =
    `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1` +
    `?TrustedClientToken=${EDGE_TOKEN}` +
    `&Sec-MS-GEC=${generateSecMsGec()}` +
    `&Sec-MS-GEC-Version=${EDGE_GEC_VERSION}` +
    `&ConnectionId=${connId}`;

  return new Promise((resolve) => {
    let resolved = false;
    const done = (r: { audioBase64?: string; error?: string }): void => {
      if (!resolved) { resolved = true; resolve(r); }
    };

    const ws = new WebSocket(wsUrl, {
      headers: {
        "Pragma": "no-cache",
        "Cache-Control": "no-cache",
        "Origin": "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
        "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${EDGE_CHROME_VER}.0.0.0 Safari/537.36 Edg/${EDGE_CHROME_VER}.0.0.0`,
        "Accept-Encoding": "gzip, deflate, br",
        "Accept-Language": "en-US,en;q=0.9",
      },
      perMessageDeflate: false,
    });

    const audioChunks: Buffer[] = [];
    const msVoice = edgeVoiceToMsFormat(voiceName);
    let serverError: string | undefined;

    ws.on("open", () => {
      const ts = edgeTimestamp();
      ws.send(
        `X-Timestamp:${ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
        `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`
      );
      const reqId = randomBytes(16).toString("hex").toUpperCase();
      const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
      const ssml =
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>` +
        `<voice name='${msVoice}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${escaped}</prosody></voice></speak>`;
      ws.send(`X-RequestId:${reqId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n${ssml}`);
    });

    ws.on("message", (rawData: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      if (isBinary) {
        const data = Buffer.isBuffer(rawData) ? rawData : Buffer.from(rawData as ArrayBuffer);
        if (data.length < 2) return;
        const headerLen = data.readUInt16BE(0);
        if (headerLen > data.length - 2) return;
        const header = data.slice(2, 2 + headerLen).toString();
        if (header.includes("Path:audio")) audioChunks.push(data.slice(2 + headerLen));
      } else {
        const msg = Buffer.isBuffer(rawData) ? rawData.toString() : String(rawData);
        if (msg.includes("Path:response")) {
          try {
            const body = msg.split("\r\n\r\n").slice(1).join("\r\n\r\n").trim();
            if (body) {
              const json = JSON.parse(body) as Record<string, unknown>;
              const err = json["error"] as Record<string, unknown> | undefined;
              if (err) serverError = `Edge TTS 서버 거부: ${(err["message"] as string) ?? JSON.stringify(err)}`;
            }
          } catch { /* ignore parse errors */ }
        }
        if (msg.includes("Path:turn.end")) {
          const merged = Buffer.concat(audioChunks);
          ws.close();
          done(merged.length > 0
            ? { audioBase64: merged.toString("base64") }
            : { error: serverError ?? `Edge TTS: 음성 '${voiceName}' 오디오 없음 (지원하지 않는 음성일 수 있습니다)` });
        }
      }
    });

    ws.on("error", (err: Error) => done({ error: `Edge TTS 오류: ${err.message}` }));
    ws.on("close", (code: number, reason: Buffer) => {
      const merged = Buffer.concat(audioChunks);
      if (merged.length > 0) {
        done({ audioBase64: merged.toString("base64") });
      } else {
        const reasonStr = reason?.length ? ` (${reason.toString()})` : "";
        const codeStr = code !== 1000 ? ` [WS ${code}${reasonStr}]` : "";
        done({ error: serverError ?? `Edge TTS 연결 종료 (오디오 없음)${codeStr}` });
      }
    });
    setTimeout(() => { if (!resolved) { ws.terminate(); done({ error: "Edge TTS 시간 초과" }); } }, 15000);
  });
}

// ── Typecast TTS (익명 무료 — API 키 불필요) ─────────────────────────────────
// 플로우: POST /api/auth-fb/v3/signup/anonymous → JWT →
//          POST /api/speak/batch/post → speak URLs →
//          POST /api/speak/batch/get 폴링 → audio.high.url → 다운로드

// Firebase Web API Key (public — typecast.ai 웹앱 번들에 내장)
const TYPECAST_FB_API_KEY = "AIzaSyBJN3ZYdzTmjyQJ-9TdpikbsZDT9JUAYFk";

let typecastIdToken: string | null = null;
let typecastIdExpiry = 0;
let typecastRefreshToken: string | null = null;

async function getTypecastAnonToken(): Promise<string> {
  // ID 토큰 유효하면 바로 반환
  if (typecastIdToken && Date.now() < typecastIdExpiry - 60_000) return typecastIdToken;

  // Refresh Token 있으면 갱신
  if (typecastRefreshToken) {
    try {
      const r = await fetch(
        `https://securetoken.googleapis.com/v1/token?key=${TYPECAST_FB_API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(typecastRefreshToken)}`,
        }
      );
      if (r.ok) {
        const j = await r.json() as { id_token?: string; refresh_token?: string; expires_in?: string };
        if (j.id_token) {
          typecastIdToken = j.id_token;
          typecastIdExpiry = Date.now() + Number(j.expires_in ?? 3600) * 1000;
          if (j.refresh_token) typecastRefreshToken = j.refresh_token;
          return typecastIdToken;
        }
      }
    } catch { /* fall through to full re-auth */ }
  }

  // 1. 익명 Custom Token 발급
  const anonRes = await browserFetch("https://typecast.ai/api/auth-fb/v3/signup/anonymous", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ language: "ko" }),
  });
  if (!anonRes.ok) throw new Error(`Typecast 익명 인증 실패 (${anonRes.status})`);
  const anonJson = await anonRes.json() as { result?: { access_token?: string } };
  const customToken = anonJson.result?.access_token;
  if (!customToken) throw new Error("Typecast: custom token 없음");

  // 2. Custom Token → Firebase ID Token 교환
  const exchRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${TYPECAST_FB_API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: customToken, returnSecureToken: true }),
    }
  );
  if (!exchRes.ok) throw new Error(`Firebase 토큰 교환 실패 (${exchRes.status})`);
  const exchJson = await exchRes.json() as { idToken?: string; refreshToken?: string; expiresIn?: string };
  if (!exchJson.idToken) throw new Error("Typecast: idToken 없음");

  typecastIdToken = exchJson.idToken;
  typecastIdExpiry = Date.now() + Number(exchJson.expiresIn ?? 3600) * 1000;
  typecastRefreshToken = exchJson.refreshToken ?? null;
  return typecastIdToken;
}

async function synthesizeTypecast(r: SynthesizeRequest): Promise<{ audioBase64?: string; error?: string }> {
  const actorId = r.typecastActorId?.trim();
  if (!actorId) return { error: "Typecast 캐릭터가 없습니다. TTS 설정에서 캐릭터를 선택하세요." };

  const chunks = chunkText(r.text, 300);
  const buffers: Buffer[] = [];

  try {
    const token = await getTypecastAnonToken();

    // 1. batch/post — 모든 청크를 한 번에 요청
    const batchBody = chunks.map((text) => ({
      actor_id: actorId,
      text,
      lang: "auto",
      force_length: "0",
      max_seconds: 60,
      naturalness: 0.8,
      speed_x: 1,
      gid: randomBytes(8).toString("hex"),
      tempo: 1,
      pitch: 0,
      last_pitch: null,
      mode: "one-vocoder",
      style_label: "normal-1",
      style_label_version: "v3",
    }));

    const postRes = await browserFetch("https://typecast.ai/api/speak/batch/post", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`,
      },
      body: JSON.stringify(batchBody),
    });
    if (!postRes.ok) {
      const body = await postRes.text().catch(() => "");
      return { error: `Typecast 요청 실패 (${postRes.status}): ${body}` };
    }
    const postJson = await postRes.json() as { result?: { speak_urls?: string[] } };
    const speakUrls = postJson.result?.speak_urls ?? [];
    if (!speakUrls.length) return { error: "Typecast: speak_urls 없음" };

    // 2. batch/get 폴링 — 최대 30초
    const POLL_INTERVAL = 600;
    const TIMEOUT = 30_000;
    const started = Date.now();
    type BatchItem = { status?: string; audio?: { high?: { url?: string }; url?: string } };

    while (Date.now() - started < TIMEOUT) {
      await new Promise<void>((res) => setTimeout(res, POLL_INTERVAL));
      const getRes = await browserFetch("https://typecast.ai/api/speak/batch/get", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
        },
        body: JSON.stringify(speakUrls),
      });
      if (!getRes.ok) return { error: `Typecast 폴링 실패 (${getRes.status})` };
      const getJson = await getRes.json() as { result?: BatchItem[] };
      const results = getJson.result ?? [];
      if (results.every((r) => r.status === "done")) {
        for (const item of results) {
          const audioUrl = item.audio?.high?.url ?? item.audio?.url;
          if (!audioUrl) return { error: "Typecast: 오디오 URL 없음" };
          // browserFetch의 부가 헤더 없이 Authorization만 단독 전송
          const audioRes = await net.fetch(audioUrl, {
            headers: {
              "Authorization": `Bearer ${token}`,
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
            },
          });
          if (!audioRes.ok) return { error: `Typecast 오디오 다운로드 실패 (${audioRes.status})` };
          buffers.push(Buffer.from(await audioRes.arrayBuffer()));
        }
        return { audioBase64: Buffer.concat(buffers).toString("base64") };
      }
    }
    return { error: "Typecast 시간 초과" };
  } catch (e) {
    return { error: `Typecast 오류: ${String(e)}` };
  }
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
