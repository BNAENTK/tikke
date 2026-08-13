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
  // giftFreq 조회용 키. giftFreq는 선물 ID로 집계하는데 예전엔 이름으로 찾아
  // 항상 못 맞혀 ×N 콤보가 늘 1로 표시됐다. 구버전 저장 데이터엔 없어 optional.
  maxSingleGiftKey?: string;
  topFreqGiftName: string;
  topFreqGiftPictureUrl: string;
  // coins = 그 선물 1개의 다이아. 멀티 탑기프트를 **선물 기준**으로 줄 세우려면 필요하다.
  // 구버전 저장 데이터엔 없어 optional — 없는 항목은 최고가 선물일 때만 값을 알 수 있다.
  // tierColor = 유튜브 슈퍼챗 등급 색. 선물 이미지가 없는 플랫폼에서 그 자리를 대신한다.
  giftFreq: Record<string, { count: number; name: string; pictureUrl: string; coins?: number; tierColor?: string }>;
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
  maxGiftCoins: number;
  maxGiftName: string;
  maxGiftPictureUrl: string;
  topFreqGiftName: string;
  topFreqGiftPictureUrl: string;
  lastGiftName: string;
  lastGiftPictureUrl: string;
  // 멀티 탑기프트용 상위 N명. 오버레이가 멀티 모드일 때만 사용하고,
  // 단일 모드 오버레이는 무시하므로 하위호환이 깨지지 않는다.
  entries?: MultiGiftEntry[];
}

// 멀티 탑기프트 엔트리 — 값은 "그 사람이 보낸 단일 선물 최고가"(누적 합계 아님),
// count는 그 선물을 몇 번 보냈는지(×N 콤보).
interface MultiGiftEntry {
  nickname: string;
  uniqueId: string;
  profilePictureUrl: string;
  coins: number;
  giftName: string;
  giftPictureUrl: string;
  count: number;
  /** 유튜브 슈퍼챗 등급 색(#RRGGBB). 선물 이미지가 없을 때 오버레이가 이걸로 그린다. */
  tierColor?: string;
}

const STORE_KEY = "topDonorAggregator";

function todayKey(): string {
  // 한국 시간(KST, UTC+9) 기준 날짜 — 방송인 PC 로컬 시간과 무관하게 KST 자정 경계
  const kst = new Date(Date.now() + 9 * 3600 * 1000);
  return kst.toISOString().slice(0, 10);
}

function emptyState(): TopDonorState {
  return { day: todayKey(), entries: {}, aliases: {} };
}

