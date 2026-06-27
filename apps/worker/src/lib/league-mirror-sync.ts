// 외부 리그 컷오프 미러 — Cloudflare Browser Rendering으로 외부 소스를 로드(봇 챌린지 통과) 후, 페이지
// 컨텍스트에서 외부 비교 API(클린 JSON)를 호출해 Supabase에 source='ext'로 적재. 서버(워커)에서 수행하므로
// 클라이언트(데스크탑)는 외부 호스트를 직접 호출하지 않음 — 네트워크 트래픽에도 외부 소스가 노출되지 않는다.
import puppeteer from "@cloudflare/puppeteer";
import type { Env } from "./auth";
import { stripBom } from "./auth";

const ORIGIN = "https://tikdo.kr";
const LEAGUES = "2000,1900,1800,1500,1400,1300,1200,1100,1000,900,800,700,600,500,400,300,200,100";

interface ApiRow { class_type: number; percentile: number; cutoff_score: number; league_tier_id: string; league_date: string }
type ApiResp = Record<string, { today?: ApiRow[]; yesterday?: ApiRow[] }>;

export async function runLeagueMirror(env: Env): Promise<void> {
  if (!env.MYBROWSER) { console.warn("[league-mirror] MYBROWSER 바인딩 없음"); return; }
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
  try {
    browser = await puppeteer.launch(env.MYBROWSER);
    const page = await browser.newPage();
    await page.goto(`${ORIGIN}/league/cutoffs`, { waitUntil: "domcontentloaded", timeout: 30000 });
    // 페이지 컨텍스트에서 비교 API 호출 — 봇 챌린지가 풀릴 때까지 재시도
    const j = (await page.evaluate(async (leagues: string) => {
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      for (let a = 0; a < 8; a++) {
        try {
          const res = await fetch(`/api/league/cutoffs/compare?leagues=${leagues}`, { headers: { Accept: "application/json" } });
          if (res.ok) { const t = await res.text(); if (t.trim().startsWith("{")) return JSON.parse(t); }
        } catch { /* retry */ }
        await sleep(2500);
      }
      return null;
    }, LEAGUES)) as ApiResp | null;
    if (!j) { console.warn("[league-mirror] JSON 못 받음"); return; }

    const t0 = Date.now(); let i = 0;
    const mk = (r: ApiRow, hy: string | null) => ({
      class_type: r.class_type, percentile: r.percentile,
      cutoff_score: Math.round(Number(r.cutoff_score) || 0),
      league_tier_id: r.league_tier_id, league_date: r.league_date,
      history_yn: hy, source: "ext", created_at: new Date(t0 + (i++)).toISOString(),
    });
    const rows: ReturnType<typeof mk>[] = [];
    for (const ct of Object.keys(j)) {
      const g = j[ct] ?? {};
      for (const r of g.today ?? []) rows.push(mk(r, null));
      for (const r of g.yesterday ?? []) rows.push(mk(r, "Y"));
    }
    if (!rows.length) return;

    const url = stripBom(env.SUPABASE_URL); const key = stripBom(env.SUPABASE_ANON_KEY);
    const H = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
    const dates = [...new Set(rows.map((r) => r.league_date))].join(",");
    await fetch(`${url}/rest/v1/league_cutoffs?source=eq.ext&league_date=in.(${dates})`, { method: "DELETE", headers: H });
    const res = await fetch(`${url}/rest/v1/league_cutoffs`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify(rows) });
    console.log(`[league-mirror] ${rows.length} rows → ${res.status}`);
  } catch (e) {
    console.warn("[league-mirror] 실패:", String(e).slice(0, 160));
  } finally {
    if (browser) { try { await browser.close(); } catch { /* ignore */ } }
  }
}
