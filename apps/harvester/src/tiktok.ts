// TikTok 호출 2종 — 히든 브라우저 없이 순수 fetch/Node 라이브러리로.
//
// 1) fetchClassRankRaw: rank_type=16(ClassRank) 조회. 데스크탑은 히든 BrowserWindow
//    (rank-browser.ts captureRankRaw)를 쓰지만, 같은 요청이 md5 서명(x-ss-stub) + Cookie
//    헤더의 평범한 fetch 로도 성립한다는 것이 워커(rank-cron.ts fetchClassRankRaw)에서
//    이미 검증됐다. 여기 구현은 그 워커 경로의 이식이다. 요청/파라미터를 바꿀 땐 워커와 함께.
// 2) fetchRoomSnapshot: uniqueId → 라이브 여부 + roomId. tiktok-live-connector 는
//    순수 Node 라이브러리라 그대로 쓴다 (데스크탑 room-observer.ts 와 동일 경로).
//
// ⚠ 20003 은 "세션 만료"만 뜻하지 않는다 — 2026-09-07 실측에서 같은 쿠키가 집 IP 에선
// 정상, Cloudflare IP 에서만 20003 이었다(TikTok 의 IP 거부). 이 호스트에서 20003 이
// 반복되면 먼저 --test-session 으로 IP 수용 여부부터 가른다.
import { createHash } from "crypto";
import * as TikTokLiveLib from "tiktok-live-connector";

const STUDIO_DEVICE_ID = "7554000689589044756";
const STUDIO_INSTALL_ID = "7554001404097169173";

const md5Hex = (s: string): string => createHash("md5").update(s).digest("hex");

export interface RankRawResult {
  rankView: Record<string, unknown> | null;
  /** TikTok status_code — 20003 = 미로그인(세션 만료 또는 IP 거부) */
  statusCode: number;
  httpStatus: number;
}

export async function fetchClassRankRaw(
  sessionId: string,
  roomId: string,
  anchorId: string,
): Promise<RankRawResult> {
  const body = new URLSearchParams({
    room_id: roomId,
    rank_type: "16",
    anchor_id: anchorId,
    gap_interval: "0",
  }).toString();

  const ssStub = md5Hex(body);
  const khronos = Math.floor(Date.now() / 1000).toString();

  const urlParams = new URLSearchParams({
    aid: "8311", app_name: "tiktok_live_studio",
    device_id: STUDIO_DEVICE_ID, install_id: STUDIO_INSTALL_ID,
    channel: "studio", version_code: "1.27.0",
    device_platform: "windows", timezone_name: "Asia/Seoul",
    language: "ko-KR", app_language: "ko-KR", webcast_language: "ko-KR",
    priority_region: "kr", webcast_sdk_version: "1270", live_mode: "6",
  }).toString();

  const url = `https://webcast22-normal-c-alisg.tiktokv.com/webcast/ranklist/list/v2/?${urlParams}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json, text/plain, */*",
      Cookie: `sessionid=${sessionId}; sessionid_ss=${sessionId}; sid_tt=${sessionId}; store-idc=alisg; store-country-code=kr; tt-target-idc=alisg`,
      "x-ss-stub": ssStub,
      "x-khronos": khronos,
      "x-tt-store-region": "kr",
    },
    body,
  });
  if (!res.ok) {
    console.error(`[harvester] rank_type=16 HTTP ${res.status}`);
    return { rankView: null, statusCode: 0, httpStatus: res.status };
  }
  const json = await res.json() as Record<string, unknown>;
  const statusCode = Number((json as { status_code?: unknown })?.status_code ?? 0);
  const rankView = (json?.data as Record<string, unknown>)?.rank_view as Record<string, unknown> | undefined;
  if (!rankView) {
    if (statusCode === 20003) console.error("[harvester] 세션 거부(20003) — 쿠키 만료 또는 이 호스트 IP 거부");
    else console.error("[harvester] no rank_view", JSON.stringify(json).slice(0, 200));
    return { rankView: null, statusCode, httpStatus: res.status };
  }
  return { rankView, statusCode, httpStatus: res.status };
}

// ── 라이브 발견 ───────────────────────────────────────────────────────────
// room-observer.ts 와 동일 패턴: v2 export 를 TS 가 못 볼 수 있어 네임스페이스 import + cast.
interface RoomProbeConn {
  fetchIsLive(): Promise<boolean>;
  webClient: { fetchRoomInfoFromApiLive(params: { uniqueId: string }): Promise<unknown> };
}
const TikTokLiveConnection = (TikTokLiveLib as unknown as {
  TikTokLiveConnection: new (uniqueId: string, options?: Record<string, unknown>) => RoomProbeConn;
}).TikTokLiveConnection;

export interface RoomSnapshot {
  uniqueId: string;
  isLive: boolean;
  roomId?: string;
}

// 에러 로그 dedupe — 같은 계정 반복 실패는 1회만 출력
const loggedErrors = new Set<string>();

export async function fetchRoomSnapshot(
  uniqueId: string,
  sessionId: string,
  ttTargetIdc: string,
): Promise<RoomSnapshot | null> {
  try {
    const conn = new TikTokLiveConnection(uniqueId, sessionId ? { sessionId, ttTargetIdc } : {});
    const live = await conn.fetchIsLive();
    loggedErrors.delete(uniqueId);
    if (!live) return { uniqueId, isLive: false };

    let roomId: string | undefined;
    try {
      const info = await conn.webClient.fetchRoomInfoFromApiLive({ uniqueId });
      const data = ((info as Record<string, unknown>)?.data ?? {}) as Record<string, unknown>;
      const user = (data.user ?? {}) as Record<string, unknown>;
      if (user.roomId != null) roomId = String(user.roomId);
    } catch { /* roomId 보강 실패해도 LIVE 판정 유지 */ }
    return { uniqueId, isLive: true, roomId };
  } catch (err) {
    if (!loggedErrors.has(uniqueId)) {
      loggedErrors.add(uniqueId);
      console.warn("[harvester] room fetch error:", uniqueId, String(err).slice(0, 120));
    }
    return null;
  }
}
