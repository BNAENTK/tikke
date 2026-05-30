// 내 라이브 시작 자동 감지 → 자동 연결 (TikFinity 방식). 메인 프로세스 백그라운드 서비스.
import { tikLiveService } from "./tiklive";
import { getSetting } from "./settings";
import { connectLive } from "./live-connect";

const POLL_INTERVAL_MS = 5 * 1000;

let pollTimer: ReturnType<typeof setInterval> | null = null;
let ticking = false;
// 수동 해제 시 true — 자동 재연결 방지. 수동 연결/앱 재시작 시 false. 방송 자연 종료는 영향 없음(재감시 유지).
let monitorPaused = false;

export function setMonitorPaused(paused: boolean): void {
  monitorPaused = paused;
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

    // connectLive가 라이브면 연결 성공, 아니면 조용히 실패 → 다음 주기 재시도.
    // (HTML isLive 스크랩은 시작 순간 viewerCount=0 등으로 불안정 → 직접 연결 시도가 더 신뢰성 높음)
    const result = await connectLive(username);
    if ("error" in result) {
      // 라이브 중 아님/일시 오류 — 조용히 대기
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
