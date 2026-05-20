// 라이브 스트림 연결 시 스트리머/시청자 리그 데이터 수집 → Tikke Supabase 저장
import { net } from "electron";

const TIKKE_SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
// Tikke Supabase anon key
const TIKKE_SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

// 데이터 출처 Supabase (tikdo.kr) — 클래스 정보 조회용
const SRC_SB_URL = atob("aHR0cHM6Ly94c2FidGdza2V5a3Bpb2prZGRxbC5zdXBhYmFzZS5jbw==");
const SRC_SB_KEY = atob("ZXlKaGJHY2lPaUpJVXpJMU5pSXNJblI1Y0NJNklrcFhWQ0o5LmV5SnBjM01pT2lKemRYQmhZbUZ6WlNJc0luSmxaaUk2SW5oellXSjBaM05yWlhscmNHbHZhbXRrWkhGc0lpd2ljbTlzWlNJNkltRnViMjRpTENKcFlYUWlPakUzTlRneE9UTTVNellzSW1WNGNDSTZNakEzTXpjMk9Ua3pObjAuT0w2TXpSWTVjbjRzN3gtSENXT0RvcTQ2ZFd5WVp1eUxIR1JfRjhVZXhCRQ==");

// 중복 처리 방지 — 세션 내 이미 수집한 유저
const collected = new Set<string>();
// upsert 대기열 (배치 처리)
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

async function fetchClassType(uniqueId: string): Promise<{ class_type?: number; league_tier_id?: string } | null> {
  try {
    const res = await net.fetch(
      `${SRC_SB_URL}/rest/v1/tiktok_users?unique_id=eq.${encodeURIComponent(uniqueId)}&order=league_date.desc&limit=1`,
      { headers: { "apikey": SRC_SB_KEY, "Authorization": `Bearer ${SRC_SB_KEY}` } }
    );
    if (!res.ok) return null;
    const rows = await res.json() as { class_type?: number; league_tier_id?: string }[];
    return rows[0] ?? null;
  } catch { return null; }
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
  }, 3_000); // 3초 대기 후 배치 전송
}

export async function collectUser(uniqueId: string, userId?: string, nickname?: string): Promise<void> {
  if (!uniqueId || collected.has(uniqueId)) return;
  collected.add(uniqueId);

  const info = await fetchClassType(uniqueId);
  const record: UserLeagueRecord = {
    unique_id: uniqueId,
    ...(userId ? { user_id: userId } : {}),
    ...(nickname ? { nickname } : {}),
    ...(info?.class_type != null ? { class_type: info.class_type } : {}),
    ...(info?.league_tier_id ? { league_tier_id: info.league_tier_id } : {}),
  };

  queue.push(record);
  scheduleFlush();
}

export function resetSession(): void {
  collected.clear();
}
