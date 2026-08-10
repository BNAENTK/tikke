// 공개 라이브 목록에서 방송 중인 방을 찾아 컷오프 폴링 풀에 넣는다 (Browser Rendering)
//
// 왜 브라우저가 필요한가: 라이브 목록 API(webcast/feed)는 X-Bogus·msToken 서명을 요구한다.
// 무서명 호출은 HTTP 200에 0바이트, HTML만 받아도 목록이 클라이언트 렌더라 비어 있다(실측).
// 헤드리스 크롬으로 페이지를 실제 로드하면 TikTok JS가 서명을 만들어 목록을 채우므로,
// 우리는 렌더된 DOM에서 @핸들만 긁으면 된다 — 서명을 재현할 필요가 없다.
//
// 왜 필요한가: 기존 앵커 공급원은 (a) 사용자가 등록한 방 (b) 과거 순위표에서 수확한 시드뿐이라
// 둘 다 우리 사용자 수에 묶여 있다. 그 사람들이 자면 그 리그는 하루 종일 멈춘다
// (2026-08-03 실측: A1 시드 8명 전원 오프라인, 18리그 중 4개만 갱신). 공개 목록은 그와 무관하다.
//
// 비용: Workers Paid는 브라우저 사용 월 10시간 포함, 초과분 시간당 $0.09.
// 실측 로드가 27~33초였다(추정 10초보다 훨씬 길었다). 60분 주기면 월 720회 × 30초 = 약 6시간으로
// 포함량 안에 든다. 이미지·폰트를 막아 로드를 더 줄인다. 그래도 월 8시간에서 자동 중단한다.
import puppeteer from "@cloudflare/puppeteer";
import type { Env } from "./auth";
import { resolveRoomId } from "./league-discovery";
import { resolveCronSession } from "./rank-cron";

export interface DiscoveredRoom { uniqueId: string; roomId: string; anchorId: string }

// 발견 주기. 방은 몇 시간 살아 있어 자주 볼 이유가 없다.
// 실측 로드가 27~33초라 30분 주기면 월 13시간으로 포함량(10시간)을 넘는다. 60분이면 약 6.6시간.
const RUN_INTERVAL_MS = 60 * 60 * 1000;
const MONTHLY_BUDGET_SEC = 8 * 3600;         // 포함량 10시간 중 8시간까지만 쓴다 (안전 여유 2시간)
const PAGE_TIMEOUT_MS = 30_000;
const MAX_HANDLES = 30;                      // 한 번에 처리할 방 수 — resolveRoomId 호출량 상한
const STATE_KEY = "live-discovery:state";
// 실측 실패로 비활성 (아래 runLiveDiscovery 주석 참고)
const ENABLE_LIVE_DISCOVERY = false;

interface DiscoveryState {
  lastRunMs: number;
  monthKey: string;   // "2026-08" — 달이 바뀌면 사용량을 리셋한다
  usedSec: number;
  /** 진단용 — 워커 로그를 볼 수단이 없어 마지막 실행 결과를 여기에 남긴다 */
  lastHandles?: number;
  lastRooms?: number;
  lastError?: string;
  /** 비로그인으로 목록을 못 받으면 다음 실행부터 세션 쿠키를 쓴다 */
  useLogin?: boolean;
}

async function loadState(env: Env): Promise<DiscoveryState> {
  const monthKey = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const empty: DiscoveryState = { lastRunMs: 0, monthKey, usedSec: 0 };
  try {
    const raw = await env.TIKKE_SETTINGS.get(STATE_KEY);
    if (!raw) return empty;
    const s = JSON.parse(raw) as Partial<DiscoveryState>;
    // 달이 바뀌면 사용량만 리셋 — lastRunMs는 유지해야 주기가 안 흐트러진다
    if (s.monthKey !== monthKey) return { lastRunMs: Number(s.lastRunMs) || 0, monthKey, usedSec: 0 };
    return { lastRunMs: Number(s.lastRunMs) || 0, monthKey, usedSec: Number(s.usedSec) || 0,
      lastHandles: s.lastHandles, lastRooms: s.lastRooms, lastError: s.lastError, useLogin: s.useLogin };
  } catch {
    return empty; // KV 손상 시 cron이 죽지 않게
  }
}

