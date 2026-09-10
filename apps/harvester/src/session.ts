// 수집 세션 관리 — 워커 KV 세션 우선, 정적 env 폴백.
//
// 앱(운영자 설치본)은 로그인 쿠키가 바뀔 때마다 /admin/rank/session 으로 올린다
// (데스크탑 harvester 의 pushCronSession). 이 호스트는 같은 곳에서 GET 으로 받아
// 쓰므로, K 가 가끔 앱을 켜 로그인만 유지하면 호스트 세션이 알아서 최신이 된다.
// RANK_SESSION_SECRET 이 없으면 TIKTOK_SESSION_ID env 정적 값만 쓴다(만료 시 수동 교체).
import type { HarvesterConfig } from "./config";

const REFRESH_INTERVAL_MS = 15 * 60 * 1000;

export class SessionSource {
  private current = "";
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private cfg: HarvesterConfig) {
    this.current = cfg.tiktokSessionId;
  }

  get(): string {
    return this.current;
  }

  /** 워커에서 최신 세션을 받아온다. 실패해도 기존 값을 유지한다(빈 값으로 덮지 않음). */
  async refresh(): Promise<void> {
    if (!this.cfg.rankSessionSecret) return;
    try {
      const res = await fetch(`${this.cfg.workerBase}/admin/rank/session`, {
        headers: { "x-rank-secret": this.cfg.rankSessionSecret },
      });
      if (!res.ok) {
        console.warn(`[harvester] 세션 조회 실패 HTTP ${res.status}`);
        return;
      }
      const body = await res.json() as { session_id?: unknown };
      const sid = String(body.session_id ?? "").trim();
      if (sid && sid !== this.current) {
        this.current = sid;
        console.log("[harvester] 워커에서 수집 세션 갱신"); // 값은 로그에 남기지 않는다
      }
    } catch (e) {
      console.warn("[harvester] 세션 조회 오류:", String(e).slice(0, 100));
    }
  }

  async start(): Promise<void> {
    await this.refresh();
    if (this.cfg.rankSessionSecret && !this.timer) {
      this.timer = setInterval(() => void this.refresh(), REFRESH_INTERVAL_MS);
    }
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }
}
