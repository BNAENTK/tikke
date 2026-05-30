// 내 라이브 시작 자동 감지 → 자동 연결 (TikFinity 방식). 메인 프로세스 백그라운드 서비스.
import { tikLiveService } from "./tiklive";
import { getSetting } from "./settings";
import { fetchRoomSnapshot } from "./room-observer";
import { connectLive } from "./live-connect";

const POLL_INTERVAL_MS = 30 * 1000;

let pollTimer: ReturnType<typeof setInterval> | null = null;
let ticking = false;
// 수동 해제 시 true — 같은 방송에 자동 재연결 방지. 방송 종료(isLive=false) 관측 시 자동 해제.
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

    const username = String(getSetting("lastConnectedUsername") ?? "").trim();
    if (!username) return;

    const snap = await fetchRoomSnapshot(username);
    if (!snap) return;

    if (!snap.isLive) {
      // 방송 종료/오프라인 → 수동 해제 일시정지 해제. 다음 방송은 자동 연결.
      monitorPaused = false;
      return;
    }

    // 라이브 중 + 미연결. 수동 해제로 일시정지된 경우 같은 방송엔 재연결 안 함.
    if (monitorPaused) return;

    console.log(`[live-monitor] @${username} 라이브 감지 → 자동 연결`);
    const result = await connectLive(username);
    if ("error" in result) {
      console.warn(`[live-monitor] 자동 연결 실패: ${result.error}`);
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
