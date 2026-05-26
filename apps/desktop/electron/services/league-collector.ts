// 라이브 스트림 연결 시 시청자 unique_id/nickname 수집 → Tikke Supabase user_league_data 저장
import { net } from "electron";

const TIKKE_SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const TIKKE_SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

const collected = new Set<string>();
const queue: UserLeagueRecord[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

interface UserLeagueRecord {
  unique_id: string;
  user_id?: string;
  nickname?: string;
  class_type?: number;
  league_tier_id?: string;
  score?: number;
}

async function upsertBatch(records: UserLeagueRecord[]): Promise<void> {
  if (records.length === 0) return;
  try {
    await net.fetch(
      `${TIKKE_SB_URL}/rest/v1/user_league_data`,
      {
        method: "POST",
        headers: {
          "apikey": TIKKE_SB_KEY,
          "Authorization": `Bearer ${TIKKE_SB_KEY}`,
          "Content-Type": "application/json",
          "Prefer": "resolution=merge-duplicates",
        },
        body: JSON.stringify(records.map((r) => ({ ...r, updated_at: new Date().toISOString() }))),
      }
    );
  } catch (e) {
    console.error("[league-collector] upsert error:", e);
  }
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(async () => {
    flushTimer = null;
    const batch = queue.splice(0, queue.length);
    if (batch.length > 0) await upsertBatch(batch);
  }, 3_000);
}

export async function collectUser(uniqueId: string, userId?: string, nickname?: string): Promise<void> {
  if (!uniqueId || collected.has(uniqueId)) return;
  collected.add(uniqueId);

  const record: UserLeagueRecord = {
    unique_id: uniqueId,
    ...(userId ? { user_id: userId } : {}),
    ...(nickname ? { nickname } : {}),
  };

  queue.push(record);
  scheduleFlush();
}

export function resetSession(): void {
  collected.clear();
}
