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
  aliases?: Record<string, string>; // 어떤 ID(userId/uniqueId)든 canonical entry id로 매핑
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
  return { day: todayKey(), entries: {}, aliases: {} };
}

/**
 * userId/uniqueId/oldId 중 가장 안정적인 식별자 결정.
 * TikDo 패턴: userId(internal, 불변) > uniqueId(username, 변경 가능) > oldId 폴백.
 */
function pickCanonicalId(userId?: string, uniqueId?: string, oldId?: string): string {
  // userId가 숫자 문자열이면 internal id — 가장 안정적
  if (userId && /^\d+$/.test(userId)) return `u:${userId}`;
  // uniqueId 있으면 lowercase (case-insensitive 매칭)
  if (uniqueId) return `n:${uniqueId.toLowerCase()}`;
  if (userId) return `u:${userId}`;
  return oldId ? oldId.toLowerCase() : "unknown";
}

class TopDonorService {
  private state: TopDonorState = emptyState();
  private currentTopId: string | null = null;
  private persistTimer: NodeJS.Timeout | null = null;
  private lastBroadcastPayload: string = ""; // payload hash — 동일 broadcast 중복 방지
  // streak dedup — groupId별 누적 repeatCount 추적 (TTL 60초)
  private streakSeen: Map<string, { repeat: number; ts: number }> = new Map();
  private readonly STREAK_TTL_MS = 60_000;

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
      // ID 정규화 + 중복 entry 마이그레이션 + alias 맵 빌드
      const merged: Record<string, DonorEntry> = {};
      const aliases: Record<string, string> = { ...(parsed.aliases ?? {}) };
      for (const [oldId, entry] of Object.entries(parsed.entries ?? {})) {
        const canon = pickCanonicalId(entry.userId, entry.uniqueId, oldId);
        // 둘 중 하나가 이미 다른 canonical에 매핑돼 있으면 그쪽으로 통합
        const existingCanon =
          (entry.userId && aliases[`u:${entry.userId}`]) ||
          (entry.uniqueId && aliases[`n:${entry.uniqueId.toLowerCase()}`]) ||
          canon;
        if (entry.userId) aliases[`u:${entry.userId}`] = existingCanon;
        if (entry.uniqueId) aliases[`n:${entry.uniqueId.toLowerCase()}`] = existingCanon;

        const a = merged[existingCanon];
        if (!a) {
          merged[existingCanon] = entry;
        } else {
          const aMaxBigger = (a.maxSingleCoins ?? 0) >= (entry.maxSingleCoins ?? 0);
          merged[existingCanon] = {
            ...(aMaxBigger ? a : entry),
            totalCoins: (a.totalCoins ?? 0) + (entry.totalCoins ?? 0),
            maxSingleCoins: Math.max(a.maxSingleCoins ?? 0, entry.maxSingleCoins ?? 0),
            giftFreq: { ...a.giftFreq, ...entry.giftFreq },
            lastUpdatedAt: Math.max(a.lastUpdatedAt ?? 0, entry.lastUpdatedAt ?? 0),
          };
        }
      }
      const beforeCount = Object.keys(parsed.entries ?? {}).length;
      const afterCount = Object.keys(merged).length;
      if (beforeCount !== afterCount) {
        console.log(`[top-donor] entry 마이그레이션: ${beforeCount}개 → ${afterCount}개 (중복 merge)`);
      }
      this.state = { day: parsed.day, entries: merged, aliases };
      this.persist();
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
      giftId?: number;
      diamondCount?: number;
      repeatCount?: number;
      isStreakEnd?: boolean;
      giftPictureUrl?: string;
      groupId?: string;
    };

    const user = event.user;
    if (!user) return;
    // canonical ID 결정 — userId(internal, 불변) 우선
    const canonId = pickCanonicalId(user.userId, user.uniqueId);
    if (canonId === "unknown") return;

    // alias 등록 — userId/uniqueId 둘 다 canonical에 매핑 (다음 이벤트에서 한쪽만 와도 같은 entry)
    if (!this.state.aliases) this.state.aliases = {};
    const aliases = this.state.aliases;
    // 둘 중 하나가 이미 등록되어 있으면 기존 canonical 사용 (entry 갈라짐 방지)
    const existingCanon =
      (user.userId && aliases[`u:${user.userId}`]) ||
      (user.uniqueId && aliases[`n:${user.uniqueId.toLowerCase()}`]) ||
      canonId;
    if (user.userId) aliases[`u:${user.userId}`] = existingCanon;
    if (user.uniqueId) aliases[`n:${user.uniqueId.toLowerCase()}`] = existingCanon;
    const id = existingCanon;

    const diamonds = gift.diamondCount ?? 0;
    const repeat = gift.repeatCount ?? 1;
    if (diamonds <= 0) return;

    // ── streak dedup via groupId ──────────────────────────────────────────
    // 핸드 하트 같은 일부 선물은 streakEnd=true 안 옴. groupId 기반 누적 차이로 카운트.
    // 같은 groupId 후속 이벤트: prev.repeat → new repeat 증가분만 가산 (중복 방지).
    const streakKey = `${id}:${gift.groupId ?? gift.giftId ?? "?"}`;
    const now = Date.now();
    // TTL 정리
    for (const [k, v] of this.streakSeen) {
      if (now - v.ts > this.STREAK_TTL_MS) this.streakSeen.delete(k);
    }
    const prevStreak = this.streakSeen.get(streakKey);
    let effectiveRepeat: number;
    if (prevStreak) {
      // 같은 streak 이미 본 적 있음. repeat 증가분만 처리
      effectiveRepeat = Math.max(0, repeat - prevStreak.repeat);
      if (effectiveRepeat <= 0) {
        // 증가 없음 = 중복/streak end 이벤트. 무시
        return;
      }
    } else {
      effectiveRepeat = repeat;
    }
    this.streakSeen.set(streakKey, { repeat, ts: now });

    this.checkDayRollover();

    const existing = this.state.entries[id];
    // 실제 추가될 다이아: 단일 다이아 × 증가분 (streak end 못 받는 케이스 대응)
    const addedDiamonds = diamonds * effectiveRepeat;
    const isNewMax = diamonds > (existing?.maxSingleCoins ?? 0);
    const giftKey = String(gift.giftId ?? gift.giftName ?? "?");
    const prevFreq = existing?.giftFreq ?? {};
    const prevEntry = prevFreq[giftKey] ?? { count: 0, name: gift.giftName || "", pictureUrl: gift.giftPictureUrl || "" };
    const newFreq = {
      ...prevFreq,
      [giftKey]: { count: prevEntry.count + effectiveRepeat, name: gift.giftName || prevEntry.name, pictureUrl: gift.giftPictureUrl || prevEntry.pictureUrl },
    };
    const topFreqEntry = Object.values(newFreq).reduce((a, b) => b.count > a.count ? b : a);

    const next: DonorEntry = existing
      ? {
          ...existing,
          nickname: user.nickname || existing.nickname,
          profilePictureUrl: user.profilePictureUrl || existing.profilePictureUrl,
          totalCoins: existing.totalCoins + addedDiamonds,
          maxSingleCoins: isNewMax ? diamonds : existing.maxSingleCoins,
          maxSingleGiftName: isNewMax ? (gift.giftName || existing.maxSingleGiftName) : existing.maxSingleGiftName,
          // isNewMax 시 새 picture 우선. 그 외에도 existing이 빈 채면 새 picture로 채움 (옛 데이터 보강)
          maxSingleGiftPictureUrl: isNewMax
            ? (gift.giftPictureUrl || existing.maxSingleGiftPictureUrl)
            : (existing.maxSingleGiftPictureUrl || gift.giftPictureUrl || ""),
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
          totalCoins: addedDiamonds,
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
      const eMax = e.maxSingleCoins ?? 0;
      const tMax = top.maxSingleCoins ?? 0;
      if (eMax > tMax) {
        top = e;
      } else if (eMax === tMax) {
        // tie-breaker — totalCoins 더 많은 쪽, 그것도 같으면 더 먼저 등록된 쪽 (lastUpdatedAt 오래된)
        // 결정적 정렬 → entry 순서/객체 업데이트와 무관하게 top 안정
        if ((e.totalCoins ?? 0) > (top.totalCoins ?? 0)) top = e;
        else if ((e.totalCoins ?? 0) === (top.totalCoins ?? 0) && (e.lastUpdatedAt ?? 0) < (top.lastUpdatedAt ?? 0)) top = e;
      }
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
      maxGiftCoins: top.maxSingleCoins ?? 0,
      maxGiftName: top.maxSingleGiftName,
      maxGiftPictureUrl: top.maxSingleGiftPictureUrl,
      topFreqGiftName: top.topFreqGiftName,
      topFreqGiftPictureUrl: top.topFreqGiftPictureUrl,
      lastGiftName: top.lastGiftName,
      lastGiftPictureUrl: top.lastGiftPictureUrl,
    };

    // 동일 payload 중복 broadcast 방지 — oscillation/깜빡임 차단
    const hash = JSON.stringify(payload);
    if (hash === this.lastBroadcastPayload) return;
    this.lastBroadcastPayload = hash;

    for (const overlay of ["top-donor-a", "top-donor-b", "top-gift", "top-gift-card"] as const) {
      const msg = { type: overlay, action: "update" as const, data: payload };
      overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]);
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
    }
  }

  private broadcastReset(): void {
    this.lastBroadcastPayload = ""; // reset 후 첫 update는 반드시 broadcast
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
