// 완전 동일 중복 선물(이름+다이아+이미지 동일, giftId만 다름) 정리 — 선물 선택 UI 표시 + 매칭 정규화용
import { TIKTOK_GIFTS, type TikTokGift } from "./tiktokGifts";

const _key = (g: TikTokGift): string => g.name + "|" + g.diamondCount + "|" + g.image;

// 그룹(이름+다이아+이미지 동일)별 대표 = 최소 giftId.
// electron 이벤트 정규화(tiklive canonicalGiftId)와 "최소 id" 규칙을 맞춰 매칭이 일치하게 한다.
const _minId = new Map<string, number>();
for (const g of TIKTOK_GIFTS) {
  const k = _key(g);
  const cur = _minId.get(k);
  if (cur === undefined || g.id < cur) _minId.set(k, g.id);
}

// dup giftId → 대표(최소) giftId.
export const CANONICAL_GIFT_ID: Record<number, number> = {};
for (const g of TIKTOK_GIFTS) CANONICAL_GIFT_ID[g.id] = _minId.get(_key(g)) ?? g.id;

// 대표만 남긴 표시용 목록 (선물 선택 UI 전용). id→이름 조회는 원본 TIKTOK_GIFTS 를 계속 쓴다.
export const TIKTOK_GIFTS_UNIQUE: TikTokGift[] = TIKTOK_GIFTS.filter((g) => CANONICAL_GIFT_ID[g.id] === g.id);
