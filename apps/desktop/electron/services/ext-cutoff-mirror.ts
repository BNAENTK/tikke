// 외부 기준 조각컷 미러 — 어제 최종값을 정답지에서 받아 source='ext' 로 저장한다.
//
// 왜 필요한가: 우리 자체 수집은 "앵커가 화면에서 읽어주는 안내"를 역산하는 방식이라
// 그 순위대에 방송 중인 사람이 없으면 값이 그 시각에 멈춘다. 특히 유지컷은 순위표 200위대
// 앵커에서만 나오는데 그 사람들이 밤에 먼저 끝낸다.
// 실측(2026-08-07): 18개 중 4개가 21시경 멈춰 어제최종이 -82%~-22% 로 낮았다
// (B5 유지 우리 2,900 vs 실제 6,689). "어제 이만큼이었으니 오늘 이만큼" 이 조각컷의
// 핵심 개념이라 이 기준값이 낮으면 사용자가 실제보다 적게 해도 된다고 오해한다.
//
// 왜 데스크탑인가: 워커(Cloudflare 데이터센터 IP)는 일반 fetch 도 헤드리스 브라우저도
// 첫 시도부터 429 다(2026-08-05 실측, ext-cutoffs.ts 가 그래서 꺼져 있다).
// 주거 IP + 실제 크롬이면 통과한다 — rank-browser.ts 와 같은 히든 BrowserWindow 패턴을 쓴다.
//
// 되돌리려면: ENABLE_EXT_MIRROR 를 false 로 두면 된다. 저장이 source='ext' 로 분리돼 있어
// 자체 수집(source='tikke')은 그대로 남는다.
import { BrowserWindow } from "electron";
import { net } from "electron";

const SRC_ORIGIN = "https://tikdo.kr";
const PAGE_PATH = "/cutoffs";                    // 같은 출처에서 부르려고 페이지를 먼저 연다
const API_PATH = "/api/league/cutoffs/all";
const TIKKE_SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const TIKKE_SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

// 2026-08-08 실측으로 끔 — all 엔드포인트가 로그인 회원 전용이라 비회원 파티션에서 401.
// 켜 둔 채 배포하면 모든 사용자 PC가 한 시간마다 히든 창을 띄워 아무것도 못 받고 요청만 보낸다.
// 접근 방법이 정리되면 이 줄만 true 로 되돌리면 된다.
const ENABLE_EXT_MIRROR = false;
const PAGE_TIMEOUT_MS = 25_000;
const RUN_INTERVAL_MS = 60 * 60 * 1000;          // 한 시간마다 확인, 실제 실행은 하루 1회

const TIER_BY_CLASS: Record<number, string> = {
  2000: "A1", 1900: "A2", 1800: "A3",
  1500: "B1", 1400: "B2", 1300: "B3", 1200: "B4", 1100: "B5",
  1000: "C1", 900: "C2", 800: "C3", 700: "C4", 600: "C5",
  500: "D1", 400: "D2", 300: "D3", 200: "D4", 100: "D5",
};
const CANON: Record<string, number[]> = { A: [1, 10, 20, 60], B: [1, 10, 20, 70], C: [10, 20, 80], D: [10, 20] };
const canonOf = (ct: number): number[] => CANON[(TIER_BY_CLASS[ct] ?? "")[0]] ?? [];

interface ExtRow { class_type: number; percentile: number; cutoff_score: number }

let timer: ReturnType<typeof setInterval> | null = null;
let lastDone = "";                                // 마지막으로 처리한 대상 날짜(KST)

function kstDate(offsetDays = 0): string {
  return new Date(Date.now() + 9 * 3600 * 1000 + offsetDays * 86400000).toISOString().slice(0, 10);
}

