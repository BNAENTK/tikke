// DB 이상 증가 감시 — 시간당 증가 속도를 재고, 평소보다 급하면 Discord 로 알린다.
//
// 왜 필요한가: 용량은 서서히 차지만 **버그는 하루 만에 채운다**. league_cutoffs 에 UNIQUE 제약이
// 빠져 있던 동안 285만 행/533MB 까지 불었고, 한도를 넘고 나서야 알았다.
// 여기서 보는 건 "언제 8GB 를 채우나"가 아니라 "지금 갑자기 이상한가"다.
//
// 하루 1회 측정으로 시작했다가 고쳤다 — 측정 직후 터지면 다음 자정까지 24시간을 못 잡는다.
// 그건 "그날 잡는다"는 목적 자체를 배신한다. 그래서 시간당으로 재고 속도(MB/h)로 판단한다.
//
// 조회 함수 정의는 apps/worker/sql/db_size_report.sql 에 있다(service_role 전용 RPC).
import type { Env } from "./auth";
import { adminKey } from "./auth";
import { sendDiscordAlert } from "./discord";

const HISTORY_KEY = "db:size-history";     // 최근 스냅샷 목록
const ALERTED_KEY = "db:growth-alerted";   // 알림 dedupe(전송 성공 시에만 기록)
const HISTORY_MAX = 48;                    // 약 이틀치
const MEASURE_GAP_MS = 55 * 60 * 1000;     // 이 간격 이상 지났을 때만 다시 잰다(≈1시간)
const ALERT_TTL_SEC = 6 * 3600;

// 급증 판정.
//  - 기준선이 있으면 그 4배를 넘을 때
//  - 기준선이 없거나 0 이하여도 시간당 100MB 는 무조건 이상이다
//    (기준선이 0 이면 아무리 늘어도 안 알리던 구멍을 막는다)
const SPIKE_RATIO = 4;
const SPIKE_MIN_MB_PER_H = 20;     // 이보다 느리면 배수가 커도 잡음이다
const SPIKE_ABS_MB_PER_H = 100;    // 기준선과 무관하게 이상으로 보는 속도

interface TableSize { name: string; bytes: number; rows: number }
interface Snapshot { at: number; totalMb: number; tables: Record<string, number> }

const mb = (bytes: number): number => Math.round(bytes / 1048576 * 10) / 10;
const isSnap = (s: unknown): s is Snapshot =>
  !!s && typeof s === "object"
  && Number.isFinite((s as Snapshot).at) && Number.isFinite((s as Snapshot).totalMb)
  && typeof (s as Snapshot).tables === "object" && (s as Snapshot).tables !== null;

async function fetchReport(env: Env): Promise<{ totalMb: number; tables: TableSize[] } | null> {
  // BOM 을 벗긴다. 이 저장소의 다른 Supabase 호출부는 전부 벗기고 있는데(rank-cron,
  // cutoff-retention, auth) 여기만 빠져 있었다. 배포 후 fetch 가 예외를 던지는 걸 실측했고,
  // 원인 후보 1순위가 이것이라 먼저 맞춘다. 아래 오류 로그에 url 을 남겨 다음엔 바로 보이게 했다.
  const url = (env.SUPABASE_URL || "https://ihdubmvdpggiecnmhpsu.supabase.co").replace(/^﻿/, "");
  const key = adminKey(env);
  try {
    const res = await fetch(`${url}/rest/v1/rpc/db_size_report`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) {
      // 403 이면 service_role 키가 없어 anon 으로 폴백한 것이다 — 그 상태로는 영영 못 잰다.
      console.error(`[db-watch] 조회 실패 ${res.status}: ${(await res.text()).slice(0, 120)}`);
      return null;
    }
    const j = await res.json() as { total_bytes?: number; tables?: TableSize[] };
    const total = Number(j?.total_bytes);
    if (!Number.isFinite(total) || total <= 0) return null;
    return {
      totalMb: mb(total),
      tables: (j.tables ?? []).map((t) => ({ name: String(t.name), bytes: Number(t.bytes) || 0, rows: Number(t.rows) || 0 })),
    };
  } catch (e) {
    console.error(`[db-watch] 조회 오류 (url=${url.slice(0, 40)}): ${String(e).slice(0, 140)}`);
    return null;
  }
}

