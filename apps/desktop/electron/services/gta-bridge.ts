import { getSetting } from "./settings";
import { eventBus } from "./event-bus";
import type { TikkeEvent, GiftEvent } from "@tikke/shared";

// ── HTTP POST helper ─────────────────────────────────────────────────────────

export interface GtaBridgeResult { ok: boolean; error?: string }

export async function gtaPost(
  url: string,
  payload: unknown,
  secret?: string,
): Promise<GtaBridgeResult> {
  try {
    const body = JSON.stringify(payload);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (secret) headers["X-Tikke-Secret"] = secret;

    const res = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ── 선물별 웹훅 룰 ────────────────────────────────────────────────────────────
// gtaGiftWebhooks 설정(JSON 배열) — 특정 선물 수신 시 연결된 웹훅으로 전송해 게임 내 효과 발동

export interface GiftWebhookRule {
  giftId: number;
  giftName: string;
  label: string;  // 효과 이름 — 페이로드 effect 필드로 전달
  url: string;
}

function parseGiftWebhooks(): GiftWebhookRule[] {
  try {
    const a = JSON.parse(String(getSetting("gtaGiftWebhooks") || "[]"));
    return Array.isArray(a) ? a : [];
  } catch { return []; }
}

// URL 플레이스홀더 치환 (틱피니티 Trigger Webhook 호환) — {nickname} {username} {giftId} {giftName} {repeatCount} {diamonds}
export function fillWebhookPlaceholders(url: string, vals: Record<string, string | number>): string {
  return url.replace(/\{(\w+)\}/g, (m, key: string) => {
    const v = vals[key];
    return v === undefined ? m : encodeURIComponent(String(v));
  });
}

// ── EventBus handler ─────────────────────────────────────────────────────────

function handleEvent(event: TikkeEvent): void {
  if (!getSetting("gtaEnabled")) return;

  const secret = getSetting("gtaSecret");
  const nick = event.user?.nickname ?? event.user?.uniqueId ?? "알 수 없음";

  // 선물별 웹훅 — 전역 Bridge URL과 무관하게 매칭된 룰의 웹훅으로 직접 전송
  if (event.type === "gift") {
    const g = event as GiftEvent;
    const rules = parseGiftWebhooks().filter((r) => r.url && r.giftId === g.giftId);
    if (rules.length > 0) {
      const diamonds = (g.diamondCount ?? 0) * (g.repeatCount ?? 1);
      for (const rule of rules) {
        const targetUrl = fillWebhookPlaceholders(rule.url, {
          nickname:    nick,
          username:    event.user?.uniqueId ?? "",
          giftId:      g.giftId ?? 0,
          giftName:    g.giftName ?? "",
          repeatCount: g.repeatCount ?? 1,
          diamonds,
        });
        void gtaPost(targetUrl, {
          type:        "gift",
          effect:      rule.label,
          nickname:    nick,
          userId:      event.user?.uniqueId ?? "",
          giftId:      g.giftId,
          giftName:    g.giftName ?? "",
          repeatCount: g.repeatCount ?? 1,
          diamonds,
        }, secret).then((r) => { if (!r.ok) console.error(`[gta] webhook(${rule.label}) error:`, r.error); });
      }
    }
  }

  const url = getSetting("gtaUrl");
  if (!url) return;

  if (event.type === "follow" && getSetting("gtaOnFollow")) {
    void gtaPost(url, {
      type:     "follow",
      nickname: nick,
      userId:   event.user?.uniqueId ?? "",
    }, secret).then((r) => { if (!r.ok) console.error("[gta] post error:", r.error); });
  }

  if (event.type === "subscribe" && getSetting("gtaOnSubscribe")) {
    void gtaPost(url, {
      type:     "subscribe",
      nickname: nick,
      userId:   event.user?.uniqueId ?? "",
    }, secret).then((r) => { if (!r.ok) console.error("[gta] post error:", r.error); });
  }

  if (event.type === "gift" && getSetting("gtaOnGift")) {
    const g = event as GiftEvent;
    const diamonds = (g.diamondCount ?? 0) * (g.repeatCount ?? 1);
    if (diamonds >= getSetting("gtaGiftMinDiamonds")) {
      void gtaPost(url, {
        type:        "gift",
        nickname:    nick,
        userId:      event.user?.uniqueId ?? "",
        giftId:      g.giftId,
        giftName:    g.giftName ?? "",
        repeatCount: g.repeatCount ?? 1,
        diamonds,
      }, secret).then((r) => { if (!r.ok) console.error("[gta] post error:", r.error); });
    }
  }
}

export function initGtaBridge(): void {
  eventBus.subscribe("*", handleEvent);
  console.log("[gta-bridge] Initialized");
}
