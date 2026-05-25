import { app, BrowserWindow, shell, protocol, net } from "electron";
import { join, resolve } from "path";
import { readFileSync } from "fs";
import { registerIpcHandlers } from "./ipc";
import { restoreSession, isSupabaseConfigured, setupSessionPersistence } from "../services/supabase";
import { saveSession, loadStoredTokens, clearSession } from "../services/session-store";
import { initDb, closeDb, getDb } from "../services/db";
import { tikLiveService } from "../services/tiklive";
import { eventBus } from "../services/event-bus";
import { eventQueue } from "../services/event-queue";
import { ruleEngine } from "../services/rule-engine";
import { soundService } from "../services/sound-service";
import { overlayServer } from "../services/overlay-server";
import { overlayRulesService } from "../services/overlay-rules-service";
import { commandService } from "../services/command-service";
import { initUpdater, checkForUpdates } from "../services/updater";
import { stopServer as stopTikketonic } from "../services/tikketonic-service";
import { startQwenTTSServer, stopQwenTTSServer } from "../services/qwen-tts-manager";
import { cloudOverlayService } from "../services/cloud-overlay";
import { getSetting } from "../services/settings";
import { initTelegram } from "../services/telegram";
import { initMinecraft } from "../services/minecraft";
import { initGtaBridge } from "../services/gta-bridge";
import { topDonorService } from "../services/top-donor-service";
import type { TikkeEvent } from "@tikke/shared";
import type { Session } from "../services/supabase";

// Register custom schemes before app is ready
protocol.registerSchemesAsPrivileged([
  { scheme: "tikke-sound", privileges: { secure: true, standard: true, supportFetchAPI: true } },
  // chrome-extension:// gives hidden BrowserWindow the correct Origin for Edge TTS WebSocket
  // executeJavaScript in that window → WebSocket Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold
  { scheme: "chrome-extension", privileges: { secure: true, standard: true, supportFetchAPI: true } },
]);

// Minimal HTML served at chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold/
// The hidden BrowserWindow loads this URL to acquire the correct origin.
// Actual WebSocket synthesis is injected via executeJavaScript — no inline scripts needed.
const EDGE_TTS_WORKER_HTML =
  '<!DOCTYPE html><html><head><meta charset="utf-8">' +
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; connect-src wss://speech.platform.bing.com; script-src \'unsafe-inline\'">' +
  '</head><body></body></html>';

// 글로벌 크래시 가드 — 미처리 예외/거부 시 앱 종료 방지
process.on("uncaughtException", (err) => {
  try { console.error("[uncaughtException]", err); } catch {}
});
process.on("unhandledRejection", (reason) => {
  try { console.error("[unhandledRejection]", reason); } catch {}
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let mainWindow: BrowserWindow | null = null;

if (process.defaultApp) {
  app.setAsDefaultProtocolClient("tikke", process.execPath, [resolve(process.argv[1] ?? "")]);
} else {
  app.setAsDefaultProtocolClient("tikke");
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 1024,
    minHeight: 600,
    backgroundColor: "#000000",
    titleBarStyle: "hidden",
    frame: false,
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
    },
  });

  // Allow microphone access for getUserMedia and Web Speech API (SpeechRecognition)
  mainWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      if (permission === "media") {
        const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
        // Allow audio-only; deny camera unless explicitly needed
        const wantsVideo = mediaTypes.includes("video");
        callback(!wantsVideo || mediaTypes.includes("audio"));
      } else {
        callback(false);
      }
    }
  );

  mainWindow.webContents.session.setPermissionCheckHandler(
    (_webContents, permission) => permission === "media"
  );

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  if (process.env.NODE_ENV === "development" || process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL ?? "http://localhost:5173");
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

function pushSessionToRenderer(session: Session | null): void {
  mainWindow?.webContents.send("tikke:auth:session", session);
}

// ── 이벤트 파이프라인 설정 ────────────────────────────────────────────────────

