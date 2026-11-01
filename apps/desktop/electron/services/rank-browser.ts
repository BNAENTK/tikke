// 히든 BrowserWindow로 TikTok 웹 컨텍스트에서 랭킹 수집
import { BrowserWindow, session } from "electron";
import { createHash } from "crypto";

interface RankEntry {
  broadcaster_unique_id: string;
  display_id: string;
  nickname: string;
  rank: number;
  score: number;
  snapshot_date: string;
  period_end: number;
}

const STUDIO_DEVICE_ID = "7554000689589044756";
const STUDIO_INSTALL_ID = "7554001404097169173";

// rank_type:
//   0=Hourly, 1=Weekly, 2=HourlyStar, 4=WeeklyRising, 5=WeeklyRookie,
//   8=Daily (기본), 9=FirstGift, 10=Game, 12=HallOfFame, 13=RankLeague
function buildRankRequest(roomId: string, anchorId: string, rankType: number = 8) {
  const body = new URLSearchParams({
    room_id: roomId,
    rank_type: String(rankType),
    anchor_id: anchorId,
    gap_interval: "0",
  }).toString();

  const ssStub = createHash("md5").update(body).digest("hex");
  const khronos = Math.floor(Date.now() / 1000).toString();

  const urlParams = new URLSearchParams({
    aid: "8311",
    app_name: "tiktok_live_studio",
    device_id: STUDIO_DEVICE_ID,
    install_id: STUDIO_INSTALL_ID,
    channel: "studio",
    version_code: "1.27.0",
    device_platform: "windows",
    timezone_name: "Asia/Seoul",
    screen_width: "2560",
    screen_height: "1440",
    browser_language: "ko",
    browser_platform: "Win32",
    browser_name: "Mozilla",
    browser_version: "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36",
    language: "ko-KR",
    app_language: "ko-KR",
    webcast_language: "ko-KR",
    priority_region: "kr",
    webcast_sdk_version: "1270",
    live_mode: "6",
  }).toString();

  return { url: `https://webcast22-normal-c-alisg.tiktokv.com/webcast/ranklist/list/v2/?${urlParams}`, body, ssStub, khronos };
}

function parseRankEntries(json: Record<string, unknown>): RankEntry[] {
  const data = json?.data as Record<string, unknown>;
  const rankView = data?.rank_view as Record<string, unknown> | undefined;
  if (!rankView) return [];

  const ranks = (rankView.ranks as Record<string, unknown>[]) ?? [];
  const ownerRank = rankView.owner_rank as Record<string, unknown> | undefined;

  // 워커 saveLeagueRanks 와 같은 KST 날짜. UTC 로 찍으면 오전 9시 전 수집이 어제 행이 된다.
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const periodEnd = (rankView.next_period_time_stamp as number) ?? 0;
  const entries: RankEntry[] = [];

  for (const r of ranks) {
    const u = r.user as Record<string, unknown> | undefined;
    // rank=0(순위 밖) 한 행이 있으면 RLS 가 묶음 전체를 거부한다
    if (!u?.id_str || Number(r.rank ?? 0) <= 0) continue;
    entries.push({
      broadcaster_unique_id: String(u.id_str),
      display_id: String(u.display_id ?? ""),
      nickname: String(u.nickname ?? ""),
      rank: Number(r.rank ?? 0),
      score: Number(r.score ?? 0),
      snapshot_date: today,
      period_end: periodEnd,
    });
  }

  if (ownerRank) {
    const u = ownerRank.user as Record<string, unknown> | undefined;
    const uid = String(u?.id_str ?? "");
    if (uid && Number(ownerRank.rank ?? 0) > 0 && !entries.find((e) => e.broadcaster_unique_id === uid)) {
      entries.push({
        broadcaster_unique_id: uid,
        display_id: String(u?.display_id ?? ""),
        nickname: String(u?.nickname ?? ""),
        rank: Number(ownerRank.rank ?? 0),
        score: Number(ownerRank.score ?? 0),
        snapshot_date: today,
        period_end: periodEnd,
      });
    }
  }

  return entries;
}

// 방법 1: session.fetch() — 쿠키 주입 후 직접 요청
export async function fetchRankViaSession(
  sessionId: string,
  roomId: string,
  anchorId: string,
  rankType: number = 8,
): Promise<RankEntry[]> {
  const ses = session.fromPartition("persist:tiktok-rank");

  // 쿠키 설정
  const cookies = [
    { name: "sessionid", value: sessionId },
    { name: "sessionid_ss", value: sessionId },
    { name: "sid_tt", value: sessionId },
    { name: "store-idc", value: "alisg" },
    { name: "store-country-code", value: "kr" },
    { name: "tt-target-idc", value: "alisg" },
  ];
  await Promise.all(cookies.map((c) =>
    ses.cookies.set({ url: "https://webcast22-normal-c-alisg.tiktokv.com", domain: ".tiktokv.com", name: c.name, value: c.value, httpOnly: true, secure: true })
  ));

  const { url, body, ssStub, khronos } = buildRankRequest(roomId, anchorId, rankType);

  const res = await ses.fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "ko-KR,ko;q=0.9",
      "Origin": "https://www.tiktok.com",
      "Referer": "https://www.tiktok.com/",
      "x-ss-stub": ssStub,
      "x-khronos": khronos,
      "x-tt-store-region": "KR",
    },
    body,
  });

  if (!res.ok) {
    console.error("[rank-browser] session.fetch HTTP error:", res.status);
    return [];
  }

  const json = await res.json() as Record<string, unknown>;
  console.log("[rank-browser] session.fetch status_code:", json?.status_code, "data keys:", Object.keys((json?.data as object) ?? {}));

  if (!json?.data || (json?.data as Record<string, unknown>)?.rank_view === undefined) {
    console.error("[rank-browser] no rank_view:", JSON.stringify(json).slice(0, 200));
    return [];
  }

  return parseRankEntries(json);
}

