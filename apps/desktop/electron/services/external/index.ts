// 외부 플랫폼 연동 관리 — 유튜브·치지직·투네이션·펀네이션(결제·라이브) 어댑터를 tikke 파이프라인에 잇는다.
//
// 어댑터는 유케에서 옮긴 것이고(./youtube.ts 등), 여기서는
//  1) 어댑터 이벤트(ExtEvent) → TikkeEvent 변환 — TikTok 이벤트와 같은 enqueueEvent() 로 넣는다
//  2) 연결·해제와 마지막 입력 저장, 앱 시작 때 다시 붙기
//  3) 상태·연결 기록을 렌더러로 알리기
// 만 한다. 결정과 이유는 tikke/context-notes-external-platforms.md.
import type { TikkeEvent, TikkePlatform } from "@tikke/shared";
import { getSetting, setSetting } from "../settings";
import type { LiveSource, Status } from "./live-source";
import type { ExtEvent } from "./types";
import { youtubeService } from "./youtube";
import { chzzkService } from "./chzzk";
import { toonationService } from "./toonation";
import { funnationService } from "./funnation";
import { funnationLiveService } from "./funnation-live";

export type ExtKey = "youtube" | "chzzk" | "toonation" | "funnation" | "funlive";
export const EXT_KEYS: ExtKey[] = ["youtube", "chzzk", "toonation", "funnation", "funlive"];

const SERVICES: Record<ExtKey, LiveSource> = {
  youtube: youtubeService,
  chzzk: chzzkService,
  toonation: toonationService,
  funnation: funnationService,
  funlive: funnationLiveService,
};

export interface ExtState {
  key: ExtKey;
  status: Status;
  error?: string;
  /** 사람이 읽는 연결 대상(채널 핸들·방송국 이름 등) */
  name: string | null;
  /** 저장된 입력(다음 연결에 미리 채운다) */
  input: string;
  /** 앱을 켜면 다시 붙을지 — 마지막에 연결한 채로 두었으면 true */
  on: boolean;
  /** 최근 연결 기록(최신이 뒤) */
  logs: string[];
}

interface Saved { input?: string; on?: boolean }
type SavedMap = Partial<Record<ExtKey, Saved>>;

function loadSaved(): SavedMap {
  try {
    const raw = getSetting("extSources");
    const j = typeof raw === "string" && raw ? JSON.parse(raw) as unknown : {};
    return j && typeof j === "object" ? j as SavedMap : {};
  } catch { return {}; }
}
function saveSaved(key: ExtKey, patch: Saved): void {
  const all = loadSaved();
  all[key] = { ...all[key], ...patch };
  setSetting("extSources", JSON.stringify(all));
}

/** 원화 → 코인(다이아) 환산. 0 이하면 환산하지 않는다(코인 0). */
export function krwToCoins(krw: number, krwPerCoin: number): number {
  if (!(krw > 0) || !(krwPerCoin > 0)) return 0;
  return Math.max(1, Math.round(krw / krwPerCoin));
}

/**
 * 어댑터 이벤트 → TikkeEvent.
 * - 채팅 → chat (raw.msgId 에 원본 id — 기존 채팅 중복 거름이 그대로 동작)
 * - 후원 → gift (giftId 0, 이름 "투네이션 5,000원", 코인 = 원화 ÷ 환산값). 원본 금액·메시지는 따로 남긴다.
 * 사용자 id 는 플랫폼 접두를 붙여 TikTok uniqueId 와 섞이지 않게 한다.
 */
