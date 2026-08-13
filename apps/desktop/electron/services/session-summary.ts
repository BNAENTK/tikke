// 방송 세션 요약 — 엔딩 크레딧이 쓸 집계. 후원·채팅·시청자 최고치를 방송 단위로 모은다.
//
// 탑기프트(top-donor-service)는 **일별 누적**이라 "오늘 방송" 과 다르다.
// 엔딩 크레딧은 지금 방송분만 보여줘야 해서 별도로 센다.
import { eventBus } from "./event-bus";
import type { TikkeEvent } from "@tikke/shared";

export interface SummaryRow { name: string; value: number; extra?: string }
export interface SessionSummary {
  startedAt: number;
  durationMs: number;
  topDonors: SummaryRow[];    // 후원 금액 합계 순
  topChatters: SummaryRow[];  // 채팅 수 순
  newSubs: SummaryRow[];      // 이번 방송 멤버십·구독
  totalDonation: number;
  totalChats: number;
  peakViewers: number;
  uniqueViewers: number;
}

interface Person { name: string; donation: number; chats: number }

class SessionSummaryService {
  private startedAt = Date.now();
  private people = new Map<string, Person>();
  private subs: string[] = [];
  private totalDonation = 0;
  private totalChats = 0;
  private peakViewers = 0;
  /** 봇·운영 계정 등 요약에서 빼고 싶은 이름(소문자 비교). */
  private excluded = new Set<string>();

  start(): void {
    eventBus.subscribe("chat", (e) => this.onChat(e));
    eventBus.subscribe("gift", (e) => this.onGift(e));
    eventBus.subscribe("subscribe", (e) => this.onSub(e));
    eventBus.subscribe("roomUser", (e) => this.onViewers(e));
    // 방송이 끝나도 지우지 않는다 — 크레딧은 방송이 끝난 **뒤에** 띄우는 물건이다.
    // 다음 방송 시작(수동 reset 또는 연결)에서 비운다.
  }

  private key(e: TikkeEvent): string | null {
    const u = e.user;
    const id = u?.userId || u?.uniqueId;
    return id ? String(id) : null;
  }
  private touch(e: TikkeEvent): Person | null {
    const k = this.key(e);
    if (!k) return null;
    const name = e.user?.nickname || e.user?.uniqueId || "익명";
    if (this.excluded.has(name.toLowerCase())) return null;
    let p = this.people.get(k);
    if (!p) { p = { name, donation: 0, chats: 0 }; this.people.set(k, p); }
    else p.name = name;   // 닉네임이 바뀌면 최신으로
    return p;
  }

  private onChat(e: TikkeEvent): void {
    const p = this.touch(e);
    if (!p) return;
    p.chats += 1;
    this.totalChats += 1;
  }
  private onGift(e: TikkeEvent): void {
    const g = e as TikkeEvent & { diamondCount?: number; repeatCount?: number };
    const amount = (g.diamondCount ?? 0) * (g.repeatCount ?? 1);
    if (amount <= 0) return;
    const p = this.touch(e);
    if (!p) return;
    p.donation += amount;
    this.totalDonation += amount;
  }
  private onSub(e: TikkeEvent): void {
    const name = e.user?.nickname || e.user?.uniqueId;
    if (!name || this.excluded.has(name.toLowerCase())) return;
    if (!this.subs.includes(name)) this.subs.push(name);
  }
  private onViewers(e: TikkeEvent): void {
    const v = (e as TikkeEvent & { viewerCount?: number }).viewerCount ?? 0;
    if (v > this.peakViewers) this.peakViewers = v;
  }

  setExcluded(names: string[]): void {
    this.excluded = new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean));
  }

  reset(): void {
    this.startedAt = Date.now();
    this.people.clear();
    this.subs = [];
    this.totalDonation = 0;
    this.totalChats = 0;
    this.peakViewers = 0;
  }

  get(limit = 10): SessionSummary {
    const all = [...this.people.values()];
    const top = (pick: (p: Person) => number): SummaryRow[] =>
      all.filter((p) => pick(p) > 0)
        .sort((a, b) => pick(b) - pick(a))
        .slice(0, limit)
        .map((p) => ({ name: p.name, value: pick(p) }));
    return {
      startedAt: this.startedAt,
      durationMs: Date.now() - this.startedAt,
      topDonors: top((p) => p.donation),
      topChatters: top((p) => p.chats),
      newSubs: this.subs.slice(0, limit).map((n) => ({ name: n, value: 1 })),
      totalDonation: this.totalDonation,
      totalChats: this.totalChats,
      peakViewers: this.peakViewers,
      uniqueViewers: this.people.size,
    };
  }
}

export const sessionSummary = new SessionSummaryService();
