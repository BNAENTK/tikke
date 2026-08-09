// 차단 이메일 관리 — 전 엔드포인트 ADMIN_SECRET 전용. 배포 없이 런타임에 추가/해제한다.
import { CORS_HEADERS, jsonResponse, errorResponse } from "../lib/cors";
import { BLOCKED_KV_KEY } from "../lib/auth";
import type { Env } from "../lib/auth";

interface AdminEnv extends Env { ADMIN_SECRET?: string; }

function checkAdmin(request: Request, env: AdminEnv): boolean {
  const auth = request.headers.get("Authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return !!env.ADMIN_SECRET && token === env.ADMIN_SECRET;
}

function normalize(email: string): string {
  return email.trim().toLowerCase();
}

async function readList(env: AdminEnv): Promise<string[]> {
  const raw = await env.TIKKE_SETTINGS.get(BLOCKED_KV_KEY);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

async function writeList(env: AdminEnv, list: string[]): Promise<void> {
  await env.TIKKE_SETTINGS.put(BLOCKED_KV_KEY, JSON.stringify(list));
}

// vip 와 달리 공개 check 엔드포인트를 두지 않는다 —
// 특정 이메일의 차단 여부가 공개되면 차단 대상이 우회 계정 생성을 즉시 확인할 수 있다.
export async function handleBlocked(request: Request, env: AdminEnv): Promise<Response> {
  const path = new URL(request.url).pathname;

  if (!checkAdmin(request, env)) return errorResponse("Forbidden", 403);

  // GET /blocked/list → {emails: [...]}  (KV 관리분만. 코드 하드코딩분은 포함 안 됨)
  if (request.method === "GET" && path === "/blocked/list") {
    return jsonResponse({ emails: await readList(env) });
  }

  // POST /blocked body {email} → 차단 추가
  if (request.method === "POST" && path === "/blocked") {
    const body = await request.json<{ email?: string }>();
    if (!body.email?.trim()) return errorResponse("email 필수", 400);
    const email = normalize(body.email);
    const list = await readList(env);
    if (!list.includes(email)) list.push(email);
    await writeList(env, list);
    return jsonResponse({ ok: true, emails: list });
  }

  // DELETE /blocked body {email} → 차단 해제
  if (request.method === "DELETE" && path === "/blocked") {
    const body = await request.json<{ email?: string }>();
    if (!body.email?.trim()) return errorResponse("email 필수", 400);
    const email = normalize(body.email);
    const list = (await readList(env)).filter((e) => e !== email);
    await writeList(env, list);
    return jsonResponse({ ok: true, emails: list });
  }

  return new Response(null, { status: 405, headers: CORS_HEADERS });
}
