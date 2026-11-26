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
import { signProvider } from "../services/sign-provider";
import { setDeckRunner } from "../services/deck";
import { eventApiServer } from "../services/event-api-server";
import { overlayRulesService } from "../services/overlay-rules-service";
import { autoLikeService } from "../services/auto-like";
import { commandService } from "../services/command-service";
import { initUpdater, checkForUpdates } from "../services/updater";
import { stopServer as stopTikketonic } from "../services/tikketonic-service";
import { startQwenTTSServer, stopQwenTTSServer } from "../services/qwen-tts-manager";
import { cloudOverlayService } from "../services/cloud-overlay";
import { getSetting, setSetting, setOnSettingChanged } from "../services/settings";
import { startPolling as startGiftPolling } from "../services/tikfinity-gift-service";
import { pullSettingsFromCloud, schedulePushToCloud } from "../services/cloud-sync";
import { initTelegram } from "../services/telegram";
import { initMinecraft } from "../services/minecraft";
import { initGtaBridge } from "../services/gta-bridge";
import { topDonorService } from "../services/top-donor-service";
import { startCutoffHarvester } from "../services/league-cutoff-harvester";
import { semantleService } from "../services/semantle-service";
import { recordVisit as crmRecordVisit, recordGift as crmRecordGift, getCard as crmGetCard, resetSession as crmResetSession, updateProfile as crmUpdateProfile } from "../services/crm-collector";
import { recordGift as rollupRecordGift, resetSession as rollupResetSession } from "../services/viewer-rollup";
import { fetchUserProfile } from "../services/user-info-fetcher";
import { startCohost, greetViewerAuto } from "../services/cohost-ai";
import { interestScoreService, startInterestScore } from "../services/interest-score";
import { startRoomObserver } from "../services/room-observer";
import { startLiveMonitor } from "../services/live-monitor";
import { startPingHeartbeat, markAuthReady } from "../services/ping";
import { externalSources, toonationService } from "../services/external";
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
// 종료 진행 중 여부. 종료 중 두 번째 실행이 창을 새로 띄우지 않게 한다.
let quitting = false;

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

  // 서명용 히든 창은 연결이 끝나도 몇 분 더 살아 있다. 그 창이 남아 있으면
  // 메인 창을 닫아도 "모든 창이 닫힘" 이 오지 않아 앱이 종료되지 않는다.
  mainWindow.on("close", () => {
    try { signProvider.stop(); } catch { /* 정리 실패가 종료를 막지 않게 */ }
    // 투네이션 숨은 알림창도 남으면 "모든 창이 닫힘" 이 안 와 앱이 안 꺼진다.
    void externalSources.stopAll().catch(() => { /* 위와 같음 */ });
  });
  // 메인 창이 닫히면 앱을 끝낸다. "모든 창이 닫힘" 만 기다리면 안 된다 — 숨은 헬퍼 창(순위·프로필·
  // TikTok 로그인 등)은 페이지의 beforeunload 로 close() 가 취소돼 남을 수 있고, 그러면 그 이벤트가
  // 영영 오지 않아 창 없는 Tikke.exe 가 single-instance 잠금을 쥔 채 남는다 → 다음 더블클릭 무반응
  // (2026-11-27 원격 PC 실측).
  mainWindow.on("closed", () => {
    mainWindow = null;
    quitIfNoVisibleWindows();
  });

  if (process.env.NODE_ENV === "development" || process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL ?? "http://localhost:5173");
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

/**
 * 사용자에게 보이는 창이 하나도 없으면 앱을 끝낸다. PiP 처럼 사용자가 띄운 창이 남아 있으면
 * 그 창이 닫힐 때 다시 불린다(아래 browser-window-created 훅).
 */
function quitIfNoVisibleWindows(): void {
  if (process.platform === "darwin") return;
  const visible = BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible());
  if (!visible) app.quit();
}

let servicesStopped = false;
/**
 * 백그라운드 서비스 정리. window-all-closed 와 will-quit 양쪽에서 부른다 — app.quit() 으로 끝나면
 * window-all-closed 가 오지 않으므로 will-quit 에서도 불러야 DB 저장 등이 빠지지 않는다.
 * 단계마다 따로 감싼다. 예전엔 하나만 예외를 던져도 뒤의 app.quit() 에 도달하지 못했고,
 * 글로벌 크래시 가드(uncaughtException)가 그 예외를 삼켜 창 없는 프로세스가 남았다.
 */
