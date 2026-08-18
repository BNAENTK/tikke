export interface AuthUser {
  id: string;
  email?: string;
  role?: string;
}

export interface Env {
  /** yukke 다운로드 잠금 암호. 서버에서만 검사한다 — 페이지 소스에는 없다. */
  YUKKE_PASSWORD?: string;
  ASSETS: Fetcher;
  TIKKE_SETTINGS: KVNamespace;
  TIKKE_OVERLAY: DurableObjectNamespace;
  TIKKE_GAME: DurableObjectNamespace;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  /** 관리자 키 — RLS 를 우회한다. 정리·동기화 RPC 전용이며 절대 클라이언트로 나가면 안 된다.
   *  없으면 호출부가 anon 으로 물러난다(배포 순서와 무관하게 cron 이 안 끊기게). */
  SUPABASE_SERVICE_ROLE_KEY?: string;
  TIKKE_APP_VERSION: string;
  TIKTOK_SESSION_ID: string;  // wrangler secret put TIKTOK_SESSION_ID
  // 수집 세션 갱신 전용 시크릿 — ADMIN_SECRET 은 클라이언트에 하드코딩돼 있어 쓰면 안 된다.
  // wrangler secret put RANK_SESSION_SECRET
  RANK_SESSION_SECRET: string;
  // 활성 방 등록 전용 저권한 토큰 — 모든 사용자 앱에 들어가므로 관리자 시크릿과 분리한다.
  // wrangler secret put ROOM_REPORT_SECRET
  ROOM_REPORT_SECRET: string;
  TIKTOK_ROOM_ID: string;    // wrangler secret put TIKTOK_ROOM_ID
  TIKTOK_ANCHOR_ID: string;  // wrangler secret put TIKTOK_ANCHOR_ID
  ADMIN_SECRET?: string;    // wrangler secret put ADMIN_SECRET
  TIKKE_LOGS?: R2Bucket;
  DISCORD_WEBHOOK?: string;
  DISCORD_WEBHOOK_SECURITY?: string;
  THEFT_WATCH_TARGETS?: string;  // wrangler secret put THEFT_WATCH_TARGETS (줄바꿈 구분 URL)
  CLOVA_CLIENT_ID?: string;     // wrangler secret put CLOVA_CLIENT_ID
  CLOVA_CLIENT_SECRET?: string; // wrangler secret put CLOVA_CLIENT_SECRET
  TYPECAST_API_KEY?: string;    // wrangler secret put TYPECAST_API_KEY
  GIPHY_API_KEY?: string;       // wrangler secret put GIPHY_API_KEY
  // EulerStream 서명 키 — 앱에는 내리지 않고 워커 프록시(/sign)에서만 쓴다. wrangler secret put EULER_API_KEY
  EULER_API_KEY?: string;
  MYBROWSER?: Fetcher;          // Browser Rendering 바인딩 (wrangler.toml [browser])
}

// secret 값 앞에 섞여 들어온 UTF-8 BOM 제거 — supabase apikey/url 헤더 오염 방지
export function stripBom(s: string): string {
  return s.replace(/^﻿/, "");
}

// 수동 차단 계정 — 인증 필요한 모든 엔드포인트 접근 거부(403). 소문자 비교.
// 이 목록은 코드 배포로만 바뀐다. 운영 중 추가/해제는 KV(blockedEmails) + /blocked 라우트를 쓴다.
const BLOCKED_EMAILS = new Set<string>([
  "kimgwangsu910@gmail.com",
  "lunamobe98@gmail.com",
]);
export const BLOCKED_KV_KEY = "blockedEmails";
// 이메일은 얼마든지 새로 만들 수 있다. 방송인이 못 버리는 건 **틱톡 계정**이라(팔로워·방송 이력이 자산)
// 같은 사람을 계속 막으려면 이쪽이 본줄이다. 앱이 매 접속마다 X-Tikke-Tiktok-Id 로 보내 준다.
export const BLOCKED_TIKTOK_KV_KEY = "blockedTiktokIds";
// IP 는 보조 수단이다 — 가정용은 유동이라 며칠이면 풀리고, 모바일은 NAT 라 무고한 사용자가 같이 막힌다.
// **rate limiter 의 `blocked:{ip}` 키를 재사용하면 안 된다**(1시간 TTL 로 계속 덮어써서 영구 차단이 풀린다).
export const BLOCKED_IP_KV_KEY = "blockedIps";

