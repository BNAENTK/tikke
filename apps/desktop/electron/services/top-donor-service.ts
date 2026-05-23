// 최고 후원자 (Type A/B) 집계 서비스 — 일별 누적 + 오버레이 브로드캐스트
import { eventBus } from "./event-bus";
import { overlayServer } from "./overlay-server";
import { cloudOverlayService } from "./cloud-overlay";
import { getDb } from "./db";
import type { TikkeEvent } from "@tikke/shared";

interface DonorEntry {
  userId: string;
  uniqueId: string;
  nickname: string;
  profilePictureUrl: string;
  totalCoins: number;
  maxSingleCoins: number;
  maxSingleGiftName: string;
  maxSingleGiftPictureUrl: string;
  topFreqGiftName: string;
  topFreqGiftPictureUrl: string;
  giftFreq: Record<string, { count: number; name: string; pictureUrl: string }>;
  lastGiftName: string;
  lastGiftPictureUrl: string;
  lastUpdatedAt: number;
}

interface TopDonorState {
  day: string;            // YYYY-MM-DD (local timezone)
  entries: Record<string, DonorEntry>;
}

interface TopDonorPayload {
  nickname: string;
  uniqueId: string;
  profilePictureUrl: string;
  totalCoins: number;
  maxGiftCoins: number;
  maxGiftName: string;
  maxGiftPictureUrl: string;
  topFreqGiftName: string;
  topFreqGiftPictureUrl: string;
  lastGiftName: string;
  lastGiftPictureUrl: string;
}

const STORE_KEY = "topDonorAggregator";

function todayKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function emptyState(): TopDonorState {
  return { day: todayKey(), entries: {} };
}

class TopDonorService {
  private state: TopDonorState = emptyState();
  private currentTopId: string | null = null;
  private persistTimer: NodeJS.Timeout | null = null;

  start(): void {
    this.loadFromDb();
    eventBus.subscribe("gift", (event) => this.handleGift(event));
    eventBus.subscribe("streamEnd", () => this.handleStreamEnd());
    // 분당 1회 day rollover 체크
    setInterval(() => this.checkDayRollover(), 60_000);
  }

