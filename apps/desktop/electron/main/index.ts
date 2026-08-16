import { app, BrowserWindow, shell, protocol, Notification } from "electron";
import { join, resolve } from "path";
import { readFileSync } from "fs";
import { randomUUID } from "crypto";
import { registerIpcHandlers } from "./ipc";
import { restoreSession, isSupabaseConfigured, setupSessionPersistence } from "../services/supabase";
import { saveSession, loadStoredTokens, clearSession } from "../services/session-store";
import { initDb, closeDb, getDb, dbWasFreshlyCreated } from "../services/db";
import { tikLiveService } from "../services/tiklive";
import { eventBus } from "../services/event-bus";
import { eventQueue } from "../services/event-queue";
import { ruleEngine } from "../services/rule-engine";
import { soundService } from "../services/sound-service";
import { overlayServer } from "../services/overlay-server";
import { setDeckRunner } from "../services/deck";
import { eventApiServer } from "../services/event-api-server";
import { overlayRulesService } from "../services/overlay-rules-service";
import { autoLikeService } from "../services/auto-like";
import { commandService } from "../services/command-service";
import { initUpdater, checkForUpdates, APP_BRAND } from "../services/updater";
import { stopServer as stopTikketonic } from "../services/tikketonic-service";
import { startQwenTTSServer, stopQwenTTSServer } from "../services/qwen-tts-manager";
import { cloudOverlayService } from "../services/cloud-overlay";
import { getSetting, setSetting, setOnSettingChanged } from "../services/settings";
import { startPolling as startGiftPolling } from "../services/tikfinity-gift-service";
import { pullSettingsFromCloud, schedulePushToCloud } from "../services/cloud-sync";
import { initTelegram } from "../services/telegram";
import { initMinecraft } from "../services/minecraft";
import { initGtaBridge } from "../services/gta-bridge";
import { youtubeLiveService } from "../services/youtube-live";
import { twitchLiveService } from "../services/twitch-live";
import { chzzkLiveService } from "../services/chzzk-live";
import { soopLiveService } from "../services/soop-live";
import { toonationLiveService } from "../services/toonation-live";
import { pointsService, DEFAULT_POINTS, type PointsConfig } from "../services/points-service";
import { topDonorService } from "../services/top-donor-service";
import { sessionSummary } from "../services/session-summary";
import { startCutoffHarvester } from "../services/league-cutoff-harvester";
import { semantleService } from "../services/semantle-service";
import { recordVisit as crmRecordVisit, recordGift as crmRecordGift, getCard as crmGetCard, resetSession as crmResetSession, updateProfile as crmUpdateProfile } from "../services/crm-collector";
import { fetchUserProfile } from "../services/user-info-fetcher";
import { startCohost, greetViewerAuto } from "../services/cohost-ai";
import { interestScoreService, startInterestScore } from "../services/interest-score";
import { startRoomObserver } from "../services/room-observer";
import { startLiveMonitor } from "../services/live-monitor";
import { startPingHeartbeat } from "../services/ping";
import type { TikkeEvent } from "@tikke/shared";
import { TOP_DONOR_A_DEFAULTS } from "@tikke/shared";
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
      // 백그라운드 CPU 절감 위해 기본 throttling 유지. 사운드 누락은 useSoundPlayer의 AudioContext resume()로 해결.
    },
  });

  // Allow microphone access for getUserMedia and Web Speech API (SpeechRecognition)
  mainWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      // media(마이크/카메라), audioCapture, speech 모두 허용
      const allowed = ["media", "audioCapture", "speech", "mediaKeySystem"];
      callback(allowed.includes(permission));
    }
  );

  mainWindow.webContents.session.setPermissionCheckHandler(
    (_webContents, permission) => {
      const allowed = ["media", "audioCapture", "speech", "mediaKeySystem"];
      return allowed.includes(permission);
    }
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

  // 6b. 방송 시작 시 스트림당 상한 카운터 초기화
  eventBus.subscribe("member", () => {});
  eventBus.subscribe("streamEnd", () => {
    commandService.resetStreamCounts();
    overlayRulesService.resetStreamCounts();
    // 신청곡 티켓도 방송 단위다 — 다음 방송으로 넘기면 그날 선물한 사람과 형평이 어긋난다
    void import("../services/song-request").then((m) => m.resetTickets());
  });

  // 7. EventBus 구독: 클라우드 오버레이 브로드캐스트
  eventBus.subscribe("*", (event) => {
    void cloudOverlayService.broadcast(event);
  });

  // 7b. EventBus 구독: 선물 → 신청곡 티켓. 기준 코인 이상이면 신청권 1장.
  //     콤보는 종료분만 센다(repeatEnd=false 는 진행 중 중복이라 티켓이 부풀어 오른다).
  eventBus.subscribe("gift", (event) => {
    const g = (event as unknown as Record<string, unknown>) ?? {};
    const p = (g["payload"] ?? g) as Record<string, unknown>;
    if (p["repeatEnd"] === false) return;
    const uid = String((p["user"] as Record<string, unknown> | undefined)?.["uniqueId"] ?? p["uniqueId"] ?? "");
    const coins = Number(p["diamondCount"] ?? 0) * Number(p["repeatCount"] ?? 1);
    const giftId = Number(p["giftId"] ?? 0) || undefined;
    if (uid && coins > 0) {
      void import("../services/song-request").then((m) => m.grantFromGift(uid, coins, giftId));
    }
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

  // 9b. R1 — 선물 자산 캡처/갱신 시 렌더러 모든 윈도우에 push
  // 9c. G7 — 미발견 선물(isNew) 도착 시 추가 알림 이벤트 + Electron Notification
  tikLiveService.onGiftAssetUpdated((asset) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send("tikke:gifts:assetUpdated", asset);
    }
  });

  // 10. CRM 누적 — member 이벤트 → recordVisit + red-carpet broadcast + 프로필 페치
  eventBus.subscribe("member", (event) => {
    const u = event.user;
    if (!u?.uniqueId) return;
    void (async () => {
      try {
        await crmRecordVisit(u.uniqueId!, {
          userId: u.userId,
          nickname: u.nickname,
          profilePicUrl: u.profilePictureUrl,
        });
        let card = await crmGetCard(u.uniqueId!);
        if (!card) return;
        // 신규(new tier)는 broadcast 안 함 — 기존 welcome-banner가 처리. red-carpet은 단골 이상만
        if (card.tier === "new") return;

        // 24h 안 페치 안 했으면 프로필 백그라운드 페치 → 결과 받으면 카드 재로드 후 broadcast
        const needsProfileFetch = !card.last_profile_fetch
          || (Date.now() - new Date(card.last_profile_fetch).getTime() > 24 * 60 * 60 * 1000);

        if (needsProfileFetch) {
          try {
            const profile = await fetchUserProfile(u.uniqueId!);
            if (profile) {
              const updated = await crmUpdateProfile(u.uniqueId!, {
                secUid: profile.secUid,
                followerCount: profile.followerCount,
                followingCount: profile.followingCount,
                isVerified: profile.isVerified,
                signature: profile.signature,
                region: profile.region,
                nickname: profile.nickname,
                avatarUrl: profile.avatarUrl,
              });
              if (updated) card = updated;
            }
          } catch (err) {
            console.warn("[crm] profile fetch error:", err);
          }
        }

        const msg = {
          type: "red-carpet" as const,
          payload: {
            uniqueId: card.unique_id,
            nickname: card.nickname ?? u.nickname ?? "시청자",
            profilePicUrl: card.profile_pic_url ?? u.profilePictureUrl ?? "",
            tier: card.tier,
            totalDiamond: card.total_diamond,
            visitCount: card.visit_count,
            giftCount: card.gift_count,
            tags: card.tags ?? [],
            notes: card.notes ?? "",
            lastSeen: card.last_seen,
            firstSeen: card.first_seen,
            isVerified: !!card.is_verified,
            followerCount: card.follower_count ?? 0,
            followingCount: card.following_count ?? 0,
            signature: card.signature ?? "",
            region: card.region ?? "",
          },
        };
        overlayServer.broadcast(msg as unknown as import("../services/overlay-server").OverlayMessage);
        void cloudOverlayService.broadcastMessage(msg as unknown as import("../services/overlay-server").OverlayMessage);

        // N74 — 단골 환생 알림 (Memory Echo): tier >= regular + 3일 이상 안 옴
        try {
          const lastSeenTs = card.last_seen ? new Date(card.last_seen).getTime() : 0;
          const firstSeenTs = card.first_seen ? new Date(card.first_seen).getTime() : 0;
          const gapMs = Date.now() - lastSeenTs;
          const isReturning = gapMs > 3 * 86400_000 && firstSeenTs < lastSeenTs; // 3일+ + 신규 아님
          if (isReturning && card.tier !== "new") {
            // 로컬 이벤트 로그에서 마지막 채팅 검색 (best-effort)
            let lastChatText: string | null = null;
            let lastGiftName: string | null = null;
            try {
              const recent = getDb().getRecentEvents(5000);
              for (const r of recent) {
                if (lastChatText && lastGiftName) break;
                try {
                  const e = JSON.parse(r.payload) as { user?: { uniqueId?: string }; type?: string; message?: string; giftName?: string };
                  if (e?.user?.uniqueId !== card.unique_id) continue;
                  if (!lastChatText && e.type === "chat" && e.message) lastChatText = String(e.message).slice(0, 80);
                  if (!lastGiftName && e.type === "gift" && e.giftName) lastGiftName = String(e.giftName);
                } catch {}
              }
            } catch {}

            const days = Math.floor(gapMs / 86400_000);
            const echoMsg = {
              type: "memory-echo" as const,
              payload: {
                uniqueId: card.unique_id,
                nickname: card.nickname ?? u.nickname ?? "시청자",
                profilePicUrl: card.profile_pic_url ?? u.profilePictureUrl ?? "",
                tier: card.tier,
                totalDiamond: card.total_diamond,
                visitCount: card.visit_count,
                giftCount: card.gift_count,
                daysGap: days,
                lastChat: lastChatText,
                lastGift: lastGiftName,
                tags: card.tags ?? [],
                notes: card.notes ?? "",
              },
            };
            overlayServer.broadcast(echoMsg as unknown as import("../services/overlay-server").OverlayMessage);
            void cloudOverlayService.broadcastMessage(echoMsg as unknown as import("../services/overlay-server").OverlayMessage);
          }
        } catch (err) {
          console.warn("[memory-echo] error:", err);
        }

        // N5 — AI 자동 인사 (단골 입장 시 맞춤 환영 TTS)
        void greetViewerAuto({
          uniqueId: card.unique_id,
          nickname: card.nickname,
          tier: card.tier,
          totalDiamond: card.total_diamond,
          visitCount: card.visit_count,
          giftCount: card.gift_count,
          tags: card.tags,
          notes: card.notes,
          followerCount: card.follower_count,
          isVerified: card.is_verified,
          region: card.region,
          lastSeen: card.last_seen,
        });
      } catch (err) {
        console.error("[crm] member handler error:", err);
      }
    })();
  });

  // 11. CRM 누적 — gift 이벤트 → recordGift (누적 다이아만, broadcast X)
  eventBus.subscribe("gift", (event) => {
    const ev = event as unknown as Record<string, unknown>;
    const u = event.user;
    if (!u?.uniqueId) return;
    const diamond = Number(ev["diamondCount"] ?? 0) * Number(ev["repeatCount"] ?? 1);
    if (diamond <= 0) return;
    void crmRecordGift(u.uniqueId, diamond, {
      userId: u.userId,
      nickname: u.nickname,
      profilePicUrl: u.profilePictureUrl,
    });
  });

  // 12. 연결 종료 시 CRM 세션 캐시 리셋
  tikLiveService.onStatus((status) => {
    if (status === "disconnected" || status === "error" || status === "idle") {
      crmResetSession();
    }
  });

  // 13. 가상 코호스트 AI (N15) — chat 이벤트 구독 + interval 타이머
  startCohost();

  // 14. D1 — cloudOverlay 상태 변경 시 렌더러 전체 브로드캐스트
  cloudOverlayService.onHealthChange((h) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send("tikke:cloudOverlay:health", h);
    }
  });

  // 16-2. 통합 포인트 — 저장된 설정 복원. 앱을 껐다 켜도 이어져야 한다.
  try {
    const saved = String(getSetting("pointsConfig") ?? "");
    if (saved) {
      // 필드를 나중에 추가하면 구 설정에는 그 칸이 없다 — 기본값과 머지한다.
      pointsService.setConfig({ ...DEFAULT_POINTS, ...(JSON.parse(saved) as Partial<PointsConfig>) });
    }
  } catch { /* 손상된 설정이 부팅을 막지 않게 */ }
  overlayServer.setDepositToken(String(getSetting("depositToken") ?? ""));
  {
    const alertUrl = String(getSetting("toonationAlertUrl") ?? "");
    if (alertUrl) toonationLiveService.connect(alertUrl);
  }

  // 16. P2 — 다중 룸 관찰
  startRoomObserver();

  // 16-1. 내 라이브 자동 감지 → 자동 연결 (TikFinity 방식)
  startLiveMonitor();

  // 15. N1 — 라이브 흥미도 점수
  startInterestScore();
  interestScoreService.onSample((s) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send("tikke:interest:sample", s);
    }
  });
  interestScoreService.onSuggestion((s) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send("tikke:interest:suggestion", s);
    }
    try {
      if (Notification.isSupported()) {
        new Notification({
          title: s.type === "drop" ? "📉 흥미도 하락" : "📈 흥미도 피크",
          body: s.message + ` (${s.score}점)`,
        }).show();
      }
    } catch {}
  });
}