// KV 목록 조회 — 조회 실패는 빈 목록으로 둔다.
// KV 장애가 전체 사용자 차단으로 번지는 게 차단 누락보다 훨씬 나쁘다(fail open).
async function readBlockList(env: Env, key: string): Promise<string[]> {
  try {
    const raw = await env.TIKKE_SETTINGS.get(key);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

// 하드코딩 + KV 병합 판정.
export async function isBlockedEmail(email: string | undefined, env: Env): Promise<boolean> {
  if (!email) return false;
  const e = email.toLowerCase();
  if (BLOCKED_EMAILS.has(e)) return true;
  return (await readBlockList(env, BLOCKED_KV_KEY)).includes(e);
}

/** 차단된 틱톡 아이디인가. 앱은 @ 없이 보내지만 관리자가 붙여 넣을 수 있어 양쪽 다 벗겨 비교한다. */
export async function isBlockedTiktokId(tiktokId: string | undefined | null, env: Env): Promise<boolean> {
  const id = (tiktokId ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!id) return false;
  return (await readBlockList(env, BLOCKED_TIKTOK_KV_KEY)).includes(id);
}

/** 차단된 IP 인가. */
export async function isBlockedIp(ip: string | undefined | null, env: Env): Promise<boolean> {
  const v = (ip ?? "").trim();
  if (!v) return false;
  return (await readBlockList(env, BLOCKED_IP_KV_KEY)).includes(v);
}

// Verify Supabase JWT by calling the Supabase Auth API.
// Returns the user if valid, null otherwise.
export async function verifyToken(token: string, env: Env): Promise<AuthUser | null> {
  const supabaseUrl = stripBom(env.SUPABASE_URL ?? "");
  if (!supabaseUrl || !token) return null;

  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: stripBom(env.SUPABASE_ANON_KEY ?? ""),
      },
    });
    if (!res.ok) return null;
    const data = await res.json<{ id: string; email?: string; role?: string }>();
    return { id: data.id, email: data.email, role: data.role };
  } catch {
    return null;
  }
}

export function extractToken(request: Request): string | null {
  const auth = request.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  return auth.slice(7).trim() || null;
}

export async function requireAuth(request: Request, env: Env): Promise<AuthUser | Response> {
  const token = extractToken(request);
  if (!token) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const user = await verifyToken(token, env);
  if (!user) {
    return new Response(JSON.stringify({ error: "Invalid or expired token" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  // 이메일 차단 + 틱톡 아이디 차단. 새 지메일로 갈아타도 방송 계정은 그대로라 이쪽에서 걸린다.
  const [emailBlocked, tiktokBlocked] = await Promise.all([
    isBlockedEmail(user.email, env),
    isBlockedTiktokId(request.headers.get("X-Tikke-Tiktok-Id"), env),
  ]);
  if (emailBlocked || tiktokBlocked) {
    return new Response(JSON.stringify({ error: "반복적인 카피 시도로 차단되었습니다. 문의 사항 또는 이의제기는 카카오톡 오픈채팅으로 보내주세요. https://open.kakao.com/o/sbGTDIYh" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }
  return user;
}

// 정리·동기화 RPC 는 관리자 키로 부른다. 공개 키(anon)는 앱에 박혀 배포되므로
// 그 키로 부를 수 있는 한 누구나 같은 함수를 호출할 수 있다(데이터 유실은 함수 내부
// 클램프가 막지만 반복 호출로 DB 부하를 줄 수 있다).
// 아직 시크릿이 없으면 anon 으로 물러난다 — 배포 순서 때문에 cron 이 끊기면 안 된다.
export function adminKey(env: Env): string {
  return stripBom(env.SUPABASE_SERVICE_ROLE_KEY ?? "") || stripBom(env.SUPABASE_ANON_KEY ?? "");
}
