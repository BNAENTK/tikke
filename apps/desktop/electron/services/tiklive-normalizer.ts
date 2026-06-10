import { randomUUID } from "crypto";
import type { TikkeEvent, TikkeUser } from "@tikke/shared";

function makeUser(data: Record<string, unknown>): TikkeUser | undefined {
  if (!data || typeof data !== "object") return undefined;
  // 일부 이벤트(superFan 등)는 유저 정보가 중첩 user 객체에 들어옴 → 평면 필드 없으면 nested fallback
  const nested = (data.user ?? {}) as Record<string, unknown>;
  return {
    userId: (data.userId ?? nested.userId) as string | undefined,
    uniqueId: (data.uniqueId ?? nested.uniqueId) as string | undefined,
    nickname: (data.nickname ?? nested.nickname) as string | undefined,
    profilePictureUrl: (data.profilePictureUrl ?? nested.profilePictureUrl) as string | undefined,
  };
}

export function normalizeEvent(type: string, data: unknown): TikkeEvent | null {
  const raw = (data ?? {}) as Record<string, unknown>;
  const base = {
    id: randomUUID(),
    timestamp: Date.now(),
    user: makeUser(raw),
    raw: data,
  };

  switch (type) {
    case "chat":
      return { ...base, type: "chat", message: String(raw.comment ?? "") };

    case "gift": {
      const pickFirst = (img: unknown): string | undefined => {
        if (!img || typeof img !== "object") return undefined;
        const r = img as { url?: string[] | string; url_list?: string[]; urlList?: string[] };
        if (Array.isArray(r.url_list) && r.url_list[0]) return r.url_list[0];
        if (Array.isArray(r.urlList) && r.urlList[0]) return r.urlList[0];
        if (Array.isArray(r.url) && r.url[0]) return r.url[0];
        if (typeof r.url === "string") return r.url;
        return undefined;
      };
      const banner = (raw.giftPanelBanner ?? raw.gift_panel_banner) as { bgImage?: unknown; bg_image?: unknown } | undefined;
      const animatedUrl = pickFirst(raw.previewImage) ?? pickFirst(raw.preview_image);
      const panelUrl = pickFirst(banner?.bgImage) ?? pickFirst(banner?.bg_image);
      const rawGold = (raw.goldEffect ?? raw.gold_effect ?? raw.primaryEffectId ?? raw.primary_effect_id) as string | undefined;
      const goldEffect = rawGold && rawGold !== "0" && rawGold !== "" ? rawGold : undefined;
      // 고가 선물 effect zip — 라이브 이벤트에만 포함됨
      const asset = raw.asset as { id?: string; resourceModel?: { urlList?: string[] }; resourceUri?: string; videoResourceList?: Array<{ videoTypeName?: string; videoUrl?: { urlList?: string[] } }> } | undefined;
      const giftEffectZipUrl = pickFirst(asset?.resourceModel) ?? (asset?.resourceUri as string | undefined);
      const giftEffectId = asset?.id as string | undefined;
      // 표준 코덱 직접 재생용 URL — videoTypeName 우선순위: 480p > 720p > h264 (암호화/bvc1 제외)
      let giftEffectVideoUrl: string | undefined;
      if (Array.isArray(asset?.videoResourceList)) {
        const want = ["480p", "720p", "1080p", "h264"];
        for (const t of want) {
          const v = asset!.videoResourceList!.find(x => x.videoTypeName === t);
          const u = pickFirst(v?.videoUrl);
          if (u) { giftEffectVideoUrl = u; break; }
        }
      }
      return {
        ...base,
        type: "gift",
        giftId: raw.giftId != null ? Number(raw.giftId) : undefined,
        giftName: raw.giftName as string | undefined,
        giftPictureUrl: (raw.giftPictureUrl ?? raw.giftPicture ?? raw.pictureUrl ?? pickFirst(raw.giftImage) ?? pickFirst(raw.icon)) as string | undefined,
        giftAnimatedUrl: animatedUrl,
        giftPanelUrl: panelUrl,
        giftGoldEffect: goldEffect,
        giftEffectZipUrl,
        giftEffectVideoUrl,
        giftEffectId,
        repeatCount: raw.repeatCount as number | undefined,
        diamondCount: raw.diamondCount as number | undefined,
        isStreakEnd: (raw.repeatEnd ?? raw.isStreakEnd) as boolean | undefined,
        groupId: raw.groupId as string | undefined,
      };
    }

    case "like":
      return {
        ...base,
        type: "like",
        likeCount: raw.likeCount as number | undefined,
        totalLikeCount: raw.totalLikeCount as number | undefined,
      };

    case "member":
      return { ...base, type: "member" };

    case "follow":
      return { ...base, type: "follow" };

    case "share":
      return { ...base, type: "share" };

    case "subscribe":
    // 슈퍼팬 구독이 별도 superFan 이벤트로 오는 케이스 — subscribe로 통일해 fan-alert/알림 경로 동일 처리
    case "superFan":
      return { ...base, type: "subscribe" };

    case "roomUser":
      return { ...base, type: "roomUser" };

    case "emote":
      return {
        ...base,
        type: "emote",
        emoteId: raw.emoteId as string | undefined,
        emoteImageUrl: raw.emoteImageUrl as string | undefined,
      };

    case "envelope":
      return {
        ...base,
        type: "envelope",
        coins: raw.coins as number | undefined,
        canOpen: raw.canOpen as boolean | undefined,
      };

    case "questionNew":
      return {
        ...base,
        type: "questionNew",
        questionText: raw.questionText as string | undefined,
      };

    case "liveIntro":
      return {
        ...base,
        type: "liveIntro",
        description: raw.description as string | undefined,
      };

    case "linkMicBattle":
      return {
        ...base,
        type: "linkMicBattle",
        battleUsers: raw.battleUsers as { userId?: string; uniqueId?: string; nickname?: string }[] | undefined,
      };

    case "linkMicArmies":
      return {
        ...base,
        type: "linkMicArmies",
        battleStatus: raw.battleStatus as number | undefined,
        battleArmies: raw.battleArmies as { hostUserId?: string; points?: number }[] | undefined,
      };

    case "streamEnd":
      return { ...base, type: "streamEnd" };

    default:
      return null;
  }
}
