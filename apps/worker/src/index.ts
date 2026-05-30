import { CORS_HEADERS, jsonResponse, errorResponse } from "./lib/cors";
import { handleHealth } from "./routes/health";
import { handleMe } from "./routes/me";
import { handleSettings } from "./routes/settings";
import { handleContent } from "./routes/content";
import { handleOverlayRooms } from "./routes/overlay";
import { handleEventsIngest } from "./routes/events";
import { handleDownload } from "./routes/download";
import { handleLeagueCutoffs } from "./routes/cutoffs";
import { handleCutoffCoverage } from "./routes/coverage";
import { handleTTS } from "./routes/tts";
import { handleAnnouncement } from "./routes/announcement";
import { handleSounds } from "./routes/sounds";
import { handleVip } from "./routes/vip";
import { runRankCron, updateActiveRoom } from "./lib/rank-cron";
import { handleVoices } from "./routes/voices";
import type { Env } from "./lib/auth";

export { OverlayRoom } from "./durable/OverlayRoom";

export default {
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runRankCron(env));
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // IP 차단
    const clientIp = request.headers.get("CF-Connecting-IP") ?? "";
    const origin = request.headers.get("origin") ?? "";
    const BLOCKED_IPS = ["221.165.109.119", "108.160.130.241"];
    if (BLOCKED_IPS.includes(clientIp) || origin.startsWith("http://localhost:8788")) {
      return new Response("403 Forbidden", { status: 403 });
    }

    // CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === "/health") return handleHealth(request, env);
      if (path === "/download") return handleDownload();
      if (path === "/league/cutoffs") return handleLeagueCutoffs();
      if (path === "/league/coverage") return handleCutoffCoverage(url);
      if (path === "/me") return handleMe(request, env);
      if (path === "/settings") return handleSettings(request, env);
      if (path === "/content") return handleContent(request, env);
      if (path.startsWith("/overlay/rooms")) return handleOverlayRooms(request, env);

      // Serve overlay HTML: /overlay/{type}?room={roomId}
      // /overlay/chat?room=KEY → assets /overlay/chat.html?room=KEY
      if (path === "/overlay" || path.startsWith("/overlay/")) {
        const segment = path.replace(/^\/overlay\/?/, "") || "chat";
        if (/^[a-z][a-z0-9-]*$/.test(segment)) {
          const assetUrl = new URL(request.url);
          assetUrl.pathname = `/overlay/${segment}.html`;
          const assetReq = new Request(assetUrl.toString(), {
            method: "GET",
            headers: { "Accept": "text/html" },
          });
          const res = await env.ASSETS.fetch(assetReq);
          if (res.status === 200) {
            return new Response(res.body, {
              status: 200,
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-cache, no-store, must-revalidate",
                "Access-Control-Allow-Origin": "*",
              },
            });
          }
        }
      }

      if (path === "/events/ingest") return handleEventsIngest(request, env);
      if (path === "/api/tts") return handleTTS(request, env);
      if (path === "/announcement") return handleAnnouncement(request, env);
      if (path === "/sounds/index" || path === "/sounds/search" || path === "/sounds/play") {
        return handleSounds(request, ctx);
      }
      if (path === "/vip" || path === "/vip/check" || path === "/vip/list") {
        return handleVip(request, env);
      }

      if (path.startsWith("/voices")) {
        return handleVoices(request, env);
      }

      // 관리자 수동 랭킹 수집 트리거
      if (path === "/admin/rank/collect" && request.method === "POST") {
        const secret = request.headers.get("x-admin-secret");
        if (!secret || secret !== env.ADMIN_SECRET) {
          return errorResponse("Forbidden", 403);
        }
        ctx.waitUntil(runRankCron(env));
        return jsonResponse({ ok: true, message: "rank cron triggered" });
      }

      // 데스크탑 연결 시 활성 room 업데이트
      if (path === "/admin/rank/update-room" && request.method === "POST") {
        const secret = request.headers.get("x-admin-secret");
        if (!secret || secret !== env.ADMIN_SECRET) {
          return errorResponse("Forbidden", 403);
        }
        const body = await request.json<{ roomId?: string; anchorId?: string }>();
        if (!body.roomId || !body.anchorId) {
          return errorResponse("roomId and anchorId required", 400);
        }
        await updateActiveRoom(env, body.roomId, body.anchorId);
        return jsonResponse({ ok: true });
      }

      return errorResponse("Not Found", 404);
    } catch (err) {
      console.error("[worker] Unhandled error:", err);
      return jsonResponse({ error: "Internal Server Error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