// ── 채팅 중복 방지 — WebSocket + polling 동시 활성 시 같은 메시지가 2~4회 도착 ──
const _chatDedupMap = new Map<string, number>(); // key → expireAt(ms)
const CHAT_DEDUP_MS = 3000; // 3초 윈도우

function enqueueEvent(event: TikkeEvent): void {
  if (event.type === "roomUser") return;

  if (event.type === "chat") {
    const raw = event.raw as Record<string, unknown> | undefined;
    const msgId = raw?.msgId as string | undefined;
    const key = msgId
      ? `mid:${msgId}`
      : `fp:${event.user?.userId ?? event.user?.uniqueId ?? "?"}:${(event as import("@tikke/shared").ChatEvent).message}`;
    const now = Date.now();
    const expiry = _chatDedupMap.get(key);
    if (expiry && expiry > now) return; // 중복 — 버림
    _chatDedupMap.set(key, now + CHAT_DEDUP_MS);
    // 맵 크기 제한 (1000개 초과 시 만료 항목 정리)
    if (_chatDedupMap.size > 1000) {
      for (const [k, exp] of _chatDedupMap) if (exp <= now) _chatDedupMap.delete(k);
    }
  }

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
      // Range 지원 — <audio> duration 계산에 필요 (미지원 시 duration Infinity로 시킹/편집 불가)
      const range = request.headers.get("Range");
      const m = range?.match(/bytes=(\d+)-(\d*)/);
      if (m) {
        const start = parseInt(m[1], 10);
        const end = m[2] ? Math.min(parseInt(m[2], 10), buf.length - 1) : buf.length - 1;
        if (start >= buf.length || start > end) {
          return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${buf.length}` } });
        }
        return new Response(buf.subarray(start, end + 1), {
          status: 206,
          headers: {
            "Content-Type": contentType,
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${start}-${end}/${buf.length}`,
            "Content-Length": String(end - start + 1),
          },
        });
      }
      return new Response(buf, {
        headers: { "Content-Type": contentType, "Accept-Ranges": "bytes", "Content-Length": String(buf.length) },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });

  await initDb();

  // PC 시작 자동 실행 — 설정 켜져 있으면 로그인 항목 경로 갱신(설치 경로 변경/업데이트 대비).
  // 반드시 initDb() 이후에 호출 — 이전에 getSetting을 부르면 getDb()가 InMemoryFallback을
  // 만들어 initDb가 조기 반환 → 실제 DB를 영영 안 읽는 설정 초기화 버그(1.8.150~152).
  try {
    if (app.isPackaged && getSetting("autoLaunch") === true) {
      app.setLoginItemSettings({ openAtLogin: true });
    }
  } catch { /* 로그인 항목 접근 실패해도 부팅 계속 */ }

  // 설정 변경 시 클라우드 자동 push(30초 디바운스) — 클라우드에 항상 최신 사본 유지
  setOnSettingChanged(() => schedulePushToCloud());

  // 온라인 사용자 presence 하트비트 시작 (틱톡 연결 중일 때만 실제 전송)
  startPingHeartbeat();

  // 최고 후원자 Type A 기본값 1회 마이그레이션 — 업데이트하는 모든 사용자에게 새 기본값을 1회만 강제 적용.
  // 플래그가 없을 때만 실행하고 즉시 세워 재실행 방지(이후 사용자가 다시 바꾸면 그대로 유지).
  try {
    // v2 — 기본값을 다시 손봤으므로(외곽 두께 0.5, 선물 가로 위치 0) 모든 사용자에게 한 번 더 적용한다.
    // 키를 올리면 기존 사용자도 1회 재적용된다. 이후 사용자가 바꾼 값은 그대로 유지된다.
    const MIG_KEY = "migration:topDonorA_default_v2";
    if (!getDb().getSettings(MIG_KEY)) {
      getDb().setSettings("topDonor:a:settings", JSON.stringify(TOP_DONOR_A_DEFAULTS));
      getDb().setSettings(MIG_KEY, "1");
      console.log("[migration] topDonorA_default_v2 applied");
    }
  } catch (err) {
    console.warn("[migration] topDonorA_default_v2 failed:", err);
  }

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
        // 자동 pull은 로컬 DB가 새로 생성됐을 때만(초기화/신규 기기 → 클라우드에서 복원).
        // 기존 로컬 데이터가 있으면 시작 시 pull로 덮어쓰지 않는다(수동 pull IPC는 그대로).
        if (dbWasFreshlyCreated()) {
          pullSettingsFromCloud(restoredSession.access_token)
            .then((r) => { if (r.ok) console.log(`[cloud-sync] restored ${r.count ?? 0} settings from cloud`); })
            .catch(() => {});
        }
      }
      // 네트워크 오류 등 일시적 실패 시 저장된 토큰 유지 (clearSession 호출 안 함)
    }
  }

  setupEventPipeline();
  createWindow();

  // Sound service needs the window reference for IPC push
  if (mainWindow) soundService.init(mainWindow);
  if (mainWindow) commandService.init(mainWindow);
  if (mainWindow) overlayRulesService.init(mainWindow);
  if (mainWindow) autoLikeService.init(mainWindow);
  if (mainWindow) initUpdater(mainWindow);

  // 앱 시작 직후 백그라운드 업데이트 체크 (프로덕션 빌드에서만 동작)
  if (app.isPackaged) {
    checkForUpdates();
  }
  initTelegram();
  initMinecraft();
  initGtaBridge();
  // yukke 빌드는 유튜브 전용 제품이다 — platform 을 못 박는다.
  // app.getName() 을 쓰면 안 된다: extraMetadata 가 없던 시절 두 제품 모두 "@tikke/desktop"
  // 이라 이 조건이 한 번도 참이 안 됐고, yukke 가 틱톡 화면으로 떴다.
  // APP_BRAND 는 빌드 주입값 + 실행 파일 이름 두 겹이라 그 함정을 안 밟는다.
  // 양방향으로 못 박는다. 한쪽만 하면 반대쪽이 오염된 값을 그대로 쓴다 —
  // Yukke 가 클라우드에 올린 platform=youtube 를 Tikke 가 받아 유튜브 모드로 뜬 적이 있다.
  const wantPlatform = APP_BRAND === "Yukke" ? "youtube" : "tiktok";
  if (getSetting("platform") !== wantPlatform) {
    console.log(`[brand] platform ${String(getSetting("platform"))} → ${wantPlatform} (${APP_BRAND})`);
    setSetting("platform", wantPlatform);
  }
  topDonorService.start();
  sessionSummary.start();   // 엔딩 크레딧용 방송 단위 집계
  // 선물 목록 수집 — 예전엔 선물 브라우저 화면을 열어야만 시작해서, 그 화면을 안 열면
  // 5월 정적 목록으로만 돌았다. 사용자가 명시적으로 끈 경우(tikfinityGiftAutoStart=false)는 존중한다.
  if (getSetting("tikfinityGiftAutoStart") !== false) {
    startGiftPolling(30 * 60 * 1000, (gifts) => {
      for (const win of BrowserWindow.getAllWindows()) {
        try { win.webContents.send("tikke:gifts:updated", gifts); } catch { /* 창이 이미 파괴됨 */ }
      }
    });
  }
  // 리그 조각컷 능동 수집 — 리그별 라이브 앵커를 찾아 18리그 전부 주기 수집(연결 방 1개 의존 해소)
  startCutoffHarvester();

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

  // 틱피니티 호환 Event API (ws://localhost:21213) — 외부 도구/게임 연동용
  eventApiServer.start(Number(process.env.TIKKE_EVENT_API_PORT) || 21213);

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
    // 상호작용 슬라이더 저장 데이터 재전송 (앱 재시작 후 렌더러 sync 전에도 복원)
    try {
      const rawCarousel = getSetting("interactionCarouselData");
      if (typeof rawCarousel === "string" && rawCarousel) {
        const parsed = JSON.parse(rawCarousel) as { direction?: string };
        // 구버전(사운드 룰 자동 연동) 데이터는 direction 없음 — 전송 안 함
        if (parsed?.direction) send({ type: "interaction_carousel_sync" as const, payload: parsed });
      }
    } catch {}
    // top-donor 현재 데이터 재전송 (TikTok LIVE Studio 새로고침 시 즉시 복원)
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
    // 시맨틀 게임 현재 보드 재전송 (오버레이 새로고침 시 즉시 복원)
    try {
      send({ type: "semantle" as const, action: "update" as const, data: semantleService.getState() } as Parameters<typeof send>[0]);
    } catch {}
    // 블록 스트림 설정 재전송 (트리거/폭탄) — 앱 재시작 후 로컬 오버레이 복원
    try {
      const rawBs = getSetting("blockStreamConfig");
      if (typeof rawBs === "string" && rawBs) {
        send({ type: "overlay-config" as const, target: "block-stream", config: JSON.parse(rawBs) } as Parameters<typeof send>[0]);
      }
    } catch {}
  });

  // 최고후원자 설정을 클라우드 룸에도 한 번 올린다.
  // 위 onClientConnect 재전송은 로컬 오버레이 서버 전용이라, 클라우드(TTLS 브라우저 소스)로 쓰는
  // 오버레이는 새로고침하면 스타일 설정을 받을 길이 없어 기본 모양으로 남는다.
  // 룸(DO)이 이 설정을 보관했다가 새 접속자에게 재전송한다.
  setTimeout(() => {
    try {
      for (const overlayType of ["a", "b", "anim"] as const) {
        const rawSettings = getSetting(`topDonor:${overlayType}:settings` as never);
        if (rawSettings && typeof rawSettings === "string") {
          const overlayKey = { a: "top-donor-a", b: "top-donor-b", anim: "top-gift" }[overlayType];
          void cloudOverlayService.broadcastMessage({
            type: overlayKey, action: "settings", data: JSON.parse(rawSettings),
          } as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
        }
      }
      // 블록 스트림 설정도 클라우드 룸(DO)에 시드 — TTLS 브라우저 소스 새로고침 시 복원
      const rawBs = getSetting("blockStreamConfig");
      if (typeof rawBs === "string" && rawBs) {
        void cloudOverlayService.broadcastMessage({
          type: "overlay-config", target: "block-stream", config: JSON.parse(rawBs),
        } as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
      }
    } catch { /* 설정 시드 실패는 오버레이 기본 모양으로만 이어진다 */ }
  }, 8000);

  // Sound events via EventBus
  eventBus.subscribe("*", (event) => {
    soundService.handleEvent(event);
  });

  // TikTok LIVE 이벤트 → 파이프라인
  tikLiveService.onEvent((event) => {
    enqueueEvent(event);
  });
  // 유튜브(yukke)도 같은 입구로 넣는다 — 소비자 전부가 TikkeEvent 만 보므로
  // 오버레이·TTS·게임·사운드룰이 플랫폼을 몰라도 그대로 돈다.
  youtubeLiveService.onEvent((event) => {
    enqueueEvent(event);
  });
  // 통합 채팅용 보조 소스 — 트위치도 같은 입구로. 이벤트에 platform 표식이 있어
  // 통합 채팅 오버레이가 어디서 온 말인지 구분한다.
  twitchLiveService.onEvent((event) => {
    enqueueEvent(event);
  });
  chzzkLiveService.onEvent((event) => {
    enqueueEvent(event);
  });
  soopLiveService.onEvent((event) => {
    enqueueEvent(event);
  });
  // 투네이션 후원도 같은 입구로 — 사운드 규칙·TTS 가 소스를 몰라도 그대로 돈다.
  toonationLiveService.onEvent((event) => {
    enqueueEvent(event);
  });

  // 폰이 보낸 계좌 입금 → 선물 이벤트. 원문 알림 텍스트는 여기까지 오지 않는다.
  overlayServer.onDeposit((amount, sender, source) => {
    enqueueEvent({
      id: randomUUID(),
      type: "gift",
      timestamp: Date.now(),
      user: { userId: `${source}:${sender}`, uniqueId: sender, nickname: sender },
      giftName: source === "paypal" ? "페이팔" : "계좌 입금",
      diamondCount: amount,
      repeatCount: 1,
      isStreakEnd: true,
      message: "",
      ytAmountRaw: source === "paypal" ? `$${amount}` : `${amount.toLocaleString()}원`,
      ytPlatform: source,
      raw: { platform: source },
    } as unknown as TikkeEvent);
  });

  // 통합 포인트 — 선물이면 소스 상관없이 환산해 게이지로 보낸다.
  eventBus.subscribe("gift", (event) => {
    pointsService.handleEvent(event);
  });
  pointsService.onChange((state) => {
    // 로컬만 보내면 TTLS(클라우드 주소)에서 게이지가 안 움직인다. 양쪽 다 보낸다.
    const msg = { type: "point-gauge", payload: state } as unknown as import("../services/overlay-server").OverlayMessage;
    overlayServer.broadcast(msg);
    void cloudOverlayService.broadcastMessage(msg);
  });

  // 신청곡 오버레이의 재생 상태 보고 → 큐 진행
  overlayServer.onSongReport((kind, videoId) => {
    void import("../services/song-request").then((m) => m.reportPlayback(kind, videoId));
  });

  // 덱 액션 → 렌더러. 창이 없으면 false 를 돌려 HTTP가 503 을 내게 한다
  setDeckRunner((id) => {
    const wc = mainWindow?.webContents;
    if (!wc || wc.isDestroyed()) return false;
    wc.send("tikke:deck:run", id);
    return true;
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
  eventApiServer.stop();
  stopTikketonic();
  stopQwenTTSServer();
  closeDb();
  if (process.platform !== "darwin") app.quit();
});
