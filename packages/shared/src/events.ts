export type TikkeEventType =
  | "chat"
  | "gift"
  | "like"
  | "member"
  | "follow"
  | "share"
  | "subscribe"
  | "emote"
  | "envelope"
  | "questionNew"
  | "liveIntro"
  | "linkMicBattle"
  | "linkMicArmies"
  | "roomUser"
  | "streamEnd"
  | "command"
  | "system";

export interface TikkeUser {
  userId?: string;
  uniqueId?: string;
  nickname?: string;
  profilePictureUrl?: string;
}

/** 이벤트가 온 플랫폼. 비어 있으면 TikTok 이다(외부 연동은 desktop electron/services/external). */
export type TikkePlatform = "tiktok" | "youtube" | "chzzk" | "toonation" | "funnation";

export interface TikkeEventBase {
  id: string;
  type: TikkeEventType;
  timestamp: number;
  user?: TikkeUser;
  raw?: unknown;
  platform?: TikkePlatform;
}

export interface ChatEvent extends TikkeEventBase {
  type: "chat";
  message: string;
}

export interface GiftEvent extends TikkeEventBase {
  type: "gift";
  giftId?: number;
  giftName?: string;
  giftPictureUrl?: string;
  giftAnimatedUrl?: string;
  giftPanelUrl?: string;
  giftGoldEffect?: string;
  giftEffectZipUrl?: string;
  giftEffectVideoUrl?: string;
  giftEffectId?: string;
  repeatCount?: number;
  diamondCount?: number;
  isStreakEnd?: boolean;
  groupId?: string;
  /** 외부 플랫폼 후원(슈퍼챗·투네이션·펀네이션) 원화 금액. diamondCount 는 이 값을 환산한 코인이다. */
  donationAmount?: number;
  /** 외부 플랫폼 후원 메시지 */
  donationMessage?: string;
}

export interface LikeEvent extends TikkeEventBase {
  type: "like";
  likeCount?: number;
  totalLikeCount?: number;
}

export interface MemberEvent extends TikkeEventBase {
  type: "member";
}

export interface FollowEvent extends TikkeEventBase {
  type: "follow";
}

export interface ShareEvent extends TikkeEventBase {
  type: "share";
}

export interface SubscribeEvent extends TikkeEventBase {
  type: "subscribe";
}

export interface EmoteEvent extends TikkeEventBase {
  type: "emote";
  emoteId?: string;
  emoteImageUrl?: string;
}

export interface EnvelopeEvent extends TikkeEventBase {
  type: "envelope";
  coins?: number;
  canOpen?: boolean;
}

export interface QuestionNewEvent extends TikkeEventBase {
  type: "questionNew";
  questionText?: string;
}

export interface LiveIntroEvent extends TikkeEventBase {
  type: "liveIntro";
  description?: string;
}

export interface LinkMicBattleEvent extends TikkeEventBase {
  type: "linkMicBattle";
  battleUsers?: { userId?: string; uniqueId?: string; nickname?: string }[];
}

export interface LinkMicArmiesEvent extends TikkeEventBase {
  type: "linkMicArmies";
  battleStatus?: number;
  battleArmies?: { hostUserId?: string; points?: number }[];
}

export interface SystemEvent extends TikkeEventBase {
  type: "system";
  message: string;
}

export type TikkeEvent =
  | ChatEvent
  | GiftEvent
  | LikeEvent
  | MemberEvent
  | FollowEvent
  | ShareEvent
  | SubscribeEvent
  | EmoteEvent
  | EnvelopeEvent
  | QuestionNewEvent
  | LiveIntroEvent
  | LinkMicBattleEvent
  | LinkMicArmiesEvent
  | SystemEvent
  | TikkeEventBase;
