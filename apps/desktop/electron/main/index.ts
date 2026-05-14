import { app, BrowserWindow, shell, protocol, net } from "electron";
import { join, resolve } from "path";
import { readFileSync } from "fs";
import { registerIpcHandlers } from "./ipc";
import { restoreSession, isSupabaseConfigured } from "../services/supabase";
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
import { cloudOverlayService } from "../services/cloud-overlay";
import { getSetting } from "../services/settings";
import { initTelegram } from "../services/telegram";
import { initMinecraft } from "../services/minecraft";
import { initGtaBridge } from "../services/gta-bridge";
import type { TikkeEvent } from "@tikke/shared";
import type { Session } from "../services/supabase";

// Register custom schemes before app is ready
protocol.registerSchemesAsPrivileged([
  { scheme: "tikke-sound", privileges: { secure: true, standard: true, supportFetchAPI: true } },
  // chrome-extension:// lets renderer iframe have correct Origin for Edge TTS WebSocket
  { scheme: "chrome-extension", privileges: { secure: true, standard: true, supportFetchAPI: true } },
]);

// Edge TTS worker — runs inside chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold origin
// WebSocket from this context has Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold
// which speech.platform.bing.com accepts (Edge Read Aloud extension)
const EDGE_TTS_WORKER_HTML =
  '<!DOCTYPE html><html><head><meta charset="utf-8">' +
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; ' +
  'connect-src wss://speech.platform.bing.com; script-src \'unsafe-inline\'">' +
  '</head><body><script>(function(){' +
  'function rnd(){var b=new Uint8Array(16);crypto.getRandomValues(b);' +
  'return Array.from(b).map(function(x){return x.toString(16).padStart(2,"0")}).join("").toUpperCase();}' +
  'function esc(t){return t.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")' +
  '.replace(/"/g,"&quot;").replace(/\'/g,"&apos;");}' +
  'function merge(cs){var t=0;cs.forEach(function(c){t+=c.length;});' +
  'var m=new Uint8Array(t),o=0;cs.forEach(function(c){m.set(c,o);o+=c.length;});return m;}' +
  'function b64(u){var s="",N=8192;for(var i=0;i<u.length;i+=N){' +
  's+=String.fromCharCode.apply(null,Array.from(u.subarray(i,Math.min(i+N,u.length))));}return btoa(s);}' +
  'function synth(id,text,voice){' +
  'var url="wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1' +
  '?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4&ConnectionId="+rnd();' +
  'var ws=new WebSocket(url);ws.binaryType="arraybuffer";var cs=[],done=false;' +
  'var fin=function(r){if(!done){done=true;' +
  'parent.postMessage({type:"edge-tts-result",id:id,audioBase64:r.a,error:r.e},"*");}};' +
  'var ts=new Date().toISOString();' +
  'ws.onopen=function(){' +
  'ws.send("X-Timestamp:"+ts+"\\r\\nContent-Type:application/json; charset=utf-8\\r\\nPath:speech.config\\r\\n\\r\\n" +' +
  '\'{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\');' +
  'var rid=rnd();' +
  'var ssml="<speak version=\'1.0\' xmlns=\'http://www.w3.org/2001/10/synthesis\' xml:lang=\'ko-KR\'>"' +
  '+"<voice name=\'"+voice+"\'><prosody rate=\'+0%\' pitch=\'+0Hz\'>"+esc(text)+"</prosody></voice></speak>";' +
  'ws.send("X-RequestId:"+rid+"\\r\\nContent-Type:application/ssml+xml\\r\\nX-Timestamp:"+ts+"Z\\r\\nPath:ssml\\r\\n\\r\\n"+ssml);};' +
  'ws.onmessage=function(e){if(e.data instanceof ArrayBuffer){' +
  'var d=new Uint8Array(e.data);if(d.length<2)return;' +
  'var hl=(d[0]<<8)|d[1];var h=new TextDecoder().decode(d.slice(2,2+hl));' +
  'if(h.indexOf("Path:audio")>=0)cs.push(d.slice(2+hl));' +
  '}else if(typeof e.data==="string"&&e.data.indexOf("Path:turn.end")>=0){' +
  'ws.close();var m=merge(cs);' +
  'if(m.length>0)fin({a:b64(m)});else fin({e:"no audio"});}};' +
  'ws.onerror=function(){fin({e:"ws error"});};' +
  'ws.onclose=function(){var m=merge(cs);if(m.length>0)fin({a:b64(m)});else fin({e:"closed"});};' +
  'setTimeout(function(){try{ws.close();}catch(x){}fin({e:"timeout"});},12000);}' +
  'window.addEventListener("message",function(e){' +
  'var d=e.data;if(d&&d.type==="edge-tts-request")synth(d.id,d.text,d.voiceName);});' +
  'parent.postMessage({type:"edge-tts-ready"},"*");' +
  '})();<\/script></body></html>';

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
    height: 800,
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

  // 3. EventBus 구독: UI 렌더러로 전송
  eventBus.subscribe("*", (event) => {
    mainWindow?.webContents.send("tikke:event", event);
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

  // 8. TikTok 선물 이미지 맵 → 렌더러 전송
  tikLiveService.onGiftImages((map) => {
    mainWindow?.webContents.send("tikke:live:giftImages", map);
  });
}

function enqueueEvent(event: TikkeEvent): void {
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

  // Load overlay rules from DB
  overlayRulesService.reload();

  // Start overlay server
  const httpPort = Number(process.env.TIKKE_OVERLAY_PORT) || 18181;
  const wsPort = Number(process.env.TIKKE_WS_PORT) || 18182;
  overlayServer.start(httpPort, wsPort);

  // 신규 WS 클라이언트 연결 시 저장된 메뉴판 상태 즉시 전송
  overlayServer.onClientConnect((send) => {
    try {
      const raw = getSetting("menuBoardData");
      if (typeof raw !== "string" || !raw) return;
      const { boards, activeId } = JSON.parse(raw) as { boards: { id: string }[]; activeId: string | null };
      const active = boards.find((b) => b.id === activeId) ?? boards[0];
      if (active) send({ type: "menu_board_sync" as const, payload: active });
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
  closeDb();
  if (process.platform !== "darwin") app.quit();
});