// 리그 컷오프 수집용 — rank_type별 원본 JSON 응답 그대로 캡처 (파싱 안 함, BW 경로)
export function captureRankRaw(
  sessionId: string,
  roomId: string,
  anchorId: string,
  rankType: number,
): Promise<{ via: string; raw: unknown }> {
  return new Promise((resolve) => {
    let win: BrowserWindow | null = null;
    let settled = false;
    const done = (raw: unknown) => {
      if (settled) return;
      settled = true;
      try { win?.close(); } catch {}
      win = null;
      resolve({ via: "browserwindow", raw });
    };
    const timeout = setTimeout(() => done({ error: "timeout" }), 20000);

    try {
      win = new BrowserWindow({
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          partition: "persist:tiktok-rank",
          webSecurity: false,
        },
      });
      win.loadURL("https://webcast22-normal-c-alisg.tiktokv.com/").catch(() => {});
      win.webContents.once("did-finish-load", async () => {
        const { url, body, ssStub, khronos } = buildRankRequest(roomId, anchorId, rankType);
        const params = JSON.stringify({ url, body, ssStub, khronos });
        const script = `
          (async () => {
            const p = ${params};
            try {
              const res = await fetch(p.url, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                  'Accept': 'application/json, text/plain, */*',
                  'Accept-Language': 'ko-KR,ko;q=0.9',
                  'x-ss-stub': p.ssStub,
                  'x-khronos': p.khronos,
                  'x-tt-store-region': 'KR',
                },
                body: p.body,
                credentials: 'include',
              });
              const json = await res.json();
              return JSON.stringify({ ok: true, data: json });
            } catch(e) { return JSON.stringify({ ok: false, error: String(e) }); }
          })()
        `;
        win!.webContents.executeJavaScript(script).then((rawStr: string) => {
          clearTimeout(timeout);
          try { done(JSON.parse(rawStr)); } catch (e) { done({ error: String(e) }); }
        }).catch((e: unknown) => { clearTimeout(timeout); done({ error: String(e) }); });
      });
    } catch (e) {
      clearTimeout(timeout);
      done({ error: String(e) });
    }
  });
}

// 방법 2: 히든 BrowserWindow executeJavaScript
export async function fetchRankViaBrowser(
  sessionId: string,
  roomId: string,
  anchorId: string,
  rankType: number = 8,
): Promise<RankEntry[]> {
  // session.fetch 먼저 시도
  try {
    const result = await fetchRankViaSession(sessionId, roomId, anchorId, rankType);
    if (result.length > 0) return result;
  } catch (err) {
    console.error("[rank-browser] session.fetch error:", err);
  }

  // 히든 BrowserWindow 폴백
  return new Promise((resolve) => {
    let win: BrowserWindow | null = null;
    let settled = false;
    const done = (r: RankEntry[]) => {
      if (settled) return;
      settled = true;
      try { win?.close(); } catch {}
      win = null;
      resolve(r);
    };
    const timeout = setTimeout(() => { console.error("[rank-browser] BW timeout"); done([]); }, 20000);

    try {
      win = new BrowserWindow({
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          partition: "persist:tiktok-rank",
          webSecurity: false, // CORS 우회 — 히든 API 요청 전용
        },
      });

      win.loadURL("https://webcast22-normal-c-alisg.tiktokv.com/").catch(() => {});

      win.webContents.once("did-finish-load", async () => {
        const { url, body, ssStub, khronos } = buildRankRequest(roomId, anchorId, rankType);

        // JSON으로 안전하게 파라미터 전달
        const params = JSON.stringify({ url, body, ssStub, khronos, sessionId });

        const script = `
          (async () => {
            const p = ${params};
            try {
              const res = await fetch(p.url, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                  'Accept': 'application/json, text/plain, */*',
                  'Accept-Language': 'ko-KR,ko;q=0.9',
                  'x-ss-stub': p.ssStub,
                  'x-khronos': p.khronos,
                  'x-tt-store-region': 'KR',
                },
                body: p.body,
                credentials: 'include',
              });
              const json = await res.json();
              return JSON.stringify({ ok: true, data: json });
            } catch(e) {
              return JSON.stringify({ ok: false, error: String(e) });
            }
          })()
        `;

        win!.webContents.executeJavaScript(script).then((raw: string) => {
          clearTimeout(timeout);
          try {
            const result = JSON.parse(raw) as { ok: boolean; data?: Record<string, unknown>; error?: string };
            if (!result.ok) {
              console.error("[rank-browser] BW fetch error:", result.error);
              done([]);
              return;
            }
            const statusCode = (result.data as Record<string, unknown>)?.status_code;
            console.log("[rank-browser] BW status_code:", statusCode, JSON.stringify(result.data).slice(0, 300));
            const entries = parseRankEntries(result.data!);
            console.log("[rank-browser] BW collected", entries.length, "entries");
            done(entries);
          } catch (e) {
            console.error("[rank-browser] BW parse error:", e);
            done([]);
          }
        }).catch((e: unknown) => {
          clearTimeout(timeout);
          console.error("[rank-browser] BW executeJS error:", e);
          done([]);
        });
      });
    } catch (e) {
      clearTimeout(timeout);
      console.error("[rank-browser] BW setup error:", e);
      done([]);
    }
  });
}
