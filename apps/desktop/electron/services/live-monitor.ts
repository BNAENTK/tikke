// 내 라이브 시작 자동 감지 → 자동 연결 (TikFinity 방식). 메인 프로세스 백그라운드 서비스.
import * as TikTokLiveLib from "tiktok-live-connector";
import { tikLiveService } from "./tiklive";
import { getSetting } from "./settings";
import { connectLive } from "./live-connect";
import { youtubeLiveService } from "./youtube-live";

// 패키지에 v1.2.3(root) / v2.1.1-beta1(app) 혼재 → TS 타입 해석이 깨져 TikTokLiveConnection export를 못 봄.
// 런타임엔 실재(Object.keys 확인). 네임스페이스 import + cast로 직접 사용. fetchIsLive는 v2 클래스 메서드.
interface LiveProbeConn { fetchIsLive(): Promise<boolean> }
const TikTokLiveConnection = (TikTokLiveLib as unknown as {
  TikTokLiveConnection: new (uniqueId: string, options?: Record<string, unknown>) => LiveProbeConn;
}).TikTokLiveConnection;

const POLL_INTERVAL_MS = 10 * 1000;

let pollTimer: ReturnType<typeof setInterval> | null = null;
let ticking = false;
// 수동 해제 시 true — 자동 재연결 방지. 수동 연결/앱 재시작 시 false. 방송 자연 종료는 영향 없음(재감시 유지).
let monitorPaused = false;
// 자동 연결 실패 백오프 — 10초마다 재시도하면 서명 서버 rate limit(429)에 걸려 더 못 붙음.
// 연속 실패 시 30s→60s→120s→240s→최대 300s 대기. 성공 또는 방송 종료 시 리셋.
let connectFailCount = 0;
let nextConnectRetryAt = 0;
// 감시 대상 아이디 — 바뀌면(새 아이디 연결 시도) 백오프 리셋해 즉시 새 대상으로 시도
let lastWatchedUsername = "";

export function setMonitorPaused(paused: boolean): void {
  monitorPaused = paused;
}

// 가벼운 라이브 여부 체크 — tiktok-live-connector(TikFinity 저자 Zerody 라이브러리)의 fetchIsLive().
// 이벤트 스트림 연결 없이 라이브 여부만 조회. 내부적으로 HTML → api-live → Euler 다중 소스 폴백 (= TikFinity 방식).
// 생성자 uniqueId로 자동 roomId 해석 + 서명 처리 → net.fetch 봇차단 문제 없음. tikLiveService.status 안 건드림.
/**
 * 유튜브 라이브 여부 — 채널 핸들로 지금 켜진 방송이 있는지 본다.
 * 틱톡의 fetchIsLive 자리. 서명이 없어 호출 비용 걱정이 없다.
 */
async function checkLiveYoutube(handleOrId: string): Promise<boolean> {
  try {
    const id = await youtubeLiveService.findLiveVideoId(handleOrId);
    console.log(`[live-monitor] check(youtube) ${handleOrId} live=${!!id}`);
    return !!id;
  } catch (err) {
    console.log(`[live-monitor] check(youtube) ${handleOrId} not-live (${String(err).slice(0, 100)})`);
    return false;
  }
}

async function checkLive(username: string): Promise<boolean> {
  try {
    const sessionId = String(getSetting("tiktokSessionId") ?? "");
    // sessionId 설정 시 ttTargetIdc 필수 (라이브러리 요구). 저장된 idc 사용, 기본 alisg.
    const ttTargetIdc = String(getSetting("tiktokTargetIdc") ?? "") || "alisg";
    const conn = new TikTokLiveConnection(username, sessionId ? { sessionId, ttTargetIdc } : {});
    const live = await conn.fetchIsLive();
    console.log(`[live-monitor] check @${username} live=${live}`);
    return live;
  } catch (err) {
    console.log(`[live-monitor] check @${username} not-live (${String(err).slice(0, 100)})`);
    return false;
  }
}

async function tick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const isYoutube = getSetting("platform") === "youtube";
    const status = isYoutube ? youtubeLiveService.getStatus() : tikLiveService.getStatus();
    if (status === "connected" || status === "connecting") return;
    if (monitorPaused) return;

    const username = String(getSetting("lastConnectedUsername") ?? "").trim();
    if (!username) return;
    if (username !== lastWatchedUsername) {
      lastWatchedUsername = username;
      connectFailCount = 0;
      nextConnectRetryAt = 0;
    }

    // 게이트: 라이브일 때만 실제 연결. 오프라인이면 connectLive 호출 안 함 → status 안 건드림 → 앱 정상.
    const live = isYoutube ? await checkLiveYoutube(username) : await checkLive(username);
    if (!live) { connectFailCount = 0; nextConnectRetryAt = 0; return; }

    if (Date.now() < nextConnectRetryAt) return;

    console.log(`[live-monitor] @${username} 라이브 감지 → 자동 연결`);
    const result = await connectLive(username);
    if ("error" in result) {
      connectFailCount += 1;
      // 에러 분류: rate limit(429)만 긴 지수 백오프. WS200 등 일시적 실패는 짧게 재시도.
      // WS200("Unexpected server response: 200") = 감지 직후 방송 WS가 아직 준비 안 됨 → 곧 붙음.
      const isRateLimit = /rate limit|429|too many/i.test(result.error);
      const backoffMs = isRateLimit
        ? Math.min(300_000, 30_000 * 2 ** (connectFailCount - 1))
        : POLL_INTERVAL_MS; // 일시적 실패 → 다음 폴링(10초)에 바로 재시도
      nextConnectRetryAt = Date.now() + backoffMs;
      console.warn(`[live-monitor] 자동 연결 실패(${connectFailCount}회, ${isRateLimit ? "rate-limit" : "일시적"}): ${result.error} — ${Math.round(backoffMs / 1000)}초 후 재시도`);
    } else {
      connectFailCount = 0;
      nextConnectRetryAt = 0;
    }
  } catch (err) {
    console.warn("[live-monitor] tick error:", err);
  } finally {
    ticking = false;
  }
}

export function startLiveMonitor(): void {
  if (pollTimer) clearInterval(pollTimer);
  void tick();
  pollTimer = setInterval(() => void tick(), POLL_INTERVAL_MS);
  console.log("[live-monitor] started");
}

export function stopLiveMonitor(): void {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}