export function toTikkeEvent(e: ExtEvent, krwPerCoin: number): TikkeEvent {
  const platform: TikkePlatform = e.source;
  const uid = e.source === "youtube" ? `yt:${e.user.id}` : e.user.id;
  const user = { userId: uid, uniqueId: uid, nickname: e.user.nickname, profilePictureUrl: e.user.avatarUrl };
  if (e.type === "chat") {
    return {
      id: e.id, type: "chat", timestamp: e.timestamp, platform, user, message: e.message,
      raw: { platform, msgId: e.id, ...(e.emotes?.length ? { emotes: e.emotes } : {}) },
    };
  }
  const message = e.message?.trim() || undefined;
  return {
    id: e.id, type: "gift", timestamp: e.timestamp, platform, user,
    // giftId 는 비운다 — TOP GIFT 등은 `giftId ?? giftName` 으로 묶는데, 0 을 넣으면 모든 외부 후원이
    // 한 칸으로 합쳐져 금액·이름이 마지막 값으로 덮였다(Codex 리뷰). 이름이 플랫폼·종류·금액을 가른다.
    giftName: `${e.kind} ${e.amount.toLocaleString("ko-KR")}원`,
    repeatCount: 1,
    isStreakEnd: true,
    diamondCount: krwToCoins(e.amount, krwPerCoin),
    donationAmount: e.amount,
    donationMessage: message,
    raw: { platform, kind: e.kind, amount: e.amount, unit: e.unit, amountText: e.raw, message, gradeText: e.user.gradeText },
  };
}

type Notify = (state: ExtState) => void;

class ExternalSources {
  private sink: ((e: TikkeEvent) => void) | null = null;
  private notify: Notify | null = null;
  private errors: Partial<Record<ExtKey, string>> = {};
  private logs: Record<ExtKey, string[]> = { youtube: [], chzzk: [], toonation: [], funnation: [], funlive: [] };
  /** 유튜브 방송 대기 — 방송 전에 켜 두면 1분마다 다시 찾는다(TikTok 자동 연결과 같은 느낌). */
  private ytWait: NodeJS.Timeout | null = null;
  /** connect() 진행 중 — 어댑터가 새로 붙기 전에 앞 연결을 닫으며 내는 disconnected 를 가른다. */
  private busy: Partial<Record<ExtKey, boolean>> = {};
  private started = false;
  /** 앱 종료 중 — 연결을 닫아도 방송 대기를 다시 걸지 않는다. */
  private stopping = false;
  /** 최근 이벤트 id(모든 플랫폼 공용) */
  private seen = new Set<string>();

