// 외부 league_cutoffs → Tikke Supabase 일회성 마이그레이션 (과거 1회 실행분)
// 전략: 오늘+어제는 intraday 전부, 그 외 일자는 daily-final 1개씩
import { createClient } from "@supabase/supabase-js";

const SRC_URL = atob("aHR0cHM6Ly94c2FidGdza2V5a3Bpb2prZGRxbC5zdXBhYmFzZS5jbw==");
const SRC_KEY = atob("ZXlKaGJHY2lPaUpJVXpJMU5pSXNJblI1Y0NJNklrcFhWQ0o5LmV5SnBjM01pT2lKemRYQmhZbUZ6WlNJc0luSmxaaUk2SW5oellXSjBaM05yWlhscmNHbHZhbXRrWkhGc0lpd2ljbTlzWlNJNkltRnViMjRpTENKcFlYUWlPakUzTlRneE9UTTVNellzSW1WNGNDSTZNakEzTXpjMk9Ua3pObjAuT0w2TXpSWTVjbjRzN3gtSENXT0RvcTQ2ZFd5WVp1eUxIR1JfRjhVZXhCRQ==");

const DST_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const DST_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

const dst = createClient(DST_URL, DST_KEY);

type Row = {
  class_type: number;
  percentile: number;
  cutoff_score: number;
  league_tier_id: string;
  league_date: string;
  history_yn: string | null;
  created_at: string;
};

async function fetchWithRetry(url: string, retries = 5): Promise<Response> {
  for (let i = 0; i < retries; i++) {
    const res = await fetch(url, { headers: { apikey: SRC_KEY, Authorization: `Bearer ${SRC_KEY}` } });
    if (res.ok) return res;
    if (i === retries - 1) return res;
    const wait = Math.min(2000 * Math.pow(2, i), 30000);
    console.log(`  ! ${res.status}, ${wait}ms 후 재시도 (${i + 1}/${retries})`);
    await new Promise(r => setTimeout(r, wait));
  }
  throw new Error("unreachable");
}

async function fetchDay(day: string, order: string): Promise<Row[]> {
  const all: Row[] = [];
  let offset = 0;
  const limit = 1000;
  while (true) {
    const res = await fetchWithRetry(
      `${SRC_URL}/rest/v1/league_cutoffs?league_date=eq.${day}&order=${order}&limit=${limit}&offset=${offset}`
    );
    if (!res.ok) throw new Error(`src fetch error ${res.status}`);
    const rows = await res.json() as Row[];
    all.push(...rows);
    if (rows.length < limit) break;
    offset += limit;
  }
  return all;
}

function dedupLatest(rows: Row[]): Row[] {
  // rows must be sorted created_at.desc; first occurrence per (ct, pct) = latest
  const seen = new Set<string>();
  const out: Row[] = [];
  for (const r of rows) {
    const k = `${r.class_type}|${r.percentile}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

async function insertBatch(rows: Row[]): Promise<void> {
  if (rows.length === 0) return;
  const BATCH = 1000;
  for (let i = 0; i < rows.length; i += BATCH) {
    const slice = rows.slice(i, i + BATCH);
    const payload = slice.map(r => ({
      class_type: r.class_type,
      percentile: r.percentile,
      cutoff_score: r.cutoff_score,
      league_tier_id: r.league_tier_id ?? "",
      league_date: r.league_date,
      history_yn: r.history_yn ?? null,
      created_at: r.created_at,
      source: "ext-migration",
    }));
    const { error } = await dst
      .from("league_cutoffs")
      .upsert(payload, { onConflict: "class_type,percentile,league_date,created_at", ignoreDuplicates: true });
    if (error) throw new Error(`dst upsert: ${error.message}`);
  }
}

function daysBack(n: number): string[] {
  // 리그 날짜 = KST(UTC+9) 기준 — 원본이 KST league_date로 저장. UTC로 하면 KST today를 안 가져옴.
  const KST = 9 * 3600 * 1000;
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    out.push(new Date(Date.now() + KST - i * 86400000).toISOString().slice(0, 10));
  }
  return out;
}

async function main() {
  console.log("=== 외부 → Tikke 마이그레이션 (today+yesterday intraday, older daily-final) ===");
  const resumeFrom = process.env.RESUME_FROM ?? "";
  const span = Number(process.env.DAYS ?? 90) || 90;
  const days = daysBack(span).filter(d => !resumeFrom || d >= resumeFrom);
  const allDays = daysBack(span);
  const today = allDays[allDays.length - 1];
  const yesterday = allDays[allDays.length - 2];

  let totalIn = 0;
  let totalOut = 0;
  for (const day of days) {
    const keepIntraday = (day === today || day === yesterday);
    const rows = await fetchDay(day, "created_at.desc");
    const toInsert = keepIntraday ? rows : dedupLatest(rows);
    await insertBatch(toInsert);
    totalIn += rows.length;
    totalOut += toInsert.length;
    console.log(`  ${day}: raw=${rows.length} insert=${toInsert.length}${keepIntraday ? " (intraday)" : " (daily-final)"}`);
  }
  console.log(`=== 완료. raw ${totalIn} → 삽입 ${totalOut} ===`);
}

main().catch(err => { console.error("오류:", err); process.exit(1); });