/**
 * 공개 라이브 목록에서 방송 중인 방을 찾아 돌려준다.
 * 리그 판정·컷 수집·풀 등록은 호출한 쪽(runCutoffCron)이 기존 파이프라인으로 처리한다 —
 * 여기서 리그를 알 방법이 없고(랭킹 응답을 봐야 안다), 로직을 둘로 나누면 가드가 갈라진다.
 * 주기·예산 가드를 내부에 두므로 매 cron에서 호출해도 안전하다.
 */
export async function runLiveDiscovery(env: Env): Promise<DiscoveredRoom[]> {
  // 2026-08-04 실측으로 끔. 비로그인·로그인 양쪽 다 핸들 0개였고 에러도 없었다 —
  // 페이지는 뜨는데 목록 XHR이 빈 채로 온다. 데이터센터 IP라 TikTok이 막는 것으로 보인다.
  // 브라우저 시간만 축내므로 기본 비활성. 앵커 공급은 api-live 훑기로 대체했다(rank-cron).
  // 나중에 다시 시험하려면 이 줄만 지우면 된다.
  if (!ENABLE_LIVE_DISCOVERY) return [];
  if (!env.MYBROWSER) { console.warn("[live-discovery] MYBROWSER 바인딩 없음"); return []; }

  const state = await loadState(env);
  const now = Date.now();
  if (now - state.lastRunMs < RUN_INTERVAL_MS) return [];
  if (state.usedSec >= MONTHLY_BUDGET_SEC) {
    console.warn(`[live-discovery] 이번 달 브라우저 예산 소진 ${Math.round(state.usedSec / 60)}분 — 건너뜀`);
    return [];
  }

  // 주기 기록을 먼저 남긴다. 아래에서 던져도 다음 cron이 곧바로 재시도해 예산을 태우지 않는다.
  await env.TIKKE_SETTINGS.put(STATE_KEY, JSON.stringify({ ...state, lastRunMs: now }));

  // 세션 값은 로그에 절대 남기지 않는다. 존재 여부만 판단에 쓴다.
  // KV 우선(만료 시 앱이 갱신) → 시크릿 폴백. rank-cron 과 같은 규칙.
  const sessionId = await resolveCronSession(env);
  const useLogin = state.useLogin === true;
  const startedAt = Date.now();
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
  let handles: string[] = [];
  let lastError = "";
  try {
    browser = await puppeteer.launch(env.MYBROWSER);
    const page = await browser.newPage();
    // 이미지·폰트·미디어를 막는다. 우리는 링크만 필요한데 라이브 목록은 썸네일이 무거워
    // 로드가 30초씩 걸렸고 그게 브라우저 요금의 대부분이었다.
    try {
      await page.setRequestInterception(true);
      page.on("request", (req) => {
        const t = req.resourceType();
        if (t === "image" || t === "media" || t === "font") { void req.abort(); return; }
        void req.continue();
      });
    } catch { /* 인터셉트 미지원이면 그냥 진행 */ }
    // 기본은 비로그인이다. 자동화된 브라우저로 상시 로그인하면 계정이 제한될 위험이 있고,
    // 로그인 피드는 개인화돼 지역 전체가 아니라 팔로우 위주로 나올 수 있다.
    // 비로그인으로 목록을 못 받았을 때만(useLogin) 세션 쿠키를 쓴다 — 필요한 만큼만 노출한다.
    if (useLogin && sessionId) {
      const cookies = ["sessionid", "sessionid_ss", "sid_tt"].map((name) => ({
        name, value: sessionId, domain: ".tiktok.com", path: "/", httpOnly: true, secure: true,
      }));
      try { await page.setCookie(...cookies); } catch { /* 실패해도 비로그인으로 진행 */ }
    }
    await page.setExtraHTTPHeaders({ "Accept-Language": "ko-KR,ko;q=0.9" });
    await page.goto("https://www.tiktok.com/live?lang=ko-KR", {
      waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS,
    });
    // 목록은 서명 붙은 XHR로 채워지므로 DOM 완료 뒤에도 잠깐 기다려야 한다.
    await new Promise((r) => setTimeout(r, 6000));
    // 워커 타입에는 DOM이 없어 페이지 안 코드는 문자열로 넘긴다(브라우저 쪽에서 평가된다).
    // **정규식을 쓰지 않는다** — 템플릿 리터럴 안에서 `\/`가 `/`로 죽어 깨진 정규식이 되고,
    // 그러면 evaluate가 SyntaxError로 통째로 실패한다(실측: 핸들 0개로 이틀 허비).
    handles = (await page.evaluate(`(() => {
      var out = [];
      var seen = {};
      var links = document.querySelectorAll('a[href]');
      for (var i = 0; i < links.length; i++) {
        var h = links[i].getAttribute('href') || '';
        if (h.charAt(0) !== '/' || h.charAt(1) !== '@') continue;
        var k = h.indexOf('/live');
        if (k < 3) continue;
        var id = h.slice(2, k);
        if (!id || id.length < 2 || id.length > 30) continue;
        if (!seen[id]) { seen[id] = 1; out.push(id); }
      }
      return out;
    })()`)) as string[];
  } catch (e) {
    lastError = String(e).slice(0, 160);
    console.error("[live-discovery] 페이지 로드 실패:", lastError);
  } finally {
    if (browser) { try { await browser.close(); } catch { /* ignore */ } }
  }

  // 브라우저를 닫은 뒤 사용 시간을 적는다 — 실패해도 쓴 시간은 청구되므로 반드시 기록한다.
  const spentSec = Math.round((Date.now() - startedAt) / 1000);
  const after = await loadState(env);
  const writeState = async (rooms: number): Promise<void> => {
    await env.TIKKE_SETTINGS.put(STATE_KEY, JSON.stringify({
      lastRunMs: now, monthKey: after.monthKey, usedSec: after.usedSec + spentSec,
      lastHandles: handles.length, lastRooms: rooms, lastError: lastError || undefined,
      // 비로그인으로 한 명도 못 건졌으면 다음 실행은 로그인으로 시도한다.
      // 로그인으로도 0이면 계속 로그인 상태로 두고 원인을 따로 본다(무한 왕복 방지).
      useLogin: useLogin || (handles.length === 0 && !lastError && !!sessionId),
    }));
  };
  await writeState(0);

  if (!handles.length) {
    console.warn(`[live-discovery] 핸들 0개 (브라우저 ${spentSec}초 사용) — 비로그인 지역/렌더 확인 필요`);
    return [];
  }

  // 핸들 → room_id·anchor_id 변환은 무서명 api-live로 된다(브라우저 불필요, 실측 10/10).
  // 페이지는 100개 넘게 주는데(실측 132개) 한 번에 다 훑으면 api-live 호출이 과해진다.
  // 실행마다 다른 구간을 잡아 시간이 지나면 전체를 덮는다. 목록 순서는 인기순이라
  // 앞쪽만 계속 쓰면 같은 사람만 반복해서 찌르게 된다.
  const offset = handles.length > MAX_HANDLES
    ? (Math.floor(now / RUN_INTERVAL_MS) * MAX_HANDLES) % handles.length
    : 0;
  const window = handles.length > MAX_HANDLES
    ? Array.from({ length: MAX_HANDLES }, (_, i) => handles[(offset + i) % handles.length])
    : handles;
  const rooms: DiscoveredRoom[] = [];
  for (const h of window) {
    try {
      const r = await resolveRoomId(h);
      if (r.isLive && r.roomId && r.anchorId) rooms.push({ uniqueId: h, roomId: r.roomId, anchorId: r.anchorId });
    } catch { /* 개별 실패는 넘어간다 */ }
    // 연달아 때리면 api-live가 빈 응답을 주기 시작한다(실측: 무간격 수십 회 후 응답 없음).
    await new Promise((r) => setTimeout(r, 300));
  }
  await writeState(rooms.length);
  console.log(`[live-discovery] 핸들 ${handles.length}개 → 라이브 ${rooms.length}개 (브라우저 ${spentSec}초, 이번 달 누적 ${Math.round((after.usedSec + spentSec) / 60)}분)`);
  return rooms;
}
