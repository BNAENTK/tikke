// 사이트 콘텐츠를 KV에 저장/조회하는 라우트 (어드민 수정용 — 코드 배포와 분리되어 덮어쓰기 방지)
import { jsonResponse, errorResponse, CORS_HEADERS } from "../lib/cors";
import type { Env } from "../lib/auth";

const CONTENT_KEY = "site:content";

export async function handleContent(request: Request, env: Env): Promise<Response> {
  // 공개 조회 — 사이트가 런타임에 읽음
  if (request.method === "GET") {
    const raw = await env.TIKKE_SETTINGS.get(CONTENT_KEY);
    return new Response(raw ?? "{}", {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=30",
      },
    });
  }

  // 저장 — 어드민만 (ADMIN_SECRET). 코드 배포는 KV를 못 건드리므로 영구 보존됨
  if (request.method === "PUT" || request.method === "POST") {
    const secret = request.headers.get("x-admin-secret");
    if (!secret || secret !== env.ADMIN_SECRET) {
      return errorResponse("Forbidden", 403);
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse("Invalid JSON", 400);
    }
    await env.TIKKE_SETTINGS.put(CONTENT_KEY, JSON.stringify(body));
    return jsonResponse({ ok: true });
  }

  return errorResponse("Method Not Allowed", 405);
}