  private once(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > 1000) {
      const old = this.seen.values().next().value;
      if (old !== undefined) this.seen.delete(old);
    }
    return true;
  }

  init(sink: (e: TikkeEvent) => void, notify: Notify): void {
    if (this.started) return;
    this.started = true;
    this.sink = sink;
    this.notify = notify;
    for (const key of EXT_KEYS) {
      const svc = SERVICES[key];
      svc.onEvent((e) => {
        // 같은 id 는 한 번만 — 펀네이션 후원은 위젯·라이브 채팅 두 소켓으로 같은 id 가 올 수 있다
        // (위젯이 방 입장 뒤 2초 "연결 중" 동안 이미 후원을 넘긴다). DB 는 INSERT OR IGNORE 지만 발행은 두 번 된다(Codex 리뷰).
        if (!this.once(e.id)) return;
        try {
          const coins = Number(getSetting("extKrwPerCoin"));
          this.sink?.(toTikkeEvent(e, Number.isFinite(coins) ? coins : 7));
        } catch (err) {
          console.warn(`[ext:${key}] 이벤트 변환 실패:`, String(err).slice(0, 120));
        }
      });
      svc.onStatus((status, error) => {
        if (error) this.errors[key] = error;
        else if (status === "connected") delete this.errors[key];
        // 유튜브 방송이 끝나 연결이 풀렸는데 켜 둔 상태면 다음 방송을 기다린다(연결 중 앞 연결 정리로 오는 disconnected 는 뺀다).
        if (key === "youtube" && status === "disconnected" && !this.busy.youtube && !this.ytWait && !this.stopping) {
          const s = loadSaved().youtube;
          if (s?.on && s.input) this.startYtWait(s.input);
        }
        this.emitState(key);
      });
      svc.onLog((text) => {
        const list = this.logs[key];
        list.push(`${new Date().toLocaleTimeString("ko-KR", { hour12: false })} ${text}`);
        if (list.length > 40) list.splice(0, list.length - 40);
        this.emitState(key);
      });
    }
    // 펀네이션 위젯(결제) 연결이 붙어 있으면 후원은 그쪽이 받는다 — 라이브 채팅 소켓으로도 같은 후원이 온다.
    funnationLiveService.setDonationsElsewhere(() => funnationService.getStatus() === "connected");

    // 마지막에 연결해 둔 것은 앱을 켜면 다시 붙는다.
    const saved = loadSaved();
    for (const key of EXT_KEYS) {
      const s = saved[key];
      if (s?.on && s.input) void this.connect(key, s.input, { auto: true }).catch(() => { /* 상태·기록에 남는다 */ });
    }
  }

  state(key: ExtKey): ExtState {
    const svc = SERVICES[key];
    const saved = loadSaved()[key] ?? {};
    return {
      key,
      status: svc.getStatus(),
      error: this.errors[key],
      name: svc.getConnectedName(),
      input: saved.input ?? "",
      on: !!saved.on,
      logs: [...this.logs[key]],
    };
  }
  states(): ExtState[] { return EXT_KEYS.map((k) => this.state(k)); }

  private emitState(key: ExtKey): void {
    try { this.notify?.(this.state(key)); } catch { /* 창이 없으면 그만 */ }
  }

  async connect(key: ExtKey, input: string, opts: { auto?: boolean } = {}): Promise<ExtState> {
    const svc = SERVICES[key];
    const value = String(input ?? "").trim().slice(0, 500);
    saveSaved(key, { input: value, on: true });
    if (key === "youtube") this.stopYtWait();
    delete this.errors[key];
    this.busy[key] = true;
    try {
      await svc.connect(value);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.errors[key] = msg;
      // 유튜브는 방송을 켜기 전이면 못 찾는다 — 켜 둔 채로 1분마다 다시 찾는다.
      if (key === "youtube" && /\[YT-4(10|20)\]/.test(msg)) this.startYtWait(value);
      this.emitState(key);
      if (!opts.auto) throw e;
    } finally {
      this.busy[key] = false;
    }
    return this.state(key);
  }

  async disconnect(key: ExtKey): Promise<ExtState> {
    saveSaved(key, { on: false });
    if (key === "youtube") this.stopYtWait();
    delete this.errors[key];
    await SERVICES[key].disconnect();
    return this.state(key);
  }

  private startYtWait(input: string): void {
    this.stopYtWait();
    const t = setInterval(() => {
      const s = loadSaved().youtube;
      if (!s?.on || s.input !== input) { this.stopYtWait(); return; }
      const st = youtubeService.getStatus();
      if (st === "connected" || st === "connecting") return;
      void youtubeService.connect(input).then(() => {
        // 이 대기가 아직 현재 것이고 실제로 붙었을 때만 정리한다. 조회 중에 해제·다른 채널 연결이 오면
        // 늦게 끝난 옛 조회가 새 채널의 대기까지 지웠다(Codex 리뷰).
        if (this.ytWait !== t || youtubeService.getStatus() !== "connected") return;
        this.stopYtWait();
        delete this.errors.youtube;
        this.emitState("youtube");
      }).catch(() => { /* 아직 방송 전 — 다음 회차 */ });
    }, 60_000);
    t.unref?.();
    this.ytWait = t;
    const list = this.logs.youtube;
    list.push(`${new Date().toLocaleTimeString("ko-KR", { hour12: false })} 방송을 켜면 자동으로 붙습니다(1분마다 확인).`);
  }
  private stopYtWait(): void {
    if (this.ytWait) { clearInterval(this.ytWait); this.ytWait = null; }
  }

  /** 앱 종료 — 저장된 on 은 그대로 두고 연결만 닫는다(다음 실행 때 다시 붙도록). */
  async stopAll(): Promise<void> {
    this.stopping = true;
    this.stopYtWait();
    await Promise.all(EXT_KEYS.map((k) => SERVICES[k].disconnect().catch(() => { /* 이미 닫힘 */ })));
  }
}

export const externalSources = new ExternalSources();
export { toonationService };
