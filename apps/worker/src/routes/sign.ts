// EulerStream 서명 프록시 — 앱에 키를 내리지 않고 워커가 대신 중계한다
import { requireAuth, stripBom, type Env } from "../lib/auth";

const UPSTREAM = "https://tiktok.eulerstream.com";

// 처음엔 화이트리스트로 열었는데, 가격표 문서의 라우트 표(/webcast/rooms/{id}/connect 등)를 보고 짰다가
// 전 요청이 403 으로 막혔다. euler-api-sdk 가 실제로 부르는 경로는 /webcast/sign_url, /webcast/fetch,
// /webcast/room_id, /webcast/gift_info, /webcast/rate_limits 처럼 형태가 다르다.
// 그래서 "우리 키로 대신 해주면 안 되는 것"만 막는 블랙리스트로 간다.
const DENIED = [
  /^\/webcast\/chat/,            // 채팅 전송
  /^\/webcast\/user_earnings/,   // 수익 조회
  /^\/webcast\/rankings/,        // 랭킹 카탈로그(유료 애드온)
  /moderation/,                  // 밴/뮤트/모더레이터
];

function allowed(path: string): boolean {
  if (!path.startsWith("/webcast/")) return false;
  return !DENIED.some((re) => re.test(path));
}

/**
 * `/sign/<euler 경로>` 를 EulerStream 으로 중계한다.
 *
 * 키는 쿼리 파라미터 `apiKey` 로 전송된다(euler-api-sdk 의 setApiKeyToObject 확인).
 * 앱은 키를 모르고, 대신 로그인 토큰을 실어 보낸다 — 남용 시 계정 단위로 끊을 수 있다.
 */
// 킬스위치 — 2026-08-19 긴급.
// 무료 Community 키로 중계했더니 커넥터가 쓰는 /webcast/room_id 가 401 "requires a Business plan" 을
// 돌려주고, 연결이 "서명 서버 연결 실패" 로 끝났다. 프록시를 켜기 전에는 익명으로 붙던 방들이다.
// 유료 플랜으로 올리거나 경로별 동작을 확인하기 전까지는 꺼 둔다.
// 503 을 주면 앱(1.8.328+)이 익명 경로로 폴백한다.
const PROXY_ENABLED = false;

export async function handleSignProxy(request: Request, env: Env): Promise<Response> {
  const url0 = new URL(request.url);
  const key0 = stripBom(String(env.EULER_API_KEY ?? "")).trim();

  // 앱이 프록시를 쓸지 말지 판단하는 전용 엔드포인트. 인증 없이 부를 수 있고,
  // "실제로 중계 가능"할 때만 200 을 준다. 앱은 200 외에는 전부 익명으로 폴백한다.
  // 인증 라우트로 헬스체크를 하면 401 이 "살아 있음"과 구분되지 않아 이번 장애처럼 오판한다.
  if (url0.pathname === "/sign/health") {
    const ok = PROXY_ENABLED && !!key0;
    return new Response(JSON.stringify({ ok, enabled: PROXY_ENABLED }), { status: ok ? 200 : 503 });
  }

  if (!PROXY_ENABLED) {
    return new Response(JSON.stringify({ error: "sign proxy disabled" }), { status: 503 });
  }
  const key = key0;
  // 키가 없으면 앱이 익명 EulerStream 으로 폴백해야 하므로, 그 사실이 드러나는 상태코드를 준다.
  if (!key) return new Response(JSON.stringify({ error: "sign proxy unconfigured" }), { status: 503 });

  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;

  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/sign/, "") || "/";
  if (!allowed(path)) {
    return new Response(JSON.stringify({ error: "route not allowed" }), { status: 403 });
  }

  const upstream = new URL(UPSTREAM + path);
  for (const [k, v] of url.searchParams) {
    if (k.toLowerCase() === "apikey") continue; // 클라이언트가 키를 끼워 넣는 걸 막는다
    upstream.searchParams.set(k, v);
  }
  upstream.searchParams.set("apiKey", key);

  // 우리 인증 헤더는 위로 넘기지 않는다. 호스트 헤더도 새 주소 기준으로 다시 잡히게 둔다.
  const headers = new Headers();
  const ua = request.headers.get("user-agent");
  if (ua) headers.set("User-Agent", ua);
  const accept = request.headers.get("accept");
  if (accept) headers.set("Accept", accept);
  const ct = request.headers.get("content-type");
  if (ct) headers.set("Content-Type", ct);

  const init: RequestInit = { method: request.method, headers };
  if (request.method !== "GET" && request.method !== "HEAD") init.body = await request.arrayBuffer();

  try {
    const res = await fetch(upstream.toString(), init);
    const body = await res.arrayBuffer();
    const out = new Headers();
    const resCt = res.headers.get("content-type");
    if (resCt) out.set("Content-Type", resCt);
    // 한도 정보는 그대로 흘려 준다 — 앱/로그에서 잔여량을 볼 수 있어야 대응이 된다.
    for (const h of ["x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset", "retry-after"]) {
      const v = res.headers.get(h);
      if (v) out.set(h, v);
    }
    if (res.status === 429) {
      console.warn(`[sign-proxy] 429 — user=${auth.id} path=${path}`);
    }
    return new Response(body, { status: res.status, headers: out });
  } catch (err) {
    console.error("[sign-proxy] upstream 실패:", String(err).slice(0, 160));
    return new Response(JSON.stringify({ error: "upstream failed" }), { status: 502 });
  }
}
