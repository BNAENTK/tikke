// 무료 체험판 TTS 사용량을 KV로 추적 — 유저별 일 한도 + 계정 전역 월 한도(과금 차단)
import type { Env } from "./auth";

// 유저 1명이 하루에 쓸 수 있는 체험 글자수
export const TRIAL_DAILY_PER_USER = 500;
// 계정 전체 월 한도. Typecast 무료 30,000자 보호용 안전 마진(초과 시 과금되므로 그 전에 차단).
export const MONTHLY_GLOBAL_CAP = 28000;

// KST(UTC+9) 기준 날짜/월 키. 자정·월초에 자연 리셋.
function kstParts(): { day: string; month: string } {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString();
  return { day: kst.slice(0, 10).replace(/-/g, ""), month: kst.slice(0, 7).replace(/-/g, "") };
}

function userKey(userId: string, day: string): string {
  return `tts_quota:${userId}:${day}`;
}
function globalKey(month: string): string {
  return `tts_global:${month}`;
}

export interface QuotaCheck {
  ok: boolean;
  reason?: "user_daily" | "global_monthly";
  userRemaining: number;
  globalRemaining: number;
}

// 유저 일 한도 + 전역 월 한도를 모두 확인. 차감은 하지 않음(성공 후 commitQuota).
export async function checkQuota(env: Env, userId: string, charCount: number): Promise<QuotaCheck> {
  const { day, month } = kstParts();
  const [userStr, globalStr] = await Promise.all([
    env.TIKKE_SETTINGS.get(userKey(userId, day)),
    env.TIKKE_SETTINGS.get(globalKey(month)),
  ]);
  const userUsed = parseInt(userStr ?? "0", 10) || 0;
  const globalUsed = parseInt(globalStr ?? "0", 10) || 0;

  const userRemaining = Math.max(0, TRIAL_DAILY_PER_USER - userUsed);
  const globalRemaining = Math.max(0, MONTHLY_GLOBAL_CAP - globalUsed);

  if (globalUsed + charCount > MONTHLY_GLOBAL_CAP) {
    return { ok: false, reason: "global_monthly", userRemaining, globalRemaining };
  }
  if (userUsed + charCount > TRIAL_DAILY_PER_USER) {
    return { ok: false, reason: "user_daily", userRemaining, globalRemaining };
  }
  return { ok: true, userRemaining, globalRemaining };
}

// 외부 호출 성공 후 유저 일 카운트 + 전역 월 카운트 둘 다 누적.
export async function commitQuota(env: Env, userId: string, charCount: number): Promise<void> {
  const { day, month } = kstParts();
  const uKey = userKey(userId, day);
  const gKey = globalKey(month);
  const [userStr, globalStr] = await Promise.all([
    env.TIKKE_SETTINGS.get(uKey),
    env.TIKKE_SETTINGS.get(gKey),
  ]);
  const userUsed = parseInt(userStr ?? "0", 10) || 0;
  const globalUsed = parseInt(globalStr ?? "0", 10) || 0;

  await Promise.all([
    env.TIKKE_SETTINGS.put(uKey, String(userUsed + charCount), { expirationTtl: 26 * 60 * 60 }),
    env.TIKKE_SETTINGS.put(gKey, String(globalUsed + charCount), { expirationTtl: 32 * 24 * 60 * 60 }),
  ]);
}
