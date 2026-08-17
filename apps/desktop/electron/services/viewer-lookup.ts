// 시청자 크로스 호스트 후원 조회 — admin 화이트리스트 계정만 열리는 Supabase RPC 래퍼
import { net } from "electron";
import { getSupabaseClient } from "./supabase";

const TIKKE_SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const TIKKE_SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

export interface ViewerSearchRow {
  unique_id: string;
  user_id: string | null;
  nickname: string | null;
  profile_pic_url: string | null;
  host_count: number;
  total_coin: number;
  last_seen: string | null;
}

export interface ViewerSummary {
  unique_id: string;
  user_id: string | null;
  nickname: string | null;
  profile_pic_url: string | null;
  host_count: number;
  total_coin: number;
  total_gift_count: number;
  total_visit_count: number;
  first_seen: string | null;
  last_seen: string | null;
  last_gift_at: string | null;
  follower_count: number | null;
  region: string | null;
}

export interface ViewerHostRow {
  broadcaster_id: string;
  host_nickname: string;
  total_coin: number;
  gift_count: number;
  visit_count: number;
  first_seen: string | null;
  last_seen: string | null;
  last_gift_at: string | null;
}

export interface ViewerDailyRow { gift_date: string; coin_sum: number; gift_count: number }
export interface ViewerGiftRow { gift_id: number; gift_name: string | null; cnt: number; coin_sum: number }
export interface ViewerNicknameRow { nickname: string; first_seen: string; last_seen: string }

export interface ViewerProfile {
  summary: ViewerSummary | null;
  hosts: ViewerHostRow[];
  daily: ViewerDailyRow[];
  gifts: ViewerGiftRow[];
  nicknames: ViewerNicknameRow[];
}

// 로그인 토큰이 있어야 RPC가 열린다. anon 키로 부르면 게이트에서 빈 결과가 나온다.
async function getAccessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabaseClient().auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T[]> {
  const token = await getAccessToken();
  if (!token) return [];
  const res = await net.fetch(`${TIKKE_SB_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: TIKKE_SB_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${fn} 실패: HTTP ${res.status}`);
  const rows = (await res.json()) as T[];
  return Array.isArray(rows) ? rows : [];
}

// 조회 UI를 띄울지 판단한다. 화이트리스트에 없으면 false.
export async function isLookupAdmin(): Promise<boolean> {
  try {
    const token = await getAccessToken();
    if (!token) return false;
    const res = await net.fetch(`${TIKKE_SB_URL}/rest/v1/rpc/fn_viewer_lookup_is_admin`, {
      method: "POST",
      headers: {
        apikey: TIKKE_SB_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    if (!res.ok) return false;
    return (await res.json()) === true;
  } catch {
    return false;
  }
}

export async function searchViewers(query: string, limit = 20): Promise<ViewerSearchRow[]> {
  if (!query.trim()) return [];
  return rpc<ViewerSearchRow>("fn_viewer_search", { p_query: query.trim(), p_limit: limit });
}

export async function getViewerProfile(uniqueId: string, opts: { broadcasterId?: string; days?: number } = {}): Promise<ViewerProfile> {
  const broadcaster = opts.broadcasterId ?? null;
  const days = opts.days ?? 30;
  const [summary, hosts, daily, gifts, nicknames] = await Promise.all([
    rpc<ViewerSummary>("fn_viewer_summary", { p_unique_id: uniqueId }),
    rpc<ViewerHostRow>("fn_viewer_top_hosts", { p_unique_id: uniqueId, p_limit: 50 }),
    rpc<ViewerDailyRow>("fn_viewer_gift_daily", { p_unique_id: uniqueId, p_broadcaster: broadcaster, p_days: days }),
    rpc<ViewerGiftRow>("fn_viewer_top_gifts", { p_unique_id: uniqueId, p_broadcaster: broadcaster, p_limit: 20 }),
    rpc<ViewerNicknameRow>("fn_viewer_nicknames", { p_unique_id: uniqueId }),
  ]);
  return {
    summary: summary[0] ?? null,
    hosts,
    daily,
    gifts,
    nicknames,
  };
}
