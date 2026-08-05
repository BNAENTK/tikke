// 외부 기준 조각컷 수집 — 우리 값의 정답지로 삼는다(source='ext').
//
// 왜 필요한가: 우리 자체 수집은 TikTok 이 앵커에게 주는 안내 문구를 역산하는 방식이라
// **앵커가 어디 서 있느냐**에 값이 좌우된다. 같은 칸이 6배까지 벌어진 실측이 있다
// (2026-08-05 B1 1%: 앵커가 1위면 1,017,742, 3위면 156,446).
// 정답지가 있으면 그 흔들림을 통째로 우회할 수 있다.
//
// 자체 수집(source='tikke')은 그대로 둔다 — 이 경로가 막히거나 예산이 떨어져도
// 값이 사라지면 안 되기 때문. ext 는 있을 때만 우선하는 덧칠이다.
import puppeteer from "@cloudflare/puppeteer";
import type { Env } from "./auth";
import { stripBom } from "./auth";

const SRC = "https://tikdo.kr";
const LIST_PATH = "/api/league/cutoffs/all";   // 18리그 57칸을 한 번에 준다 (실측 2026-08-05)
const PAGE_PATH = "/cutoffs";                  // 이 페이지가 로드되면서 위 API를 스스로 부른다
const STATE_KEY = "ext-cutoffs:state";

const RUN_INTERVAL_MS = 30 * 60 * 1000;
// 포함량 10시간/월 중 3시간까지만 쓴다. 한 번에 ~10초(페이지 1회 + fetch 1회)라
// 30분 주기면 하루 8분, 한 달 4시간이다. live-discovery 는 현재 꺼져 있어 여유가 있지만
// 나중에 다시 켤 때를 위해 상한을 나눠 잡는다.
const MONTHLY_BUDGET_SEC = 5 * 3600;
const PAGE_TIMEOUT_MS = 25_000;

// 2026-08-05 실측으로 끔. 브라우저는 정상 기동하고 페이지도 뜨는데(브라우저바인딩 true,
// 사용 7초) API 호출만 **첫 시도부터 429** 가 온다 — Cloudflare 데이터센터 IP 가 상대 WAF 에
// 걸리는 것으로 보인다. 로컬 브라우저에서는 2.5초 간격이면 통과한다.
// 페이지를 긁는 우회도 불가: 조각컷 표는 로그인 회원에게만 값을 보여주고 비회원에겐 전부 "-" 다.
// 켜두면 30분마다 브라우저 시간만 태우므로 기본 비활성. 경로를 바꿀 때 이 줄만 지우면 된다.
const ENABLE_EXT_CUTOFFS = false;

interface State { lastRunMs: number; monthKey: string; usedSec: number; lastError?: string; lastSaved?: number }

function monthKeyNow(): string {
  return new Date().toISOString().slice(0, 7);
}

async function loadState(env: Env): Promise<State> {
  const monthKey = monthKeyNow();
  const empty: State = { lastRunMs: 0, monthKey, usedSec: 0 };
  try {
    const raw = await env.TIKKE_SETTINGS.get(STATE_KEY);
    if (!raw) return empty;
    const s = JSON.parse(raw) as Partial<State>;
    if (s.monthKey !== monthKey) return { lastRunMs: Number(s.lastRunMs) || 0, monthKey, usedSec: 0 };
    return { lastRunMs: Number(s.lastRunMs) || 0, monthKey, usedSec: Number(s.usedSec) || 0 };
  } catch {
    return empty; // 손상된 상태가 수집을 영구히 막지 않게
  }
}

interface ExtRow {
  league_date?: string;
  class_type?: number;
  percentile?: number;
  cutoff_score?: number;
  league_tier_id?: string;
}

const TIER_BY_CLASS: Record<number, string> = {
  2000: "A1", 1900: "A2", 1800: "A3",
  1500: "B1", 1400: "B2", 1300: "B3", 1200: "B4", 1100: "B5",
  1000: "C1", 900: "C2", 800: "C3", 700: "C4", 600: "C5",
  500: "D1", 400: "D2", 300: "D3", 200: "D4", 100: "D5",
};
const CANON: Record<string, number[]> = { A: [1, 10, 20, 60], B: [1, 10, 20, 70], C: [10, 20, 80], D: [10, 20] };
function canonOf(ct: number): number[] {
  return CANON[(TIER_BY_CLASS[ct] ?? "")[0]] ?? [];
}