function shutdownServices(): void {
  if (servicesStopped) return;
  servicesStopped = true;
  const steps: Array<[string, () => unknown]> = [
    ["overlayServer", () => overlayServer.stop()],
    ["signProvider", () => signProvider.stop()],   // 히든 서명 창 정리 — 안 닫으면 프로세스가 남는다
    ["eventApiServer", () => eventApiServer.stop()],
    ["tikketonic", () => stopTikketonic()],
    ["qwenTTS", () => stopQwenTTSServer()],
    ["db", () => closeDb()],
  ];
  for (const [name, step] of steps) {
    try { step(); } catch (err) { console.error(`[shutdown] ${name} 정리 실패`, err); }
  }
}

/**
 * 앱 이벤트를 받을 창들. 서명용 히든 창은 우리 앱 화면이 아니라 TikTok 페이지라 뺀다.
 */
function appWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && !signProvider.isSignWindow(w) && !toonationService.isOwnWindow(w));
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
    for (const w of appWindows()) {
      w.webContents.send("tikke:event", event);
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
    for (const w of appWindows()) {
      w.webContents.send("tikke:gifts:assetUpdated", asset);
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
    // 일별/선물별 롤업 — CRM 누적(합계)만으로는 못 만드는 그래프·선물 top의 재료
    rollupRecordGift(
      u.uniqueId,
      Number(ev["giftId"] ?? 0),
      String(ev["giftName"] ?? ""),
      Number(ev["repeatCount"] ?? 1),
      diamond,
      u.nickname,
    );
  });

  // 12. 연결 종료 시 CRM 세션 캐시 리셋
  tikLiveService.onStatus((status) => {
    if (status === "disconnected" || status === "error" || status === "idle") {
      crmResetSession();
      rollupResetSession();
    }
  });

  // 13. 가상 코호스트 AI (N15) — chat 이벤트 구독 + interval 타이머
  startCohost();

  // 14. D1 — cloudOverlay 상태 변경 시 렌더러 전체 브로드캐스트
  cloudOverlayService.onHealthChange((h) => {
    for (const w of appWindows()) {
      w.webContents.send("tikke:cloudOverlay:health", h);
    }
  });

  // 16. P2 — 다중 룸 관찰
  startRoomObserver();

  // 16-1. 내 라이브 자동 감지 → 자동 연결 (TikFinity 방식)
  startLiveMonitor();

  // 15. N1 — 라이브 흥미도 점수
  startInterestScore();
  interestScoreService.onSample((s) => {
    for (const w of appWindows()) {
      w.webContents.send("tikke:interest:sample", s);
    }
  });
  interestScoreService.onSuggestion((s) => {
    for (const w of appWindows()) {
      w.webContents.send("tikke:interest:suggestion", s);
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
      // 파일 선택창에 "모든 파일" 옵션이 있어 아래 확장자를 이미 쓰는 사용자가 있을 수 있다.
      // 차단 목적은 오디오가 아닌 파일(설정·토큰) 읽기 방지이므로 오디오는 넓게 허용한다.
      aac: "audio/aac", opus: "audio/opus", oga: "audio/ogg", weba: "audio/webm",
      webm: "audio/webm", mp4: "audio/mp4", m4b: "audio/mp4", wma: "audio/x-ms-wma",
      aif: "audio/aiff", aiff: "audio/aiff",
    };
    const contentType = mimeMap[ext] ?? "audio/mpeg";
    // 오디오 파일만 연다. 예전엔 경로 검사 없이 readFileSync 해서, 이 프로토콜로 로컬의
    // 아무 파일이나(설정·토큰 파일 포함) 바이트를 읽어낼 수 있었다.
    if (!(ext in mimeMap)) {
      console.warn("[tikke-sound] 허용되지 않은 확장자 차단:", ext);
      return new Response("forbidden", { status: 403 });
    }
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

  // 신청곡을 쓰는 사용자면 검색 구성요소(yt-dlp, ~17MB)를 미리 받아 둔다.
  // 예전엔 이 바이너리가 음원 추출 화면의 버튼으로만 깔려서, 그 화면을 안 쓴 사용자는
  // 신청곡이 통째로 안 됐고 화면에는 "곡을 못 찾았습니다"만 떴다(원인과 무관한 문구).
  // 첫 신청 때 받아도 되지만 그러면 그 한 곡만 몇 초 늦는다 — 미리 준비한다.
  if (getSetting("songRequestEnabled" as never) === true) {
    void import("../services/ytmp3-service")
      .then((m) => m.ensureYtdlp((l) => console.log("[song]", l.trim())))
      .then((ok) => { if (!ok) console.warn("[song] 검색 구성요소 준비 실패 — 첫 신청 때 다시 시도한다"); })
      .catch(() => {});
  }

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
      // 한 번 실패했다고 로그인 화면을 띄우면, 네트워크 순단이나 일시적 오류에도
      // "로그아웃됐다" 로 보인다. 토큰은 그대로 두고 짧게 재시도한다.
      // 재시도는 짧게 두 번까지만. 창 띄우기 전에 매달리면 폐기된 토큰일 때 매 실행이 느려진다.
      // refresh token 이 죽은 경우(invalid/expired)는 재시도해도 같은 답이라 즉시 포기한다.
      for (let attempt = 1; attempt <= 2 && !restoredSession; attempt++) {
        if (attempt > 1) await new Promise((r) => setTimeout(r, 1200));
        try {
          restoredSession = await restoreSession(stored.accessToken, stored.refreshToken);
        } catch (e) {
          const msg = String(e);
          console.warn(`[auth] 세션 복원 실패(${attempt}/2):`, msg.slice(0, 120));
          if (/invalid|expired|not found|revoked|400/i.test(msg)) break; // 영구 실패 — 재시도 무의미
        }
      }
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
  // 복원 시도가 끝났다(성공/실패/미설정 무관). 대기 중이던 /ping 을 풀어준다 —
  // 자동 연결이 이 지점보다 먼저 붙어도 토큰이 실린 뒤에 알림이 나가게 된다.
  markAuthReady();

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
  topDonorService.start();
  // 선물 목록 수집 — 예전엔 선물 브라우저 화면을 열어야만 시작해서, 그 화면을 안 열면
  // 5월 정적 목록으로만 돌았다. 사용자가 명시적으로 끈 경우(tikfinityGiftAutoStart=false)는 존중한다.
  if (getSetting("tikfinityGiftAutoStart") !== false) {
    startGiftPolling(30 * 60 * 1000, (gifts) => {
      for (const win of appWindows()) {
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
  // 외부 플랫폼(유튜브·투네이션·펀네이션) → 같은 파이프라인. 마지막에 켜 둔 연결은 여기서 다시 붙는다.
  externalSources.init(
    (event) => enqueueEvent(event),
    (state) => { for (const w of appWindows()) w.webContents.send("tikke:ext:state", state); },
  );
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
    if (appWindows().length === 0) createWindow();
  });
});

app.on("second-instance", () => {
  if (quitting) return;
  // 메인 창이 없거나 이미 파괴됐으면 새로 띄운다. 예전엔 파괴된 창만 만지다 아무것도 안 떠
  // "더블클릭해도 무반응" 이 됐다.
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
});

// 메인 창이 닫힌 뒤 남은 창(PiP 등)이 닫힐 때도 종료 여부를 다시 본다.
app.on("browser-window-created", (_e, win) => {
  win.on("closed", () => {
    if (!mainWindow && !quitting) setImmediate(quitIfNoVisibleWindows);
  });
});

app.on("before-quit", () => {
  quitting = true;
  // 숨은 창은 페이지가 close() 를 취소해 종료 자체를 막을 수 있다. destroy() 는 취소되지 않으므로 먼저 치운다.
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed() && w !== mainWindow && !w.isVisible()) w.destroy();
  }
  // 최후 보루: 어떤 이유로든 종료가 멈추면 5초 뒤 강제 종료한다. 크래시 가드가 예외를 삼키므로 필요하다.
  setTimeout(() => { shutdownServices(); app.exit(0); }, 5000).unref();
});

app.on("will-quit", () => {
  shutdownServices();
});

app.on("window-all-closed", () => {
  shutdownServices();
  if (process.platform !== "darwin") app.quit();
});
