// 일간 리그 랭킹 수집 — 히든 BrowserWindow로 TikTok Studio API 호출
import { getSupabaseClient } from "./supabase";
import { net } from "electron";
import { fetchRankViaBrowser } from "./rank-browser";

const TIKKE_SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const TIKKE_SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

interface RankEntry {
  broadcaster_unique_id: string;
  display_id: string;
  nickname: string;
  rank: number;
  score: number;
  snapshot_date: string;
  period_end: number;
}

async function getAccessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabaseClient().auth.getSession();
    return data.session?.access_token ?? null;
  } catch { return null; }
}

async function sbFetch(path: string, options: RequestInit): Promise<Response> {
  const token = await getAccessToken();
  const headers: Record<string, string> = {
    "apikey": TIKKE_SB_KEY,
    "Authorization": `Bearer ${token ?? TIKKE_SB_KEY}`,
    "Content-Type": "application/json",
    ...((options.headers as Record<string, string>) ?? {}),
  };
  return net.fetch(`${TIKKE_SB_URL}${path}`, { ...options, headers });
}

export async function collectRankSnapshot(
  sessionId: string,
  roomId: string,
  anchorId: string,
): Promise<void> {
  try {
    const entries = await fetchRankViaBrowser(sessionId, roomId, anchorId);
    if (entries.length === 0) {
      console.log("[rank-collector] no entries collected");
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    // on_conflict 필수 — merge-duplicates는 기본 PK(id, 대리키)만 봐서 UNIQUE 키 충돌 시 409
    await sbFetch("/rest/v1/broadcaster_rank_snapshots?on_conflict=broadcaster_unique_id,snapshot_date", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(entries),
    });
    console.log(`[rank-collector] saved ${entries.length} entries for ${today}`);
  } catch (err) {
    console.error("[rank-collector] error:", err);
  }
}

export async function getRankHistory(
  broadcasterUniqueId: string,
): Promise<RankEntry[]> {
  try {
    const uid = encodeURIComponent(broadcasterUniqueId);
    const res = await sbFetch(
      `/rest/v1/broadcaster_rank_snapshots?broadcaster_unique_id=eq.${uid}&order=snapshot_date.desc&limit=365`,
      { method: "GET" },
    );
    if (!res.ok) return [];
    return (await res.json()) as RankEntry[];
  } catch { return []; }
}
