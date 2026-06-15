// 공지사항 CRUD — GET: 공개, POST/DELETE: ADMIN_SECRET 인증 전용
import { CORS_HEADERS, jsonResponse, errorResponse } from "../lib/cors";
import type { Env } from "../lib/auth";

const KV_KEY = "announcement";

interface AdminEnv extends Env { ADMIN_SECRET?: string; }

function checkAdmin(request: Request, env: AdminEnv): boolean {
  const auth = request.headers.get("Authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return !!env.ADMIN_SECRET && token === env.ADMIN_SECRET;
}

export interface Announcement {
  id: string;        // 고유 ID (타임스탬프)
  title: string;
  message: string;
  createdAt: number; // ms
}

export async function handleAnnouncement(request: Request, env: AdminEnv): Promise<Response> {
  if (request.method === "GET") {
    const raw = await env.TIKKE_SETTINGS.get(KV_KEY);
    if (!raw) return jsonResponse({ announcement: null });
    let announcement: unknown = null;
    try { announcement = JSON.parse(raw); } catch { announcement = null; } // KV 손상 시 500 대신 null
    return jsonResponse({ announcement });
  }

  if (request.method === "DELETE") {
    if (!checkAdmin(request, env)) return errorResponse("Forbidden", 403);
    await env.TIKKE_SETTINGS.delete(KV_KEY);
    return jsonResponse({ ok: true });
  }

  if (request.method === "POST") {
    if (!checkAdmin(request, env)) return errorResponse("Forbidden - invalid admin secret", 403);

    const body = await request.json<{ title?: string; message?: string }>();
    if (!body.title?.trim() || !body.message?.trim()) return errorResponse("title, message 필수", 400);

    const ann: Announcement = {
      id: String(Date.now()),
      title: body.title.trim(),
      message: body.message.trim(),
      createdAt: Date.now(),
    };
    await env.TIKKE_SETTINGS.put(KV_KEY, JSON.stringify(ann));
    return jsonResponse({ ok: true, announcement: ann });
  }

  return new Response(null, { status: 405, headers: CORS_HEADERS });
}
