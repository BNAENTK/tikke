export interface AuthUser {
  id: string;
  email?: string;
  role?: string;
}

export interface Env {
  ASSETS: Fetcher;
  TIKKE_SETTINGS: KVNamespace;
  TIKKE_OVERLAY: DurableObjectNamespace;
  TIKKE_GAME: DurableObjectNamespace;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  TIKKE_APP_VERSION: string;
  TIKTOK_SESSION_ID: string;  // wrangler secret put TIKTOK_SESSION_ID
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
  MYBROWSER?: Fetcher;          // Browser Rendering 바인딩 (wrangler.toml [browser])
}

// secret 값 앞에 섞여 들어온 UTF-8 BOM 제거 — supabase apikey/url 헤더 오염 방지
export function stripBom(s: string): string {
  return s.replace(/^﻿/, "");
}

// 수동 차단 계정 — 인증 필요한 모든 엔드포인트 접근 거부(403). 소문자 비교.
const BLOCKED_EMAILS = new Set<string>([
  "kimgwangsu910@gmail.com",
]);
export function isBlockedEmail(email?: string): boolean {
  return !!email && BLOCKED_EMAILS.has(email.toLowerCase());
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
  if (isBlockedEmail(user.email)) {
    return new Response(JSON.stringify({ error: "반복적인 카피 시도로 차단되었습니다. 문의 사항 또는 이의제기는 카카오톡 오픈채팅으로 보내주세요. https://open.kakao.com/o/sbGTDIYh" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }
  return user;
}