/** 같은 출처에서 API 를 불러 원본 배열을 돌려준다. 실패 시 null. */
async function fetchExtRaw(day: string): Promise<unknown[] | null> {
  return new Promise((resolve) => {
    let win: BrowserWindow | null = null;
    let settled = false;
    const done = (v: unknown[] | null): void => {
      if (settled) return;
      settled = true;
      try { win?.destroy(); } catch { /* 이미 닫힘 */ }
      resolve(v);
    };
    const killer = setTimeout(() => done(null), PAGE_TIMEOUT_MS);
    try {
      win = new BrowserWindow({
        show: false,
        webPreferences: { nodeIntegration: false, contextIsolation: true, partition: "persist:ext-cutoff" },
      });
      win.loadURL(SRC_ORIGIN + PAGE_PATH).catch(() => done(null));
      win.webContents.once("did-finish-load", async () => {
        try {
          const script = `
            (async () => {
              try {
                const r = await fetch(${JSON.stringify(API_PATH)} + '?date=' + ${JSON.stringify(day)}, { headers: { accept: 'application/json' } });
                if (!r.ok) return { err: 'http ' + r.status };
                const d = await r.json();
                return Array.isArray(d) ? { rows: d } : { err: 'shape' };
              } catch (e) { return { err: String(e && e.message || e) }; }
            })()`;
          const out = await win!.webContents.executeJavaScript(script, true) as { rows?: unknown[]; err?: string };
          clearTimeout(killer);
          if (out?.err) { console.warn(`[ext-mirror] 원본 조회 실패: ${out.err}`); done(null); return; }
          done(Array.isArray(out?.rows) ? out.rows : null);
        } catch (e) {
          clearTimeout(killer);
          console.warn("[ext-mirror] executeJavaScript 실패:", String(e).slice(0, 120));
          done(null);
        }
      });
    } catch (e) {
      clearTimeout(killer);
      console.warn("[ext-mirror] 창 생성 실패:", String(e).slice(0, 120));
      done(null);
    }
  });
}

/**
 * 값이 말이 되는지 최소한만 본다. 여기서 우리 값과 비교하지는 않는다 —
 * 정답지를 우리 잣대로 재단하면 정답지를 쓰는 의미가 없다.
 * 다만 스크랩이 통째로 깨졌을 때(빈 배열, 0, 문자열) 그대로 밀어 넣지는 않는다.
 */
function sanitize(rows: unknown[]): ExtRow[] {
  const out: ExtRow[] = [];
  for (const r of rows as Array<Record<string, unknown>>) {
    const ct = Number(r?.class_type);
    const p = Number(r?.percentile);
    const v = Number(r?.cutoff_score);
    if (!TIER_BY_CLASS[ct]) continue;
    if (!canonOf(ct).includes(p)) continue;      // 캐논 밖 퍼센타일은 받지 않는다
    if (!Number.isFinite(v) || v <= 0) continue;
    out.push({ class_type: ct, percentile: p, cutoff_score: Math.round(v) });
  }
  return out;
}

async function upsert(day: string, rows: ExtRow[]): Promise<number> {
  if (!rows.length) return 0;
  const body = rows.map((r) => ({
    class_type: r.class_type,
    percentile: r.percentile,
    cutoff_score: r.cutoff_score,
    league_tier_id: TIER_BY_CLASS[r.class_type],
    league_date: day,
    source: "ext",
    history_yn: null,
    snapshot_at: new Date().toISOString(),
  }));
  // on_conflict 는 테이블 UNIQUE 와 정확히 같아야 한다. 안 맞으면 매번 INSERT 가 되어 행이 불어난다.
  const res = await net.fetch(
    `${TIKKE_SB_URL}/rest/v1/league_cutoffs?on_conflict=class_type,percentile,league_tier_id,league_date,source`,
    {
      method: "POST",
      headers: {
        apikey: TIKKE_SB_KEY, Authorization: `Bearer ${TIKKE_SB_KEY}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) {
    console.warn(`[ext-mirror] 저장 실패 ${res.status}: ${(await res.text()).slice(0, 160)}`);
    return 0;
  }
  return body.length;
}

/** 어제 최종값을 한 번 받아 저장한다. 이미 오늘 처리했으면 건너뛴다. */
async function runOnce(): Promise<void> {
  if (!ENABLE_EXT_MIRROR) return;
  const target = kstDate(-1);                     // 어제(KST)
  if (lastDone === target) return;
  const raw = await fetchExtRaw(target);
  if (!raw) return;                               // 실패 — lastDone 을 안 찍어 다음 주기에 재시도
  const rows = sanitize(raw);
  // 18리그가 전부 오지 않으면 스크랩이 깨진 것으로 본다. 반쪽 데이터로 덮으면 더 나쁘다.
  const leagues = new Set(rows.map((r) => r.class_type)).size;
  if (leagues < 18) {
    console.warn(`[ext-mirror] 리그 ${leagues}/18 만 수신 — 저장 건너뜀`);
    return;
  }
  const saved = await upsert(target, rows);
  if (saved > 0) {
    lastDone = target;
    console.log(`[ext-mirror] ${target} 기준값 ${saved}칸 저장 (리그 ${leagues})`);
  }
}

export function startExtCutoffMirror(): void {
  if (timer || !ENABLE_EXT_MIRROR) return;
  // 앱이 켜질 때 한 번, 이후 한 시간마다 확인한다. 날짜가 바뀌면 그 주기에 어제분을 받는다.
  void runOnce();
  timer = setInterval(() => void runOnce(), RUN_INTERVAL_MS);
}

export function stopExtCutoffMirror(): void {
  if (timer) { clearInterval(timer); timer = null; }
}
