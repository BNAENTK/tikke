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

// 무차별 대입 차단 — 짧은 암호라 시도 자체를 막는다. IP 당 5회 틀리면 **영구 차단**(만료 없음).
// 맞히면 카운트를 지운다 — 정상 사용자의 오타가 몇 달에 걸쳐 쌓여 막히지 않게.
// 풀어 줄 때: tikke.kr/admin-yukke 에서 해제(아래 handleYukkeBlocks).
const TRY_LIMIT = 5;
const TRY_PREFIX = "yukke:try:";

// 어드민 목록이 키마다 get 하지 않도록 횟수·시각을 메타데이터에도 같이 둔다.
interface TryMeta { tries: number; at: number }

// 다운로드 암호 — 어드민 화면에서 바꾼 값(KV)이 secret YUKKE_PASSWORD 보다 우선한다.
// 키가 TRY_PREFIX 로 시작하지 않아 차단 목록에 섞이지 않는다.
const PASSWORD_KEY = "yukke:password";

function isAdmin(request: Request, env: YukkeEnv): boolean {
  const secret = request.headers.get("x-admin-secret");
  return !!env.ADMIN_SECRET && secret === env.ADMIN_SECRET;
}

export async function handleYukkeUnlock(request: Request, env: YukkeEnv): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders() });
  if (request.method !== "POST") return errorResponse("POST 만 허용", 405);

  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const key = TRY_PREFIX + ip;
  let tries = 0;
  try {
    tries = Number((await env.TIKKE_SETTINGS.get(key)) ?? "0") || 0;
  } catch { /* KV 장애로 잠금이 열리진 않는다 — 아래 검사는 그대로 돈다 */ }
  if (tries >= TRY_LIMIT) return errorResponse("암호를 5회 틀려 이 접속에서는 더 이상 시도할 수 없습니다.", 429);

  let body: { password?: unknown };
  try { body = await request.json(); } catch { return errorResponse("잘못된 요청", 400); }
  const input = String(body.password ?? "").trim().toLowerCase();

  let stored: string | null;
  // KV 장애 때 secret 으로 물러나면 바꾸기 전 암호가 다시 통한다 — 잠긴 채로 둔다.
  try { stored = await env.TIKKE_SETTINGS.get(PASSWORD_KEY); } catch { return errorResponse("잠시 후 다시 시도하세요.", 503); }
  const expected = (stored ?? env.YUKKE_PASSWORD ?? "").trim().toLowerCase();
  // 암호가 설정 안 됐으면 잠긴 채로 둔다 — 설정 누락이 전면 개방으로 이어지면 안 된다.
  if (!expected) return errorResponse("아직 준비되지 않았습니다.", 503);

  if (input !== expected) {
    const next = tries + 1;
    const meta: TryMeta = { tries: next, at: Date.now() };
    try { await env.TIKKE_SETTINGS.put(key, String(next), { metadata: meta }); } catch { /* 기록 실패는 무시 */ }
    const left = TRY_LIMIT - next;
    if (left <= 0) return errorResponse("암호를 5회 틀려 이 접속에서는 더 이상 시도할 수 없습니다.", 429);
    return errorResponse(`암호가 맞지 않습니다. (남은 시도 ${left}회)`, 403);
  }

  if (tries > 0) {
    try { await env.TIKKE_SETTINGS.delete(key); } catch { /* 지우기 실패는 무시 — 다음 성공 때 다시 지운다 */ }
  }

  return jsonResponse({ ok: true, url: DOWNLOAD_URL, apkUrl: APK_URL });
}

// [관리자] 암호 실패 IP 목록(GET)과 차단 해제(DELETE ?ip=). x-admin-secret 헤더 필요.
export async function handleYukkeBlocks(request: Request, env: YukkeEnv): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders() });
  if (!isAdmin(request, env)) return errorResponse("Forbidden", 403);

  if (request.method === "DELETE") {
    const ip = (new URL(request.url).searchParams.get("ip") ?? "").trim();
    if (!ip) return errorResponse("ip 가 필요합니다.", 400);
    await env.TIKKE_SETTINGS.delete(TRY_PREFIX + ip);
    return jsonResponse({ ok: true, ip });
  }
  if (request.method !== "GET") return errorResponse("GET/DELETE 만 허용", 405);

  const rows: { ip: string; tries: number; blocked: boolean; at: number | null }[] = [];
  let cursor: string | undefined;
  do {
    const listed = await env.TIKKE_SETTINGS.list<TryMeta>({ prefix: TRY_PREFIX, cursor });
    for (const k of listed.keys) {
      let tries = Number(k.metadata?.tries);
      // 메타데이터 없는 옛 키(이 변경 전 기록) — 값에서 읽는다.
      if (!Number.isFinite(tries)) tries = Number((await env.TIKKE_SETTINGS.get(k.name)) ?? "0") || 0;
      rows.push({ ip: k.name.slice(TRY_PREFIX.length), tries, blocked: tries >= TRY_LIMIT, at: k.metadata?.at ?? null });
    }
    cursor = listed.list_complete ? undefined : listed.cursor;
  } while (cursor);
  rows.sort((a, b) => Number(b.blocked) - Number(a.blocked) || (b.at ?? 0) - (a.at ?? 0));
  return jsonResponse({ limit: TRY_LIMIT, count: rows.length, rows });
}

// [관리자] 다운로드 암호 변경(PUT {password}). GET 은 어디서 온 암호인지만 알려준다 — 값은 돌려주지 않는다.
export async function handleYukkePassword(request: Request, env: YukkeEnv): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders() });
  if (!isAdmin(request, env)) return errorResponse("Forbidden", 403);

  if (request.method === "GET") {
    const stored = await env.TIKKE_SETTINGS.get(PASSWORD_KEY);
    return jsonResponse({ source: stored ? "admin" : env.YUKKE_PASSWORD ? "secret" : "none" });
  }
  if (request.method !== "PUT") return errorResponse("GET/PUT 만 허용", 405);

  let body: { password?: unknown };
  try { body = await request.json(); } catch { return errorResponse("잘못된 요청", 400); }
  // 검사와 같은 규칙(trim + 소문자)으로 저장한다.
  const password = String(body.password ?? "").trim().toLowerCase();
  if (password.length < 4 || password.length > 100) return errorResponse("암호는 4~100자로 정하세요.", 400);
  await env.TIKKE_SETTINGS.put(PASSWORD_KEY, password);
  return jsonResponse({ ok: true });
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
