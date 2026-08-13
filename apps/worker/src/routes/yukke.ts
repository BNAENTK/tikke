// yukke 다운로드 잠금 — 암호 검사를 **서버에서** 한다.
//
// 페이지 스크립트에 암호를 두면 소스 보기로 그대로 읽힌다. 그래서 브라우저는 입력값만 보내고,
// 맞을 때에만 서버가 다운로드 주소를 돌려준다. 페이지 소스에는 암호도 주소도 남지 않는다.
import { corsHeaders, jsonResponse, errorResponse } from "../lib/cors";
import type { Env } from "../lib/auth";

interface YukkeEnv extends Env { YUKKE_PASSWORD?: string }

const DOWNLOAD_URL = "https://github.com/BNAENTK/yukke-download/releases/latest/download/Yukke-Setup.exe";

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

  return jsonResponse({ ok: true, url: DOWNLOAD_URL });
}