function kstToday(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 값이 말이 되는지 최소한만 본다. 여기서 하는 일은 "우리 값과 비교"가 아니라
 * 스크랩이 통째로 깨졌을 때(빈 배열, 0, 문자열) 그대로 밀어 넣지 않는 것이다.
 * 정답지를 우리 잣대로 재단하면 정답지를 쓰는 의미가 없어진다.
 */
function sanitize(rows: unknown, day: string): ExtRow[] {
  if (!Array.isArray(rows)) return [];
  const out: ExtRow[] = [];
  for (const r of rows as ExtRow[]) {
    const ct = Number(r?.class_type);
    const p = Number(r?.percentile);
    const v = Number(r?.cutoff_score);
    if (!TIER_BY_CLASS[ct]) continue;
    if (!canonOf(ct).includes(p)) continue;          // 캐논 밖 퍼센타일은 안 받는다
    if (!Number.isFinite(v) || v <= 0) continue;
    if (r.league_date && r.league_date !== day) continue; // 어제 값이 섞여 오면 버린다
    out.push({ league_date: day, class_type: ct, percentile: p, cutoff_score: Math.round(v), league_tier_id: TIER_BY_CLASS[ct] });
  }
  return out;
}

let lastUpsertError = "";
async function upsert(env: Env, rows: ExtRow[]): Promise<number> {
  if (!rows.length) return 0;
  const url = stripBom(env.SUPABASE_URL);
  const key = stripBom(env.SUPABASE_ANON_KEY);
  // on_conflict 는 테이블의 UNIQUE 와 **정확히** 같아야 한다. 안 맞으면 충돌 대상을 못 찾아
  // 매번 INSERT 가 되고, 과거에 그렇게 285만 행/533MB 까지 불어나 무료 한도를 넘겼다.
  const res = await fetch(
    `${url}/rest/v1/league_cutoffs?on_conflict=class_type,percentile,league_tier_id,league_date,source`,
    {
      method: "POST",
      headers: {
        apikey: key, Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(rows.map((r) => ({ ...r, source: "ext", history_yn: null }))),
    },
  );
  if (!res.ok) {
    lastUpsertError = `upsert ${res.status} ${(await res.text()).slice(0, 200)}`;
    console.error(`[ext-cutoffs] ${lastUpsertError}`);
    return 0;
  }
  return rows.length;
}

/** cron 에서 매번 불러도 안전하다 — 주기·예산 가드가 안에 있다. */
export async function runExtCutoffs(env: Env): Promise<void> {
  if (!ENABLE_EXT_CUTOFFS) return;
  if (!env.MYBROWSER) return;
  const state = await loadState(env);
  const now = Date.now();
  if (now - state.lastRunMs < RUN_INTERVAL_MS) return;
  if (state.usedSec >= MONTHLY_BUDGET_SEC) {
    console.warn(`[ext-cutoffs] 이번 달 브라우저 예산 소진 ${Math.round(state.usedSec / 60)}분 — 건너뜀`);
    return;
  }
  // 주기 기록을 먼저 남긴다. 아래에서 던져도 다음 cron 이 곧바로 재시도해 예산을 태우지 않는다.
  await env.TIKKE_SETTINGS.put(STATE_KEY, JSON.stringify({ ...state, lastRunMs: now }));

  const day = kstToday();
  const startedAt = Date.now();
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
  let saved = 0;
  let lastError = "";
  try {
    browser = await puppeteer.launch(env.MYBROWSER);
    const page = await browser.newPage();
    // 이미지·폰트·미디어 차단 — JSON 한 덩어리만 필요한데 그게 브라우저 요금의 대부분이다.
    try {
      await page.setRequestInterception(true);
      page.on("request", (req) => {
        const t = req.resourceType();
        if (t === "image" || t === "media" || t === "font") { void req.abort(); return; }
        void req.continue();
      });
    } catch { /* 인터셉트 미지원이면 그냥 진행 */ }
    // 우리가 따로 API를 부르면 429가 온다(실측 2026-08-05: 브라우저는 떴는데 응답 429).
    // 그래서 **조각컷 페이지를 그냥 연다** — 그 페이지가 로드되면서 스스로 같은 API를 부르고,
    // 우리는 그 응답을 가로채기만 한다. 추가 호출이 0회라 레이트리밋에 걸릴 일이 없다.
    let captured: unknown = null;
    page.on("response", (res) => {
      if (captured) return;
      if (!res.url().includes(LIST_PATH)) return;
      if (res.status() !== 200) return;
      void res.json().then((j) => { captured = j; }).catch(() => { /* 본문 없음 */ });
    });
    await page.goto(SRC + PAGE_PATH, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
    // 데이터는 DOM 완료 뒤 XHR로 채워진다 — 잡힐 때까지 짧게 기다린다.
    for (let i = 0; i < 12 && !captured; i++) await new Promise((r) => setTimeout(r, 1000));

    // 못 잡았을 때만 직접 호출로 폴백한다. 이미 페이지를 한 번 거쳤으니 통과 확률이 올라간다.
    if (!captured) {
      const raw = await page.evaluate(
        `(async () => {
          for (let i = 0; i < 3; i++) {
            const r = await fetch(${JSON.stringify(LIST_PATH)}, { headers: { Accept: "application/json" } });
            if (r.status === 200) return JSON.stringify({ status: 200, rows: await r.json() });
            await new Promise((s) => setTimeout(s, 4000));
          }
          return JSON.stringify({ status: 429 });
        })()`,
      ) as string;
      const parsed = JSON.parse(raw) as { status: number; rows?: unknown };
      if (parsed.status === 200) captured = parsed.rows;
    }

    if (!captured) {
      lastError = "응답 429 (가로채기·직접호출 모두 실패)";
      console.warn(`[ext-cutoffs] ${lastError} — 이번 회차 건너뜀`);
    } else {
      const rows = sanitize(captured, day);
      // 통째로 깨진 응답을 밀어 넣지 않는다. 정상이면 18리그 57칸 근처가 나온다.
      if (rows.length < 20) {
        lastError = `유효 행 ${rows.length}개뿐`;
        console.warn(`[ext-cutoffs] ${lastError} — 수집 중단(깨진 응답으로 판단)`);
      } else {
        saved = await upsert(env, rows);
        if (!saved) lastError = lastUpsertError;
      }
    }
  } catch (e) {
    lastError = String(e).slice(0, 300);
    console.error(`[ext-cutoffs] 실패: ${lastError}`);
  } finally {
    try { await browser?.close(); } catch { /* 이미 닫힘 */ }
  }

  const spentSec = Math.round((Date.now() - startedAt) / 1000);
  const after = await loadState(env);
  await env.TIKKE_SETTINGS.put(STATE_KEY, JSON.stringify({
    lastRunMs: now, monthKey: after.monthKey, usedSec: after.usedSec + spentSec,
    lastError, lastSaved: saved,
  }));
  console.log(`[ext-cutoffs] ${saved}칸 저장 (브라우저 ${spentSec}초, 이번 달 누적 ${Math.round((after.usedSec + spentSec) / 60)}분)`);
}