function setupEventPipeline(): void {
  // 1. EventQueue 프로세서: DB 로깅 → EventBus 발행
  eventQueue.setProcessor(async (event: TikkeEvent) => {
    try {
      getDb().logEvent(event.id, event.type, JSON.stringify(event));
    } catch (err) {
      console.error("[pipeline] db log error:", err);
    }
    eventBus.publish(event);
  });

  // 2. EventBus 구독: Rule Engine
  eventBus.subscribe("*", (event) => {
    ruleEngine.evaluate(event);
  });

  // 3. EventBus 구독: 모든 렌더러(메인 + PiP 등)로 전송
  eventBus.subscribe("*", (event) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send("tikke:event", event);
    }
  });

  // 4. EventBus 구독: 오버레이 WebSocket 브로드캐스트
  eventBus.subscribe("*", (event) => {
    overlayServer.handleEvent(event);
  });

  // 5. EventBus 구독: 오버레이 규칙 엔진
  eventBus.subscribe("*", (event) => {
    overlayRulesService.handleEvent(event);
  });

  // 6. EventBus 구독: 명령어 감지 (채팅)
  eventBus.subscribe("chat", (event) => {
    commandService.handleChatEvent(event);
  });

  // 7. EventBus 구독: 클라우드 오버레이 브로드캐스트
  eventBus.subscribe("*", (event) => {
    void cloudOverlayService.broadcast(event);
  });

  // 8. EventBus 구독: TOP GIFT 추적
  let topGiftCoins = 0;
  eventBus.subscribe("gift", (event) => {
    const ev = event as unknown as Record<string, unknown>;
    const coins = (Number(ev["diamondCount"] || 0)) * (Number(ev["repeatCount"] || 1));
    if (coins <= topGiftCoins) return;
    topGiftCoins = coins;
    const name = ((ev["user"] as Record<string,unknown>)?.["nickname"] as string)
              || ((ev["user"] as Record<string,unknown>)?.["uniqueId"] as string)
              || "익명";
    const topGiftMsg = {
      type: "top-gift" as const,
      name,
      coins,
      giftName: String(ev["giftName"] || ""),
      giftPictureUrl: String(ev["giftPictureUrl"] || ""),
    };
    overlayServer.broadcast(topGiftMsg as unknown as import("../services/overlay-server").OverlayMessage);
    void cloudOverlayService.broadcastMessage(topGiftMsg as unknown as import("../services/overlay-server").OverlayMessage);
  });

  // 9. TikTok 선물 이미지 맵 → 렌더러 전송
  tikLiveService.onGiftImages((map) => {
    tikLiveService.updateGiftImageCache(map);
    mainWindow?.webContents.send("tikke:live:giftImages", map);
  });
}

function enqueueEvent(event: TikkeEvent): void {
  if (event.type === "roomUser") return;
  eventQueue.enqueue(event);
}

registerIpcHandlers(enqueueEvent, pushSessionToRenderer);

