// 통합 포인트 — 틱톡 선물·투네이션·계좌 입금을 한 점수로 합쳐 게이지에 보낸다.
//
// 소스가 뭐든 이미 TikkeEvent(gift) 로 들어와 있다. 여기서는 환산과 팀 배정만 한다.
import type { TikkeEvent } from "@tikke/shared";

export type TeamRule = "source" | "manual" | "tag";
export type GaugeMode = "total" | "1v1" | "2v2";

/**
 * 소스별 환산. "기준 수량당 몇 점" 으로 받는다 —
 * "투네이션 100원 = 90점" 을 0.9 로 계산해 넣게 하면 실수한다.
 */
export interface Rate { per: number; points: number }

export interface PointsConfig {
  enabled: boolean;
  mode: GaugeMode;
  teamRule: TeamRule;
  /** 소스 키 → 환산. 소스마다 단위가 다르다(다이아 개 / 원 / 달러) */
  rates: Record<string, Rate>;
  /** teamRule="source" 일 때 소스 → 팀. 값은 팀 인덱스(0부터) */
  sourceTeam: Record<string, number>;
  /** teamRule="manual" 일 때 후원자 이름(소문자) → 팀 인덱스 */
  manualTeam: Record<string, number>;
  /** 팀 이름 */
  teamNames: string[];
  /** 게이지가 가득 차는 점수. 0이면 지금까지 최고 팀 기준으로 자동 */
  goal: number;
}

export const DEFAULT_POINTS: PointsConfig = {
  enabled: false,
  mode: "total",
  teamRule: "source",
  rates: {
    youtube: { per: 1, points: 1 },        // 슈퍼챗 1원
    tiktok: { per: 1, points: 7 },         // 다이아 1개
    toonation: { per: 100, points: 90 },   // 투네이션 100원
    deposit: { per: 1, points: 1 },        // 계좌 입금 1원
    paypal: { per: 1, points: 1000 },      // 페이팔 1달러
  },
  sourceTeam: { tiktok: 0, youtube: 0, toonation: 1, deposit: 1, paypal: 1 },
  manualTeam: {},
  teamNames: ["A", "B", "C", "D"],
  goal: 0,
};

export interface TeamState { name: string; points: number; contributors: number }
export interface PointsState { mode: GaugeMode; teams: TeamState[]; total: number; goal: number }

type Listener = (state: PointsState) => void;

/** 모드가 정하는 팀 수. 토탈은 한 덩어리다. */
function teamCount(mode: GaugeMode): number {
  return mode === "1v1" ? 2 : mode === "2v2" ? 4 : 1;
}

/** 이벤트의 소스. 틱톡은 표식이 없어 기본값이 된다. */
export function sourceOf(event: TikkeEvent): string {
  const e = event as unknown as { ytPlatform?: string; raw?: { platform?: string } };
  return e.ytPlatform ?? e.raw?.platform ?? "tiktok";
}

/**
 * 이벤트 하나가 몇 점인지. 소스에 따라 단위가 다르다 —
 * 틱톡은 다이아 개수, 투네이션·입금은 원.
 */
/** 소스의 환산. 설정에 없으면 1:1 로 둔다 — 점수가 통째로 증발하는 것보다 낫다. */
export function rateOf(src: string, cfg: PointsConfig): Rate {
  const r = cfg.rates?.[src];
  if (r && Number.isFinite(r.per) && r.per > 0 && Number.isFinite(r.points)) return r;
  return { per: 1, points: 1 };
}

export function pointsOf(event: TikkeEvent, cfg: PointsConfig): number {
  const e = event as unknown as { diamondCount?: number; repeatCount?: number };
  const src = sourceOf(event);
  const amount = Number(e.diamondCount ?? 0);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  // 연타(streak)는 틱톡만 있다. 현금 후원은 1회다.
  const times = src === "tiktok" ? Math.max(1, Number(e.repeatCount ?? 1)) : 1;
  const { per, points } = rateOf(src, cfg);
  return Math.max(0, Math.round((amount * times * points) / per));
}

/**
 * 이 후원이 어느 팀인지. 팀이 하나뿐이면(토탈) 항상 0.
 * 규칙에 안 맞으면 0번 팀으로 보낸다 — 버리면 점수가 증발한다.
 */
