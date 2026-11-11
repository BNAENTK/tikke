// 내 라이브 시작 자동 감지 → 자동 연결 (TikFinity 방식). 메인 프로세스 백그라운드 서비스.
import * as TikTokLiveLib from "tiktok-live-connector";
import { tikLiveService } from "./tiklive";
import { getSetting } from "./settings";
import { connectLive } from "./live-connect";
import { isRateLimitError } from "./connect-error";

// 패키지에 v1.2.3(root) / v2.1.1-beta1(app) 혼재 → TS 타입 해석이 깨져 TikTokLiveConnection export를 못 봄.
// 런타임엔 실재(Object.keys 확인). 네임스페이스 import + cast로 직접 사용. fetchIsLive는 v2 클래스 메서드.
interface LiveProbeConn { fetchIsLive(): Promise<boolean> }
const TikTokLiveConnection = (TikTokLiveLib as unknown as {
  TikTokLiveConnection: new (uniqueId: string, options?: Record<string, unknown>) => LiveProbeConn;
}).TikTokLiveConnection;

const POLL_INTERVAL_MS = 10 * 1000;
// 라이브 확인이 막혔을 때 직접 연결을 다시 시도하는 간격
const BLIND_RETRY_MS = 60 * 1000;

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
// unknown = 조회 자체가 실패해 라이브인지 아닌지 모르는 상태. "방송 아님"과 다르다.
// TikTok WAF 가 브라우저가 아닌 요청을 막으면 HTML·api-live·Euler 세 경로가 한꺼번에 죽는다
// (FetchIsLiveError, 메시지 빈 문자열). 이걸 not-live 로 삼키면 방송 중인데도 자동 연결이 영영 안 된다.
async function checkLive(username: string): Promise<{ live: boolean; rateLimited: boolean; unknown: boolean }> {
  try {
    const sessionId = String(getSetting("tiktokSessionId") ?? "");
    // sessionId 설정 시 ttTargetIdc 필수 (라이브러리 요구). 저장된 idc 사용, 기본 alisg.
    const ttTargetIdc = String(getSetting("tiktokTargetIdc") ?? "") || "alisg";
    const conn = new TikTokLiveConnection(username, sessionId ? { sessionId, ttTargetIdc } : {});
    const live = await conn.fetchIsLive();
    console.log(`[live-monitor] check @${username} live=${live}`);
    return { live, rateLimited: false, unknown: false };
  } catch (err) {
    // 예전엔 429 도 그냥 "not-live" 로 삼켰다. 그러면 아래에서 백오프가 리셋돼
    // 10초마다 계속 서명 서버를 찔러 한도가 영영 안 풀렸다.
    // 하위 오류(errors[])에도 429 가 숨어 있을 수 있어 같이 본다.
    const subs = ((err as { errors?: unknown[] })?.errors ?? []).map((e) => String((e as Error)?.message ?? e));
    const rateLimited = isRateLimitError(err) || subs.some((m) => isRateLimitError(m));
    const detail = subs.length ? subs.map((m) => m.slice(0, 60)).join(" | ") : String(err).slice(0, 100);
    console.log(`[live-monitor] check @${username} ${rateLimited ? "rate-limited" : "확인 실패"} (${detail})`);
    return { live: false, rateLimited, unknown: !rateLimited };
  }
}

async function tick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const status = tikLiveService.getStatus();
    if (status === "connected" || status === "connecting") return;
    if (monitorPaused) return;

    const username = String(getSetting("lastConnectedUsername") ?? "").trim();
    if (!username) return;
    if (username !== lastWatchedUsername) {
      lastWatchedUsername = username;
      connectFailCount = 0;
      nextConnectRetryAt = 0;
    }

    // 백오프 중이면 라이브 체크조차 하지 않는다. fetchIsLive 도 서명 서버를 쓰므로,
    // 429 로 쉬는 동안 10초마다 계속 찔러 대면 한도가 영영 안 풀린다.
    if (Date.now() < nextConnectRetryAt) return;

    // 게이트: 라이브일 때만 실제 연결. 오프라인이면 connectLive 호출 안 함 → status 안 건드림 → 앱 정상.
    const probe = await checkLive(username);
    if (probe.rateLimited) {
      // 라이브 여부조차 확인 못 한 상태다. 연결 실패와 같은 지수 백오프를 태운다.
      connectFailCount += 1;
      nextConnectRetryAt = Date.now() + Math.min(300_000, 30_000 * 2 ** (connectFailCount - 1));
      console.warn(`[live-monitor] 라이브 확인이 서명 한도에 걸림(${connectFailCount}회) — ${Math.round((nextConnectRetryAt - Date.now()) / 1000)}초 대기`);
      return;
    }
    if (!probe.live && !probe.unknown) { connectFailCount = 0; nextConnectRetryAt = 0; return; }

    // 확인 실패(차단)면 방송 여부를 모른다. 연결 경로는 히든 창 서명이라 차단을 통과하므로
    // 직접 붙어 본다. 방송이 꺼져 있어도 매번 도는 시도라 1분 간격으로만 한다.
    console.log(probe.unknown
      ? `[live-monitor] @${username} 라이브 확인 불가 → 직접 연결 시도`
      : `[live-monitor] @${username} 라이브 감지 → 자동 연결`);
    const result = await connectLive(username);
    if ("error" in result && probe.unknown) {
      const isRateLimit = result.rateLimited || isRateLimitError(result.error);
      if (isRateLimit) connectFailCount += 1;
      const backoffMs = isRateLimit
        ? Math.min(300_000, 30_000 * 2 ** (connectFailCount - 1))
        : BLIND_RETRY_MS;
      nextConnectRetryAt = Date.now() + backoffMs;
      console.log(`[live-monitor] 직접 연결 실패: ${result.error} — ${Math.round(backoffMs / 1000)}초 후 재시도`);
    } else if ("error" in result) {
      connectFailCount += 1;
      // 에러 분류: rate limit(429)만 긴 지수 백오프. WS200 등 일시적 실패는 짧게 재시도.
      // WS200("Unexpected server response: 200") = 감지 직후 방송 WS가 아직 준비 안 됨 → 곧 붙음.
      // 판정은 connectLive 가 원문 기준으로 준 플래그로 한다. 예전엔 번역된 한국어 문구를
      // 영어 정규식으로 검사해 항상 false 였고, 그래서 429 인데 10초마다 재시도해 한도가 계속 막혔다.
      const isRateLimit = result.rateLimited || isRateLimitError(result.error);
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
