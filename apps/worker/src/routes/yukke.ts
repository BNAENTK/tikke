// yukke 다운로드 잠금 — 암호 검사를 **서버에서** 한다.
//
// 페이지 스크립트에 암호를 두면 소스 보기로 그대로 읽힌다. 그래서 브라우저는 입력값만 보내고,
// 맞을 때에만 서버가 다운로드 주소를 돌려준다. 페이지 소스에는 암호도 주소도 남지 않는다.
import { corsHeaders, jsonResponse, errorResponse } from "../lib/cors";
import type { Env } from "../lib/auth";

interface YukkeEnv extends Env { YUKKE_PASSWORD?: string }

const DOWNLOAD_URL = "https://github.com/BNAENTK/yukke-download/releases/latest/download/Yukke-Setup.exe";
// 유케 입금알림(안드로이드) — 은행 입금 알림을 유케로 보내는 앱. 데스크탑 자동 업데이트(latest)와 섞이지 않게
// 사전 릴리스 "deposit-app" 에 따로 올려 둔다. 새 버전은 같은 이름의 파일을 덮어 올린다.
const APK_URL = "https://github.com/BNAENTK/yukke-download/releases/download/deposit-app/yukke-deposit.apk";

// 무차별 대입 완화 — 짧은 암호라 시도 자체를 제한한다. IP 당 10분에 8회.
const TRY_LIMIT = 8;
const TRY_WINDOW = 600;

export async function handleYukkeUnlock(request: Request, env: YukkeEnv): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders() });
  if (request.method !== "POST") return errorResponse("POST 만 허용", 405);

  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const key = `yukke:try:${ip}`;
  let tries = 0;
  try {
    tries = Number((await env.TIKKE_SETTINGS.get(key)) ?? "0") || 0;
  } catch { /* KV 장애로 잠금이 열리진 않는다 — 아래 검사는 그대로 돈다 */ }
  if (tries >= TRY_LIMIT) return errorResponse("시도 횟수를 넘었습니다. 잠시 후 다시 시도하세요.", 429);

  let body: { password?: unknown };
  try { body = await request.json(); } catch { return errorResponse("잘못된 요청", 400); }
  const input = String(body.password ?? "").trim().toLowerCase();

  const expected = (env.YUKKE_PASSWORD ?? "").trim().toLowerCase();
  // 암호가 설정 안 됐으면 잠긴 채로 둔다 — 설정 누락이 전면 개방으로 이어지면 안 된다.
  if (!expected) return errorResponse("아직 준비되지 않았습니다.", 503);

  if (input !== expected) {
    try { await env.TIKKE_SETTINGS.put(key, String(tries + 1), { expirationTtl: TRY_WINDOW }); } catch { /* 기록 실패는 무시 */ }
    return errorResponse("암호가 맞지 않습니다.", 403);
  }

  return jsonResponse({ ok: true, url: DOWNLOAD_URL, apkUrl: APK_URL });
}

// 최신 버전 알려주기 — 다운로드 페이지가 "지금 받는 게 새 버전인가"를 보여줄 수 있게 한다.
//
// 릴리스 자산(latest.yml)은 공개지만 CORS 헤더가 없어 브라우저가 직접 못 읽는다. 그래서 워커가 대신 읽는다.
// GitHub API 대신 자산을 쓰는 이유 — API 는 IP 당 시간당 60회 제한이 있고 워커 IP 는 여럿이 함께 쓴다.
const LATEST_YML = "https://github.com/BNAENTK/yukke-download/releases/latest/download/latest.yml";

export async function handleYukkeVersion(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders() });

  try {
    // 엣지 캐시 10분 — 릴리스는 하루에 몇 번뿐이라 매 방문마다 GitHub 를 칠 이유가 없다.
    const res = await fetch(LATEST_YML, { cf: { cacheTtl: 600, cacheEverything: true } });
    if (!res.ok) return errorResponse("버전을 확인하지 못했습니다.", 502);
    const text = await res.text();
    const version = /^version:\s*(.+)$/m.exec(text)?.[1]?.trim();
    if (!version) return errorResponse("버전을 확인하지 못했습니다.", 502);
    const releaseDate = /^releaseDate:\s*'?([^'\r\n]+)'?/m.exec(text)?.[1]?.trim() ?? null;
    return jsonResponse({ version, releaseDate });
  } catch {
    return errorResponse("버전을 확인하지 못했습니다.", 502);
  }
}
