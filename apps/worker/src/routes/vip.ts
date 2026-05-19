// VIP 이메일 관리 — GET check/list, POST/DELETE: ADMIN_SECRET 인증 전용
import { CORS_HEADERS, jsonResponse, errorResponse } from "../lib/cors";
import type { Env } from "../lib/auth";

const KV_KEY = "vipEmails";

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
  const raw = await env.TIKKE_SETTINGS.get(KV_KEY);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

async function writeList(env: AdminEnv, list: string[]): Promise<void> {
  await env.TIKKE_SETTINGS.put(KV_KEY, JSON.stringify(list));
}

export async function handleVip(request: Request, env: AdminEnv): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  // GET /vip/check?email=X → {vip: bool} (public, single-email lookup)
  if (request.method === "GET" && path === "/vip/check") {
    const email = url.searchParams.get("email");
    if (!email) return errorResponse("missing email", 400);
    const list = await readList(env);
    return jsonResponse({ vip: list.includes(normalize(email)) });
  }

  // GET /vip/list → {emails: [...]} (admin only)
  if (request.method === "GET" && path === "/vip/list") {
    if (!checkAdmin(request, env)) return errorResponse("Forbidden", 403);
    const list = await readList(env);
    return jsonResponse({ emails: list });
  }

  // POST /vip body {email} → add (admin only)
  if (request.method === "POST" && path === "/vip") {
    if (!checkAdmin(request, env)) return errorResponse("Forbidden", 403);
    const body = await request.json<{ email?: string }>();
    if (!body.email?.trim()) return errorResponse("email 필수", 400);
    const email = normalize(body.email);
    const list = await readList(env);
    if (!list.includes(email)) list.push(email);
    await writeList(env, list);
    return jsonResponse({ ok: true, emails: list });
  }

  // DELETE /vip body {email} → remove (admin only)
  if (request.method === "DELETE" && path === "/vip") {
    if (!checkAdmin(request, env)) return errorResponse("Forbidden", 403);
    const body = await request.json<{ email?: string }>();
    if (!body.email?.trim()) return errorResponse("email 필수", 400);
    const email = normalize(body.email);
    const list = (await readList(env)).filter((e) => e !== email);
    await writeList(env, list);
    return jsonResponse({ ok: true, emails: list });
  }

  return new Response(null, { status: 405, headers: CORS_HEADERS });
}
