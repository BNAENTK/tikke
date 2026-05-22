// Tikketone 보이스 API — 업로드/조회/상태 업데이트
import { jsonResponse, errorResponse, CORS_HEADERS } from "../lib/cors";
import type { Env } from "../lib/auth";

const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

const sbHeaders = {
  "apikey": SB_KEY,
  "Authorization": `Bearer ${SB_KEY}`,
  "Content-Type": "application/json",
};

async function sbFetch(path: string, options: RequestInit = {}): Promise<Response> {
  return fetch(`${SB_URL}${path}`, {
    ...options,
    headers: { ...sbHeaders, ...(options.headers as Record<string, string> ?? {}) },
  });
}

export async function handleVoices(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  // GET /voices/list?user_id=xxx
  if (path === "/voices/list" && request.method === "GET") {
    const userId = url.searchParams.get("user_id");
    if (!userId) return errorResponse("user_id required", 400);

    const res = await sbFetch(
      `/rest/v1/tikketone_voices?user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=50`
    );
    if (!res.ok) return errorResponse("DB error", 500);
    return jsonResponse(await res.json());
  }

  // POST /voices/create — 새 보이스 레코드 생성
  if (path === "/voices/create" && request.method === "POST") {
    const body = await request.json<{ user_id: string; name: string; engine: string }>();
    if (!body.user_id || !body.name) return errorResponse("user_id, name required", 400);

    const res = await sbFetch("/rest/v1/tikketone_voices", {
      method: "POST",
      headers: { "Prefer": "return=representation" },
      body: JSON.stringify({
        user_id: body.user_id,
        name: body.name,
        engine: body.engine ?? "tikketone",
        status: "pending",
      }),
    });
    if (!res.ok) return errorResponse("DB error", 500);
    const rows = await res.json() as unknown[];
    return jsonResponse(rows[0] ?? {});
  }

  // PUT /voices/status — 상태 업데이트 (processing→ready)
  if (path === "/voices/status" && request.method === "PUT") {
    const body = await request.json<{
      id: string;
      status: string;
      embedding_r2_key?: string;
      audio_r2_key?: string;
      size_bytes?: number;
      error_message?: string;
    }>();
    if (!body.id || !body.status) return errorResponse("id, status required", 400);

    const update: Record<string, unknown> = {
      status: body.status,
      updated_at: new Date().toISOString(),
    };
    if (body.embedding_r2_key) update.embedding_r2_key = body.embedding_r2_key;
    if (body.audio_r2_key) update.audio_r2_key = body.audio_r2_key;
    if (body.size_bytes) update.size_bytes = body.size_bytes;
    if (body.error_message) update.error_message = body.error_message;

    const res = await sbFetch(`/rest/v1/tikketone_voices?id=eq.${encodeURIComponent(body.id)}`, {
      method: "PATCH",
      body: JSON.stringify(update),
    });
    if (!res.ok) return errorResponse("DB error", 500);
    return jsonResponse({ ok: true });
  }

  // DELETE /voices/:id
  if (path.startsWith("/voices/") && request.method === "DELETE") {
    const id = path.split("/voices/")[1];
    if (!id) return errorResponse("id required", 400);

    await sbFetch(`/rest/v1/tikketone_voices?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    return jsonResponse({ ok: true });
  }

  // POST /voices/upload-url — Supabase Storage 업로드 URL 생성
  if (path === "/voices/upload-url" && request.method === "POST") {
    const body = await request.json<{ voice_id: string; user_id: string; filename: string }>();
    if (!body.voice_id || !body.user_id) return errorResponse("voice_id, user_id required", 400);

    const storageKey = `${body.user_id}/${body.voice_id}/audio.wav`;
    // Supabase Storage signed upload URL
    const res = await fetch(`${SB_URL}/storage/v1/object/sign/tikketone-voices/${storageKey}`, {
      method: "POST",
      headers: { ...sbHeaders, "x-upsert": "true" },
      body: JSON.stringify({ expiresIn: 300 }),
    });
    if (!res.ok) {
      const err = await res.text();
      return errorResponse(`Storage error: ${err}`, 500);
    }
    const data = await res.json() as { signedURL?: string };
    return jsonResponse({
      uploadUrl: `${SB_URL}/storage/v1${data.signedURL}`,
      storageKey,
    });
  }

  // POST /voices/embedding-upload — 임베딩 업로드 완료 처리
  if (path === "/voices/embedding-upload" && request.method === "POST") {
    const body = await request.json<{
      voice_id: string;
      user_id: string;
      embedding_b64: string;
      name: string;
    }>();
    if (!body.voice_id || !body.embedding_b64) return errorResponse("voice_id, embedding_b64 required", 400);

    const storageKey = `${body.user_id}/${body.voice_id}/embedding.bin`;
    const embeddingBytes = Uint8Array.from(atob(body.embedding_b64), (c) => c.charCodeAt(0));

    // Supabase Storage에 임베딩 업로드
    const uploadRes = await fetch(`${SB_URL}/storage/v1/object/tikketone-voices/${storageKey}`, {
      method: "POST",
      headers: {
        ...sbHeaders,
        "Content-Type": "application/octet-stream",
        "x-upsert": "true",
      },
      body: embeddingBytes,
    });
    if (!uploadRes.ok) return errorResponse("Embedding upload failed", 500);

    // DB 상태 업데이트
    await sbFetch(`/rest/v1/tikketone_voices?id=eq.${encodeURIComponent(body.voice_id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: "ready",
        embedding_r2_key: storageKey,
        size_bytes: embeddingBytes.length,
        updated_at: new Date().toISOString(),
      }),
    });

    return jsonResponse({ ok: true, storageKey });
  }

  // GET /voices/embedding/:voice_id?user_id=xxx — 임베딩 다운로드 URL
  if (path.startsWith("/voices/embedding/") && request.method === "GET") {
    const voiceId = path.split("/voices/embedding/")[1];
    const userId = url.searchParams.get("user_id");
    if (!voiceId || !userId) return errorResponse("voice_id, user_id required", 400);

    const storageKey = `${userId}/${voiceId}/embedding.bin`;
    const res = await fetch(`${SB_URL}/storage/v1/object/sign/tikketone-voices/${storageKey}`, {
      method: "POST",
      headers: sbHeaders,
      body: JSON.stringify({ expiresIn: 3600 }),
    });
    if (!res.ok) return errorResponse("Storage sign error", 500);
    const data = await res.json() as { signedURL?: string };
    return jsonResponse({ downloadUrl: `${SB_URL}/storage/v1${data.signedURL}` });
  }

  return errorResponse("Not Found", 404);
}
