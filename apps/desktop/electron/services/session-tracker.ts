// 라이브 방송 세션 데이터 수집 — Tikke Supabase 저장
import { net } from "electron";
import { getSupabaseClient } from "./supabase";

const TIKKE_SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const TIKKE_SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

interface SessionState {
  sessionId: string | null;
  broadcasterUniqueId: string;
  startedAt: Date;
  totalDiamonds: number;
  giftCount: number;
  likeCount: number;
  peakViewers: number;
  gifterSet: Set<string>;
}

let state: SessionState | null = null;

async function getAccessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabaseClient().auth.getSession();
    return data.session?.access_token ?? null;
  } catch { return null; }
}

/** 로그인한 사용자 id. RLS 정책이 auth.uid() = user_id 를 요구해서 본문에도 넣어야 한다. */
async function getUserId(): Promise<string | null> {
  try {
    const { data } = await getSupabaseClient().auth.getSession();
    return data.session?.user?.id ?? null;
  } catch { return null; }
}

async function sbFetch(path: string, options: RequestInit): Promise<Response> {
  const token = await getAccessToken();
  const headers: Record<string, string> = {
    "apikey": TIKKE_SB_KEY,
    "Authorization": `Bearer ${token ?? TIKKE_SB_KEY}`,
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> ?? {}),
  };
  return net.fetch(`${TIKKE_SB_URL}${path}`, { ...options, headers });
}

export async function startSession(broadcasterUniqueId: string): Promise<void> {
  if (state) await endSession(); // 이전 세션 정리

  // 로그인 전에는 세션을 만들 수 없다. RLS 가 user_id 로 막는다.
  const userId = await getUserId();
  if (!userId) {
    console.warn("[session-tracker] 로그인 상태가 아니라 세션을 시작하지 않습니다");
    return;
  }

  try {
    const res = await sbFetch("/rest/v1/live_sessions", {
      method: "POST",
      headers: { "Prefer": "return=representation" },
      // user_id 를 빼면 NULL 이 되어 RLS(auth.uid() = user_id)에 걸려 조용히 거부된다.
      // 이것 때문에 live_sessions·session_gifts 가 한 건도 안 쌓이고 있었다.
      body: JSON.stringify({
        user_id: userId,
        broadcaster_unique_id: broadcasterUniqueId,
        started_at: new Date().toISOString(),
      }),
    });
    if (!res.ok) {
      console.error("[session-tracker] 세션 시작 실패:", res.status, (await res.text()).slice(0, 200));
      return;
    }
    const rows = await res.json() as { id: string }[];
    const sessionId = rows[0]?.id ?? null;
    if (!sessionId) return;

    state = {
      sessionId,
      broadcasterUniqueId,
      startedAt: new Date(),
      totalDiamonds: 0,
      giftCount: 0,
      likeCount: 0,
      peakViewers: 0,
      gifterSet: new Set(),
    };
  } catch (e) {
    console.error("[session-tracker] startSession error:", e);
  }
}

export async function endSession(): Promise<void> {
  if (!state?.sessionId) { state = null; return; }

  const { sessionId, startedAt, totalDiamonds, giftCount, likeCount, peakViewers, gifterSet } = state;
  const endedAt = new Date();
  const durationSeconds = Math.floor((endedAt.getTime() - startedAt.getTime()) / 1000);

  try {
    await sbFetch(`/rest/v1/live_sessions?id=eq.${sessionId}`, {
      method: "PATCH",
      body: JSON.stringify({
        ended_at: endedAt.toISOString(),
        duration_seconds: durationSeconds,
        total_diamonds: totalDiamonds,
        gift_count: giftCount,
        like_count: likeCount,
        peak_viewers: peakViewers,
        unique_gifters: gifterSet.size,
      }),
    });
  } catch (e) {
    console.error("[session-tracker] endSession error:", e);
  }
  state = null;
}

export function recordGift(senderUniqueId: string, senderNickname: string, giftId: number, giftName: string, repeatCount: number, diamondCount: number): void {
  if (!state?.sessionId) return;

  const totalDiamonds = repeatCount * diamondCount;
  state.totalDiamonds += totalDiamonds;
  state.giftCount += repeatCount;
  state.gifterSet.add(senderUniqueId);

  void sbFetch("/rest/v1/session_gifts", {
    method: "POST",
    body: JSON.stringify({
      session_id: state.sessionId,
      sender_unique_id: senderUniqueId,
      sender_nickname: senderNickname,
      gift_id: giftId,
      gift_name: giftName,
      repeat_count: repeatCount,
      diamond_count: diamondCount,
      total_diamonds: totalDiamonds,
    }),
  }).then((res) => {
    // 응답을 안 보면 Supabase 가 4xx/5xx 를 줘도 조용히 사라진다. 최소한 남긴다.
    if (!res.ok) console.error(`[session-tracker] session_gifts 저장 실패: HTTP ${res.status}`);
  }).catch((e) => {
    console.error("[session-tracker] session_gifts 전송 실패:", String(e).slice(0, 160));
  });
}

export function recordLike(likeCount: number): void {
  if (!state) return;
  state.likeCount += likeCount;
}

export function recordViewers(count: number): void {
  if (!state) return;
  if (count > state.peakViewers) state.peakViewers = count;
}

export function isTracking(): boolean {
  return state !== null;
}
