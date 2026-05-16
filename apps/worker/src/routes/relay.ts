// 클라우드 릴레이 API — TikTok LIVE Studio 호환 오버레이용
// POST /api/relay/rooms   → roomId + writerToken 생성
// POST /api/relay/publish → 이벤트 broadcast (writerToken 인증)
// GET  /api/relay/rooms/{roomId}/ws → WebSocket 오버레이 연결 (기존 DO 경유)
import { jsonResponse, errorResponse, CORS_HEADERS } from "../lib/cors";
import type { Env } from "../lib/auth";

// ── 헬퍼 ─────────────────────────────────────────────────────────────────────

function generateRoomId(): string {
  // 12자 영소문자+숫자 — 기존 OverlayRoom과 동일 형식
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

function generateWriterToken(): string {
  // 64자 hex — crypto.randomUUID 두 개 합성
  const a = crypto.randomUUID().replace(/-/g, "");
  const b = crypto.randomUUID().replace(/-/g, "");
  return a + b;
}

function getDOStub(env: Env, roomId: string): DurableObjectStub {
  return env.TIKKE_OVERLAY.get(env.TIKKE_OVERLAY.idFromName(roomId));
}

// writerToken → { roomId, createdAt } KV 키
function tokenKey(token: string): string {
  return `wt:${token}`;
}

// ── 핸들러 ───────────────────────────────────────────────────────────────────

export async function handleRelay(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname; // /api/relay/...
  const parts = path.split("/").filter(Boolean); // ["api", "relay", ...]

  // ── POST /api/relay/rooms — roomId + writerToken 생성 ─────────────────────
  // 앱이 최초 실행 시 호출. 반환된 writerToken은 앱 내부에만 저장.
  if (parts.length === 3 && parts[2] === "rooms" && request.method === "POST") {
    // 기존 토큰 재등록도 허용 (body에 existingRoomId + existingToken 포함 가능)
    let body: { roomId?: string; writerToken?: string } = {};
    try { body = await request.json<typeof body>(); } catch {}

    const roomId      = body.roomId      ?? generateRoomId();
    const writerToken = body.writerToken ?? generateWriterToken();

    // KV에 저장: wt:{token} → { roomId, createdAt }
    await env.TIKKE_RELAY_TOKENS.put(
      tokenKey(writerToken),
      JSON.stringify({ roomId, createdAt: Date.now() }),
    );

    // DO 초기화 (없으면 생성됨)
    const stub = getDOStub(env, roomId);
    try {
      await stub.fetch(new Request("https://internal/init", {
        method: "POST",
        body: JSON.stringify({ userId: "app", config: {} }),
        headers: { "Content-Type": "application/json" },
      }));
    } catch { /* 이미 존재하면 무시 */ }

    return jsonResponse({
      roomId,
      writerToken,  // 앱이 저장. 절대 오버레이 URL에 포함 금지.
      wsUrl: `wss://tikke-worker.logoros11.workers.dev/overlay/rooms/${roomId}/ws`,
      overlayBaseUrl: `https://tikke-web.pages.dev/overlay`,
    });
  }

  // ── POST /api/relay/publish — 이벤트 broadcast ────────────────────────────
  // Authorization: Bearer {writerToken}
  if (parts.length === 3 && parts[2] === "publish" && request.method === "POST") {
    const auth = request.headers.get("Authorization");
    const token = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : null;

    if (!token) {
      return new Response(JSON.stringify({ error: "writerToken required" }), {
        status: 401, headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      });
    }

    // KV에서 roomId 조회
    const stored = await env.TIKKE_RELAY_TOKENS.get(tokenKey(token));
    if (!stored) {
      return new Response(JSON.stringify({ error: "Invalid writerToken" }), {
        status: 403, headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      });
    }

    const { roomId } = JSON.parse(stored) as { roomId: string };

    // body: { type, payload } 또는 { events: [...] }
    let body: { type?: string; payload?: unknown; events?: unknown[] } = {};
    try { body = await request.json<typeof body>(); } catch {}

    const events: unknown[] = body.events ?? [{ type: body.type, payload: body.payload, timestamp: Date.now() }];

    // DO broadcast
    const stub = getDOStub(env, roomId);
    const res = await stub.fetch(new Request("https://internal/broadcast", {
      method: "POST",
      body: JSON.stringify({ events }),
      headers: { "Content-Type": "application/json" },
    }));

    const result = await res.json<{ sent: number }>();
    return jsonResponse({ ok: true, roomId, sent: result.sent });
  }

  // ── GET /api/relay/rooms/{roomId}/info — 방 상태 조회 ────────────────────
  // 앱에서 현재 연결된 오버레이 수 확인용
  if (parts.length === 5 && parts[2] === "rooms" && parts[4] === "info") {
    const auth = request.headers.get("Authorization");
    const token = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : null;
    if (!token) return errorResponse("writerToken required", 401);

    const stored = await env.TIKKE_RELAY_TOKENS.get(tokenKey(token));
    if (!stored) return errorResponse("Invalid writerToken", 403);

    const { roomId } = JSON.parse(stored) as { roomId: string };
    if (roomId !== parts[3]) return errorResponse("roomId mismatch", 403);

    const stub = getDOStub(env, roomId);
    const res = await stub.fetch(new Request("https://internal/info"));
    const data = await res.json<unknown>();
    return jsonResponse(data);
  }

  // ── DELETE /api/relay/rooms — 토큰 폐기 ─────────────────────────────────
  if (parts.length === 3 && parts[2] === "rooms" && request.method === "DELETE") {
    const auth = request.headers.get("Authorization");
    const token = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : null;
    if (!token) return errorResponse("writerToken required", 401);

    await env.TIKKE_RELAY_TOKENS.delete(tokenKey(token));
    return jsonResponse({ ok: true });
  }

  return errorResponse("Not Found", 404);
}
