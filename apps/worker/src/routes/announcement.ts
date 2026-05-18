// 공지사항 CRUD — GET: 공개, POST: 관리자(ADMIN_EMAIL) 전용
import { CORS_HEADERS, jsonResponse, errorResponse } from "../lib/cors";
import { extractToken, verifyToken } from "../lib/auth";
import type { Env } from "../lib/auth";

const KV_KEY = "announcement";
const ADMIN_EMAIL = "logoros11@gmail.com";

export interface Announcement {
  id: string;        // 고유 ID (타임스탬프)
  title: string;
  message: string;
  createdAt: number; // ms
}

export async function handleAnnouncement(request: Request, env: Env): Promise<Response> {
  if (request.method === "GET") {
    const raw = await env.TIKKE_SETTINGS.get(KV_KEY);
    if (!raw) return jsonResponse({ announcement: null });
    return jsonResponse({ announcement: JSON.parse(raw) });
  }

  if (request.method === "DELETE") {
    const token = extractToken(request);
    if (!token) return errorResponse("Unauthorized", 401);
    const user = await verifyToken(token, env);
    if (!user || user.email !== ADMIN_EMAIL) return errorResponse("Forbidden", 403);
    await env.TIKKE_SETTINGS.delete(KV_KEY);
    return jsonResponse({ ok: true });
  }

  if (request.method === "POST") {
    const token = extractToken(request);
    if (!token) return errorResponse("Unauthorized", 401);
    const user = await verifyToken(token, env);
    if (!user || user.email !== ADMIN_EMAIL) return errorResponse("Forbidden", 403);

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