/**
 * userId/uniqueId/oldId 중 가장 안정적인 식별자 결정.
 * 우선순위: userId(internal, 불변) > uniqueId(username, 변경 가능) > oldId 폴백.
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

  start(): void {
    this.loadFromDb();
    eventBus.subscribe("gift", (event) => this.handleGift(event));
    eventBus.subscribe("streamEnd", () => this.handleStreamEnd());
    // 자정 자동 reset 제거 — 방송 중 자정 지나도 초기화 안 됨. 수동 리셋 버튼만 사용.
  }

  private loadFromDb(): void {
    try {
      const raw = getDb().getSettings(STORE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as TopDonorState;
      // 날짜 바뀌어도 자동 초기화 안 함 — 방송 재시작(앱 재시작 포함) 시 최고 후원자 누적 유지.
      // 초기화는 사용자가 리셋 버튼을 눌러야만(reset()). day 필드는 마지막 집계일 정보로만 유지.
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
      ytTierColor?: string;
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

    // tiklive.ts에서 이미 streak dedup 처리됨. repeat 자체가 effective 값.
    const effectiveRepeat = repeat;

    // day rollover 자동 호출 제거 — 방송 중 자정에 reset 안 됨.

    const existing = this.state.entries[id];
    // 실제 추가될 다이아: 단일 다이아 × 증가분 (streak end 못 받는 케이스 대응)
    const addedDiamonds = diamonds * effectiveRepeat;
    const isNewMax = diamonds > (existing?.maxSingleCoins ?? 0);
    const giftKey = String(gift.giftId ?? gift.giftName ?? "?");
    const prevFreq = existing?.giftFreq ?? {};
    const prevEntry = prevFreq[giftKey] ?? { count: 0, name: gift.giftName || "", pictureUrl: gift.giftPictureUrl || "", tierColor: gift.ytTierColor };
    const newFreq = {
      ...prevFreq,
      [giftKey]: {
        count: prevEntry.count + effectiveRepeat,
        name: gift.giftName || prevEntry.name,
        pictureUrl: gift.giftPictureUrl || prevEntry.pictureUrl,
        coins: diamonds,
        tierColor: gift.ytTierColor || prevEntry.tierColor,
      },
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
          maxSingleGiftKey: isNewMax ? giftKey : existing.maxSingleGiftKey,
          // isNewMax 시 새 picture 우선. 비-최고 선물 picture로는 덮지 않음 (최고선물 사진만 유지)
          maxSingleGiftPictureUrl: isNewMax
            ? (gift.giftPictureUrl || existing.maxSingleGiftPictureUrl)
            : existing.maxSingleGiftPictureUrl,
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
          maxSingleGiftKey: giftKey,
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
    const pairs = Object.entries(this.state.entries).filter(([, e]) => (e.maxSingleCoins ?? 0) > 0);
    if (pairs.length === 0) {
      if (this.currentTopId !== null) {
        this.currentTopId = null;
        if (!silent) this.broadcastReset();
      }
      return;
    }

    let [topKey, top] = pairs[0];
    for (const [key, e] of pairs) {
      const eMax = e.maxSingleCoins ?? 0;
      const tMax = top.maxSingleCoins ?? 0;
      if (eMax > tMax) {
        topKey = key; top = e;
      } else if (eMax === tMax) {
        // tie-breaker — totalCoins 더 많은 쪽, 그것도 같으면 더 먼저 등록된 쪽 (lastUpdatedAt 오래된)
        // 결정적 정렬 → entry 순서/객체 업데이트와 무관하게 top 안정
        if ((e.totalCoins ?? 0) > (top.totalCoins ?? 0)) { topKey = key; top = e; }
        else if ((e.totalCoins ?? 0) === (top.totalCoins ?? 0) && (e.lastUpdatedAt ?? 0) < (top.lastUpdatedAt ?? 0)) { topKey = key; top = e; }
      }
    }

    // topKey = canonical entry key (e.g. "u:12345") — entries 조회에 일관성 유지
    if (topKey !== this.currentTopId || !silent) {
      this.currentTopId = topKey;
      this.broadcastUpdate(top);
    }
  }

  private broadcastUpdate(top: DonorEntry): void {
    const payload: TopDonorPayload = {
      nickname: top.nickname,
      uniqueId: top.uniqueId,
      profilePictureUrl: top.profilePictureUrl,
      maxGiftCoins: top.maxSingleCoins ?? 0,
      maxGiftName: top.maxSingleGiftName,
      maxGiftPictureUrl: top.maxSingleGiftPictureUrl,
      topFreqGiftName: top.topFreqGiftName,
      topFreqGiftPictureUrl: top.topFreqGiftPictureUrl,
      lastGiftName: top.lastGiftName,
      lastGiftPictureUrl: top.lastGiftPictureUrl,
      // 멀티 모드 오버레이(top-donor-a / top-gift-ani)가 쓰는 상위 5명.
      // 단일 모드 오버레이는 이 필드를 읽지 않으므로 항상 실어 보내도 안전하다.
      entries: this.getMultiGiftTop(5),
    };

    // 동일 payload 중복 broadcast 방지 — oscillation/깜빡임 차단
    // entries가 payload에 포함되므로 순위 변동도 갱신으로 잡힌다.
    const hash = JSON.stringify(payload);
    if (hash === this.lastBroadcastPayload) return;
    this.lastBroadcastPayload = hash;

    for (const overlay of ["top-donor-a","top-donor-b","top-gift","top-donor-c","top-donor-d","top-donor-e","top-donor-f","top-donor-g","top-donor-h","top-donor-i","top-donor-j"] as const) {
      const msg = { type: overlay, action: "update" as const, data: payload };
      overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]);
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
    }
  }

  private broadcastReset(): void {
    this.lastBroadcastPayload = ""; // reset 후 첫 update는 반드시 broadcast
    for (const overlay of ["top-donor-a","top-donor-b","top-gift","top-donor-c","top-donor-d","top-donor-e","top-donor-f","top-donor-g","top-donor-h","top-donor-i","top-donor-j"] as const) {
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

  // KST 자정 경계 조회 — 저장된 집계일이 오늘(KST)과 다르고 데이터가 있으면 초기화 여부를 물을 시점
  getRolloverInfo(): { savedDay: string; today: string; rolledOver: boolean; hasData: boolean } {
    const today = todayKey();
    const hasData = Object.keys(this.state.entries).length > 0;
    return { savedDay: this.state.day, today, rolledOver: this.state.day !== today, hasData };
  }

  // "아니오"(유지) 선택 — 데이터 보존 + 집계일을 오늘로 갱신해 같은 날 재프롬프트 방지
  keepAndAcknowledge(): void {
    this.state.day = todayKey();
    this.persist();
  }

  /**
   * 멀티 탑기프트 랭킹 — 단일 선물 최고가 내림차순 상위 N명.
   * 정렬 규칙은 recomputeTop의 1등 선정과 동일하게 유지한다(최고가 → totalCoins → 먼저 등록된 쪽).
   * 그래야 멀티 모드 1등과 단일 모드 표시 대상이 항상 같은 사람이 된다.
   */
  /**
   * 멀티 탑기프트 목록 — **선물 기준**으로 줄 세운다.
   *
   * 예전엔 사람 기준이었다(사람당 한 줄, 그 사람의 최고 선물). 그래서 한 사람이 1·2위 선물을
   * 다 보내면 2위 선물이 목록에서 사라졌다 — 실측 2026-08-11: 고래 다이빙(2,150)과
   * 구미호(1,800)를 같은 사람이 보내 화면엔 2·3등에 1다이아 선물이 올라왔다.
   * 지금은 같은 사람이 여러 줄을 차지할 수 있다. 같은 선물을 여러 번 보낸 건 한 줄로 묶어 ×N.
   */
  getMultiGiftTop(limit = 5): MultiGiftEntry[] {
    const n = Math.max(1, Math.min(5, Math.floor(limit) || 1));
    const rows: Array<MultiGiftEntry & { _at: number }> = [];
    for (const e of Object.values(this.state.entries)) {
      for (const [key, f] of Object.entries(e.giftFreq ?? {})) {
        // 구버전 데이터엔 선물별 다이아가 없다. 최고가 선물이면 그 값을 알고,
        // 나머지는 값을 모르므로 넣지 않는다(틀린 숫자를 띄우느니 빠지는 편이 낫다).
        // 새 선물이 한 번 오면 그 선물부터 정확해지고, 집계는 하루마다 리셋된다.
        const coins = f.coins ?? (key === e.maxSingleGiftKey ? (e.maxSingleCoins ?? 0) : 0);
        if (coins <= 0) continue;
        rows.push({
          nickname: e.nickname,
          uniqueId: e.uniqueId,
          profilePictureUrl: e.profilePictureUrl,
          coins,
          giftName: f.name || "",
          giftPictureUrl: f.pictureUrl || "",
          tierColor: f.tierColor,
          count: f.count || 1,
          _at: e.lastUpdatedAt ?? 0,
        });
      }
    }
    return rows
      .sort((a, b) => b.coins - a.coins || b.count - a.count || a._at - b._at)
      .slice(0, n)
      .map(({ _at, ...r }) => { void _at; return r; });
  }

  getCurrentTop(): TopDonorPayload | null {
    if (!this.currentTopId) return null;
    const e = this.state.entries[this.currentTopId];
    if (!e) return null;
    return {
      nickname: e.nickname,
      uniqueId: e.uniqueId,
      profilePictureUrl: e.profilePictureUrl,
      maxGiftCoins: e.maxSingleCoins ?? 0,
      maxGiftName: e.maxSingleGiftName,
      maxGiftPictureUrl: e.maxSingleGiftPictureUrl,
      topFreqGiftName: e.topFreqGiftName,
      topFreqGiftPictureUrl: e.topFreqGiftPictureUrl,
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
        maxGiftCoins: e.maxSingleCoins ?? 0,
        maxGiftName: e.maxSingleGiftName,
        maxGiftPictureUrl: e.maxSingleGiftPictureUrl,
        topFreqGiftName: e.topFreqGiftName,
        topFreqGiftPictureUrl: e.topFreqGiftPictureUrl,
        lastGiftName: e.lastGiftName,
        lastGiftPictureUrl: e.lastGiftPictureUrl,
      }));
  }
}

export const topDonorService = new TopDonorService();
