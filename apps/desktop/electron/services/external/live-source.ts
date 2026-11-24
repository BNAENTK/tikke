// 플랫폼 어댑터 공통 뼈대 — 상태·구독자 관리만 한다. 프로토콜은 각 어댑터가 갖는다.
//
// 어댑터가 5개(유튜브·틱톡·숲·트위치·치지직)라 같은 코드를 다섯 번 쓰게 된다.
// 상태 알림과 구독자 관리는 전부 같으므로 여기 모은다.
import type { ExtEvent as YukkeEvent } from "./types";

export type Status = "idle" | "connecting" | "connected" | "disconnected" | "error";

type StatusHandler = (status: Status, error?: string) => void;
type EventSink = (event: YukkeEvent) => void;
/**
 * 사람이 읽을 연결 기록 한 줄.
 *
 * 설치본에는 개발자 도구가 없다. 그래서 console.log 로 남긴 것은 사용자가 볼 수 없고,
 * "왜 끊겼냐" 를 물어도 답할 근거가 없었다. 화면에 그대로 띄우려고 따로 뺀다.
 */
type LogHandler = (text: string) => void;
/** 시청자수 알림. null = 모름(끊김·방송 아님). */
type ViewerHandler = (n: number | null) => void;

export abstract class LiveSource {
  protected status: Status = "idle";
  protected connectedId: string | null = null;
  /** 사람이 읽는 계정 표시(없으면 connectedId 를 쓴다) */
  protected connectedName: string | null = null;
  private statusHandlers = new Set<StatusHandler>();
  private eventHandlers = new Set<EventSink>();
  private logHandlers = new Set<LogHandler>();
  private viewerHandlers = new Set<ViewerHandler>();
  private viewerTimer: NodeJS.Timeout | null = null;

  onStatus(h: StatusHandler): () => void { this.statusHandlers.add(h); return () => this.statusHandlers.delete(h); }
  onLog(h: LogHandler): () => void { this.logHandlers.add(h); return () => this.logHandlers.delete(h); }
  onEvent(h: EventSink): () => void { this.eventHandlers.add(h); return () => this.eventHandlers.delete(h); }
  /** 동시 시청자 수(시청자수 오버레이, K 2026-09-17). 어댑터가 푸시(틱톡·유튜브)나 폴링(치지직·숲·트위치)으로 준다. */
  onViewers(h: ViewerHandler): () => void { this.viewerHandlers.add(h); return () => this.viewerHandlers.delete(h); }
  getStatus(): Status { return this.status; }
  getConnectedId(): string | null { return this.connectedId; }
  /**
   * 사람이 읽는 연결 계정(K 2026-09-21) — 콘솔에 "어느 계정으로 붙었는지" 를 보여 주려는 것이다.
   * 붙이는 데 쓴 값과 보여 줄 값이 늘 같지는 않다. 유튜브는 영상 링크로 붙어도 **채널 핸들**을 보여야 하고,
   * 치지직은 채널 id 가 알아볼 수 없는 해시라 **채널 이름**을 보여야 한다.
   * 따로 안 정한 어댑터는 붙이는 데 쓴 값을 그대로 쓴다(틱톡 아이디·숲 bid 처럼 이미 사람이 읽는 값).
   */
  getConnectedName(): string | null { return this.connectedName ?? this.connectedId; }

  protected setStatus(status: Status, error?: string): void {
    this.status = status;
    // 끊김·오류면 시청자수도 지운다 — 어댑터마다 종료 경로가 여럿이라(방송 종료 확정·disconnected 이벤트·명시적 해제) 하나씩 빠뜨렸다(Codex).
    if (status === "disconnected" || status === "error" || status === "idle") this.stopViewerPoll(true);
    for (const h of this.statusHandlers) { try { h(status, error); } catch { /* 구독자 예외는 삼킨다 */ } }
  }
  /** 화면의 연결 기록에 한 줄 남긴다. 콘솔에도 같이 찍는다(개발 중 확인용). */
  protected log(text: string): void {
    console.log(`[${this.constructor.name}] ${text}`);
    for (const h of this.logHandlers) { try { h(text); } catch { /* 구독자 예외는 삼킨다 */ } }
  }

  protected emitViewers(n: number | null): void {
    for (const h of this.viewerHandlers) { try { h(n); } catch { /* 구독자 예외는 삼킨다 */ } }
  }
  /** 30초마다 fn 으로 시청자수를 조회해 알린다. 바로 한 번 조회하고 시작한다. 이미 돌고 있으면 새로 건다. */
  protected startViewerPoll(fn: () => Promise<number | null>, everyMs = 30_000): void {
    this.stopViewerPoll(false);
    const run = (): void => { void fn().then((n) => { if (this.viewerTimer === t) this.emitViewers(n); }).catch(() => { /* 다음 회차 */ }); };
    const t = setInterval(run, everyMs);
    t.unref?.();
    this.viewerTimer = t;
    run();
  }
  /** 폴링을 멈춘다. announce 면 "모름" 을 알려 오버레이에서 이 플랫폼을 뺀다. */
  protected stopViewerPoll(announce = true): void {
    if (this.viewerTimer) { clearInterval(this.viewerTimer); this.viewerTimer = null; }
    if (announce) this.emitViewers(null);
  }

  /**
   * 조용한 연결 감시(K 2026-10-10 "채팅이 가끔 멈춰 있다 — 근본 원인").
   *
   * 채팅 소켓이 회선·공유기·플랫폼 서버 쪽에서 **소리 없이** 끊기면(반쯤 열린 소켓) close 가 오지 않는다.
   * 어댑터는 연결된 줄 알고 영영 기다리고, 채팅이 앱·방송 화면 모두에서 멈춘 채 남는다.
   * 프레임이 하나라도 오면 touch(). idleMs 동안 아무것도 안 오면 onSilent 를 한 번 부른다(어댑터가 끊고 바로 다시 붙는다).
   */
  protected silenceGuard(idleMs: number, onSilent: (quietMs: number) => void, checkMs = 5000): { touch(): void; stop(): void } {
    let last = Date.now();
    let fired = false;
    const t = setInterval(() => {
      if (fired) return;
      const q = Date.now() - last;
      if (q >= idleMs) { fired = true; clearInterval(t); try { onSilent(q); } catch { /* 어댑터 예외는 삼킨다 */ } }
    }, checkMs);
    t.unref?.();
    return { touch: () => { last = Date.now(); }, stop: () => { fired = true; clearInterval(t); } };
  }

  protected emit(event: YukkeEvent): void {
    for (const h of this.eventHandlers) { try { h(event); } catch { /* 구독자 예외는 삼킨다 */ } }
  }

  abstract connect(input: string): Promise<void>;
  abstract disconnect(): Promise<void>;
}