export function teamOf(event: TikkeEvent, cfg: PointsConfig): number {
  const n = teamCount(cfg.mode);
  if (n === 1) return 0;
  const e = event as unknown as { message?: string; user?: { nickname?: string; uniqueId?: string } };

  if (cfg.teamRule === "tag") {
    // 후원 메시지 앞의 !A / !B 태그. 후원자가 직접 고른다.
    const m = /^\s*!\s*([A-Za-z0-9가-힣]{1,8})/.exec(String(e.message ?? ""));
    if (m) {
      const tag = m[1].toLowerCase();
      const idx = cfg.teamNames.findIndex((t) => t.toLowerCase() === tag);
      if (idx >= 0 && idx < n) return idx;
    }
    return 0;
  }
  if (cfg.teamRule === "manual") {
    const key = String(e.user?.uniqueId ?? e.user?.nickname ?? "").toLowerCase();
    const idx = cfg.manualTeam[key];
    return Number.isInteger(idx) && idx >= 0 && idx < n ? idx : 0;
  }
  // source — 소스별 고정
  const idx = cfg.sourceTeam[sourceOf(event)];
  return Number.isInteger(idx) && idx >= 0 && idx < n ? idx : 0;
}

class PointsService {
  private cfg: PointsConfig = { ...DEFAULT_POINTS };
  private points: number[] = [0];
  private contributors: Set<string>[] = [new Set()];
  private listeners = new Set<Listener>();

  onChange(l: Listener): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }

  getConfig(): PointsConfig { return { ...this.cfg }; }

  setConfig(next: Partial<PointsConfig>): void {
    const prevMode = this.cfg.mode;
    // 저장된 설정에 없는 필드는 기본값으로 채운다 — 필드를 추가하면 구 설정에는 undefined 다.
    this.cfg = { ...DEFAULT_POINTS, ...this.cfg, ...next };
    // 구 설정(perDiamond/perWon)을 쓰던 사용자는 rates 가 없다. 값을 살려 옮긴다.
    const old = next as unknown as { perDiamond?: number; perWon?: number };
    if (!next.rates && (typeof old.perDiamond === "number" || typeof old.perWon === "number")) {
      const d = old.perDiamond, w = old.perWon;
      this.cfg.rates = {
        ...this.cfg.rates,
        ...(typeof d === "number" ? { tiktok: { per: 1, points: d } } : {}),
        ...(typeof w === "number" ? {
          youtube: { per: 1, points: w }, toonation: { per: 1, points: w }, deposit: { per: 1, points: w },
        } : {}),
      };
    }
    // 소스가 빠져 있으면 기본값으로 채운다 — 없는 소스는 1:1 이 되어 점수가 튄다.
    this.cfg.rates = { ...DEFAULT_POINTS.rates, ...this.cfg.rates };
    if (this.cfg.mode !== prevMode) this.resize();
    this.push();
  }

  private resize(): void {
    const n = teamCount(this.cfg.mode);
    // 모드를 바꿔도 이미 쌓인 점수는 살린다. 늘어난 팀만 0으로 채운다.
    while (this.points.length < n) { this.points.push(0); this.contributors.push(new Set()); }
    this.points.length = n;
    this.contributors.length = n;
  }

  /** 이벤트 한 건 반영. 포인트가 0이면 아무것도 안 한다. */
  handleEvent(event: TikkeEvent): void {
    if (!this.cfg.enabled) return;
    if ((event as { type?: string }).type !== "gift") return;
    const p = pointsOf(event, this.cfg);
    if (p <= 0) return;
    this.resize();
    const t = teamOf(event, this.cfg);
    this.points[t] = (this.points[t] ?? 0) + p;
    const who = String((event as unknown as { user?: { uniqueId?: string } }).user?.uniqueId ?? "");
    if (who) this.contributors[t]?.add(who);
    this.push();
  }

  reset(): void {
    this.points = this.points.map(() => 0);
    this.contributors = this.contributors.map(() => new Set());
    this.push();
  }

  getState(): PointsState {
    this.resize();
    const total = this.points.reduce((a, b) => a + b, 0);
    return {
      mode: this.cfg.mode,
      teams: this.points.map((p, i) => ({
        name: this.cfg.teamNames[i] ?? String.fromCharCode(65 + i),
        points: p,
        contributors: this.contributors[i]?.size ?? 0,
      })),
      total,
      // 목표를 안 정했으면 지금 1등에 맞춰 눈금을 잡는다. 0이면 게이지가 안 보인다.
      goal: this.cfg.goal > 0 ? this.cfg.goal : Math.max(100, ...this.points),
    };
  }

  private push(): void {
    const s = this.getState();
    for (const l of this.listeners) { try { l(s); } catch { /* 구독자 예외는 삼킨다 */ } }
  }
}

export const pointsService = new PointsService();