app.whenReady().then(async () => {
  // Edge TTS iframe worker served under chrome-extension:// origin
  protocol.handle("chrome-extension", (request) => {
    const url = new URL(request.url);
    if (url.hostname !== "jdiccldimpdaibmpdkjnbmckianbfold") {
      return new Response("Not Found", { status: 404 });
    }
    return new Response(EDGE_TTS_WORKER_HTML, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  });

  // Serve local audio files via tikke-sound:// protocol
  // URL format: tikke-sound://x/<per-segment-encoded-path>
  protocol.handle("tikke-sound", (request) => {
    const url = new URL(request.url);
    const filePath = url.pathname.slice(1).split("/").map(decodeURIComponent).join("/");
    const ext = filePath.toLowerCase().split(".").pop() ?? "";
    const mimeMap: Record<string, string> = {
      mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg",
      m4a: "audio/mp4", flac: "audio/flac",
    };
    const contentType = mimeMap[ext] ?? "audio/mpeg";
    try {
      const buf = readFileSync(filePath);
      return new Response(buf, { headers: { "Content-Type": contentType } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });

  await initDb();

  // Restore persisted cloud overlay room key
  cloudOverlayService.init();

  // Restore session before creating window so renderer can call getSession()
  // synchronously on mount and receive the already-set session.
  let restoredSession: Session | null = null;
  if (isSupabaseConfigured()) {
    // TOKEN_REFRESHED 시 새 토큰 자동 저장 (refresh token rotation 대응)
    setupSessionPersistence(
      (session) => saveSession(session),
      () => clearSession(),
    );

    const stored = loadStoredTokens();
    if (stored) {
      restoredSession = await restoreSession(stored.accessToken, stored.refreshToken);
      if (restoredSession) {
        saveSession(restoredSession);
      }
      // 네트워크 오류 등 일시적 실패 시 저장된 토큰 유지 (clearSession 호출 안 함)
    }
  }

  setupEventPipeline();
  createWindow();

  // Sound service needs the window reference for IPC push
  if (mainWindow) soundService.init(mainWindow);
  if (mainWindow) commandService.init(mainWindow);
  if (mainWindow) initUpdater(mainWindow);

  // 앱 시작 직후 백그라운드 업데이트 체크 (프로덕션 빌드에서만 동작)
  if (app.isPackaged) {
    checkForUpdates();
  }
  initTelegram();
  initMinecraft();
  initGtaBridge();
  topDonorService.start();

  // Qwen3-TTS 로컬 서버 시작 (ttsProvider가 qwen3-tts일 때만)
  const ttsProvider = String(getSetting("ttsProvider") ?? "");
  if (ttsProvider === "qwen3-tts") {
    startQwenTTSServer();
  }

  // Load overlay rules from DB
  overlayRulesService.reload();

  // Start overlay server
  const httpPort = Number(process.env.TIKKE_OVERLAY_PORT) || 18181;
  const wsPort = Number(process.env.TIKKE_WS_PORT) || 18182;
  overlayServer.start(httpPort, wsPort);

  // 신규 WS 클라이언트 연결 시 저장된 메뉴판 상태 + top-donor 현재 데이터 즉시 전송
  overlayServer.onClientConnect((send) => {
    try {
      const raw = getSetting("menuBoardData");
      if (typeof raw === "string" && raw) {
        const { boards, activeId } = JSON.parse(raw) as { boards: { id: string }[]; activeId: string | null };
        const active = boards.find((b) => b.id === activeId) ?? boards[0];
        if (active) send({ type: "menu_board_sync" as const, payload: active });
      }
    } catch {}
    // top-donor 현재 데이터 재전송 (OBS 새로고침 시 즉시 복원)
    try {
      const top = topDonorService.getCurrentTop();
      if (top) {
        for (const overlay of ["top-donor-a", "top-donor-b"] as const) {
          send({ type: overlay, action: "update" as const, data: top } as Parameters<typeof send>[0]);
        }
      }
      for (const overlayType of ["a", "b", "anim"] as const) {
        const rawSettings = getSetting(`topDonor:${overlayType}:settings` as never);
        if (rawSettings && typeof rawSettings === "string") {
          const overlayKey = { a: "top-donor-a", b: "top-donor-b", anim: "top-gift" }[overlayType];
          send({ type: overlayKey, action: "settings" as const, data: JSON.parse(rawSettings) } as Parameters<typeof send>[0]);
        }
      }
    } catch {}
  });

  // Sound events via EventBus
  eventBus.subscribe("*", (event) => {
    soundService.handleEvent(event);
  });

  // TikTok LIVE 이벤트 → 파이프라인
  tikLiveService.onEvent((event) => {
    enqueueEvent(event);
  });

  // Live 상태 → 렌더러
  tikLiveService.onStatus((status, error) => {
    mainWindow?.webContents.send("tikke:live:status", { status, error });
  });

  // Push restored session after renderer finishes loading
  if (restoredSession) {
    mainWindow?.webContents.once("did-finish-load", () => pushSessionToRenderer(restoredSession));
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on("window-all-closed", () => {
  overlayServer.stop();
  stopTikketonic();
  stopQwenTTSServer();
  closeDb();
  if (process.platform !== "darwin") app.quit();
});