/** 스냅샷 두 개 사이의 시간당 증가(MB/h). 기록이 며칠 비어도 왜곡되지 않게 경과 시간으로 나눈다. */
function rateOf(a: Snapshot, b: Snapshot): number {
  const hours = (b.at - a.at) / 3600000;
  if (hours <= 0) return 0;
  return (b.totalMb - a.totalMb) / hours;
}

const median = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * 5분 cron 에 얹지만 실제 측정은 약 1시간에 한 번이다(마지막 측정 시각으로 가드).
 * KV 는 즉시 일관되지 않아 드물게 두 번 잴 수 있는데, 그건 스냅샷이 하나 더 생기는 것뿐이라 해롭지 않다.
 */
export async function runDbWatch(env: Env): Promise<void> {
  let history: Snapshot[] = [];
  try {
    const raw = JSON.parse((await env.TIKKE_SETTINGS.get(HISTORY_KEY)) ?? "[]") as unknown;
    // 구조를 검증한다. 손상된 값 하나로 감시가 영구히 멈추면 안 된다.
    history = Array.isArray(raw) ? raw.filter(isSnap) : [];
  } catch { history = []; }

  const last = history[history.length - 1];
  if (last && Date.now() - last.at < MEASURE_GAP_MS) return;

  const report = await fetchReport(env);
  if (!report) return;

  const snap: Snapshot = { at: Date.now(), totalMb: report.totalMb, tables: {} };
  for (const t of report.tables) snap.tables[t.name] = mb(t.bytes);

  const next = [...history, snap].slice(-HISTORY_MAX);
  await env.TIKKE_SETTINGS.put(HISTORY_KEY, JSON.stringify(next));
  console.log(`[db-watch] 총 ${snap.totalMb}MB (표 ${report.tables.length}개)`);

  if (!last) return;   // 기준선이 없으면 이번엔 기록만

  const rate = rateOf(last, snap);
  // 평소 속도 = 지난 스냅샷들 사이 속도의 중앙값. 평균이 아니라 중앙값이라 한 번의 급증에 안 휘둘린다.
  const prevRates: number[] = [];
  for (let i = 1; i < history.length; i++) prevRates.push(rateOf(history[i - 1], history[i]));
  const normal = median(prevRates);

  const spiked = rate >= SPIKE_MIN_MB_PER_H
    && (rate >= SPIKE_ABS_MB_PER_H || (normal > 0 && rate > normal * SPIKE_RATIO));
  if (!spiked || !env.DISCORD_WEBHOOK) return;

  if (await env.TIKKE_SETTINGS.get(ALERTED_KEY)) return;   // 6시간 안에 이미 알렸다

  // 총량만 알리면 결국 사람이 다시 조회해야 한다. 표별 증가도 같이 적는다.
  // 표가 줄어든 쪽과 상쇄되지 않도록 **증가한 표만** 본다.
  const hours = Math.max((snap.at - last.at) / 3600000, 0.01);
  const culprits = Object.entries(snap.tables)
    .map(([name, cur]) => ({ name, perH: Math.round((cur - (last.tables[name] ?? 0)) / hours * 10) / 10 }))
    .filter((c) => c.perH > 0)
    .sort((a, b) => b.perH - a.perH)
    .slice(0, 3)
    .map((c) => `${c.name} +${c.perH}MB/h`)
    .join(", ");

  const sent = await sendDiscordAlert(env.DISCORD_WEBHOOK, {
    type: "DB_GROWTH",
    totalMb: snap.totalMb,
    grewMb: Math.round(rate * 10) / 10,
    normalMb: Math.round(normal * 10) / 10,
    culprits: culprits || "(표별 증가 없음 — 인덱스/토스트 가능)",
  }, env.TIKKE_SETTINGS);
  // 보낸 뒤에만 dedupe 키를 남긴다. 먼저 쓰면 전송 실패가 6시간 침묵으로 굳는다.
  if (sent) await env.TIKKE_SETTINGS.put(ALERTED_KEY, "1", { expirationTtl: ALERT_TTL_SEC });
}