  private loadFromDb(): void {
    try {
      const raw = getDb().getSettings(STORE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as TopDonorState;
      if (parsed.day !== todayKey()) {
        this.state = emptyState();
        this.persist();
        return;
      }
      this.state = parsed;
      this.recomputeTop(true);
    } catch (err) {
      console.error("[top-donor] load error:", err);
    }
  }

  private persist(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      try {
        getDb().setSettings(STORE_KEY, JSON.stringify(this.state));
      } catch (err) {
        console.error("[top-donor] persist error:", err);
      }
    }, 500);
  }

  private checkDayRollover(): void {
    if (this.state.day !== todayKey()) {
      console.log("[top-donor] day rollover — reset");
      this.reset();
    }
  }

  private handleGift(event: TikkeEvent): void {
    if (event.type !== "gift") return;
    const gift = event as TikkeEvent & {
      giftName?: string;
      diamondCount?: number;
      repeatCount?: number;
      isStreakEnd?: boolean;
      giftPictureUrl?: string;
    };

    // streak가 끝났을 때만 카운트 (중복 방지)
    if (gift.isStreakEnd === false) return;

    const user = event.user;
    if (!user) return;
    const id = user.userId || user.uniqueId || "unknown";
    if (!id || id === "unknown") return;

    const diamonds = gift.diamondCount ?? 0;
    const repeat = gift.repeatCount ?? 1;
    if (diamonds <= 0) return;

    this.checkDayRollover();

    const existing = this.state.entries[id];
    const isNewMax = diamonds > (existing?.maxSingleCoins ?? 0);
    const giftKey = String(gift.giftId ?? gift.giftName ?? "?");
    const prevFreq = existing?.giftFreq ?? {};
    const prevEntry = prevFreq[giftKey] ?? { count: 0, name: gift.giftName || "", pictureUrl: gift.giftPictureUrl || "" };
    const newFreq = {
      ...prevFreq,
      [giftKey]: { count: prevEntry.count + repeat, name: gift.giftName || prevEntry.name, pictureUrl: gift.giftPictureUrl || prevEntry.pictureUrl },
    };
    const topFreqEntry = Object.values(newFreq).reduce((a, b) => b.count > a.count ? b : a);

    const next: DonorEntry = existing
      ? {
          ...existing,
          nickname: user.nickname || existing.nickname,
          profilePictureUrl: user.profilePictureUrl || existing.profilePictureUrl,
          totalCoins: existing.totalCoins + diamonds,
          maxSingleCoins: isNewMax ? diamonds : existing.maxSingleCoins,
          maxSingleGiftName: isNewMax ? (gift.giftName || existing.maxSingleGiftName) : existing.maxSingleGiftName,
          maxSingleGiftPictureUrl: isNewMax ? (gift.giftPictureUrl || existing.maxSingleGiftPictureUrl) : existing.maxSingleGiftPictureUrl,
          topFreqGiftName: topFreqEntry.name,
          topFreqGiftPictureUrl: topFreqEntry.pictureUrl,
          giftFreq: newFreq,
          lastGiftName: gift.giftName || existing.lastGiftName,
          lastGiftPictureUrl: gift.giftPictureUrl || existing.lastGiftPictureUrl,
          lastUpdatedAt: Date.now(),
        }
      : {
          userId: user.userId || id,
          uniqueId: user.uniqueId || id,
          nickname: user.nickname || "익명",
          profilePictureUrl: user.profilePictureUrl || "",
          totalCoins: diamonds,
          maxSingleCoins: diamonds,
          maxSingleGiftName: gift.giftName || "",
          maxSingleGiftPictureUrl: gift.giftPictureUrl || "",
          topFreqGiftName: gift.giftName || "",
          topFreqGiftPictureUrl: gift.giftPictureUrl || "",
          giftFreq: newFreq,
          lastGiftName: gift.giftName || "",
          lastGiftPictureUrl: gift.giftPictureUrl || "",
          lastUpdatedAt: Date.now(),
        };

    this.state.entries[id] = next;
    this.persist();
    this.recomputeTop();
  }

  private handleStreamEnd(): void {
    // 방송 종료 시는 데이터 유지 (일별 리셋만). 사용자가 명시 리셋해야 비워짐.
  }

  private recomputeTop(silent = false): void {
    // 단일 선물 최대 다이아 0인 entries 제외 (옛 데이터/카운트 안 된 사용자)
    const entries = Object.values(this.state.entries).filter((e) => (e.maxSingleCoins ?? 0) > 0);
    if (entries.length === 0) {
      if (this.currentTopId !== null) {
        this.currentTopId = null;
        if (!silent) this.broadcastReset();
      }
      return;
    }

    let top = entries[0];
    for (const e of entries) {
      if ((e.maxSingleCoins ?? 0) > (top.maxSingleCoins ?? 0)) top = e;
    }

    const topId = top.userId;
    if (topId !== this.currentTopId || !silent) {
      this.currentTopId = topId;
      this.broadcastUpdate(top);
    }
  }

  private broadcastUpdate(top: DonorEntry): void {
    const payload: TopDonorPayload = {
      nickname: top.nickname,
      uniqueId: top.uniqueId,
      profilePictureUrl: top.profilePictureUrl,
      totalCoins: top.totalCoins,
      maxGiftCoins: top.maxSingleCoins ?? 0,  // 단일 선물 최대 다이아만 (누적 합계 fallback 제거)
      maxGiftName: top.maxSingleGiftName,
      maxGiftPictureUrl: top.maxSingleGiftPictureUrl,
      topFreqGiftName: top.topFreqGiftName,
      topFreqGiftPictureUrl: top.topFreqGiftPictureUrl,
      lastGiftName: top.lastGiftName,
      lastGiftPictureUrl: top.lastGiftPictureUrl,
    };
    for (const overlay of ["top-donor-a", "top-donor-b", "top-gift", "top-gift-card"] as const) {
      const msg = { type: overlay, action: "update" as const, data: payload };
      overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]);
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
    }
  }

  private broadcastReset(): void {
    for (const overlay of ["top-donor-a", "top-donor-b", "top-gift", "top-gift-card"] as const) {
      const msg = { type: overlay, action: "reset" as const };
      overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]);
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
    }
  }

  reset(): void {
    this.state = emptyState();
    this.currentTopId = null;
    this.persist();
    this.broadcastReset();
  }

  getCurrentTop(): TopDonorPayload | null {
    if (!this.currentTopId) return null;
    const e = this.state.entries[this.currentTopId];
    if (!e) return null;
    return {
      nickname: e.nickname,
      uniqueId: e.uniqueId,
      profilePictureUrl: e.profilePictureUrl,
      totalCoins: e.totalCoins,
      lastGiftName: e.lastGiftName,
      lastGiftPictureUrl: e.lastGiftPictureUrl,
    };
  }

  getLeaderboard(limit = 10): TopDonorPayload[] {
    return Object.values(this.state.entries)
      .sort((a, b) => b.totalCoins - a.totalCoins)
      .slice(0, limit)
      .map((e) => ({
        nickname: e.nickname,
        uniqueId: e.uniqueId,
        profilePictureUrl: e.profilePictureUrl,
        totalCoins: e.totalCoins,
        lastGiftName: e.lastGiftName,
        lastGiftPictureUrl: e.lastGiftPictureUrl,
      }));
  }
}

export const topDonorService = new TopDonorService();
