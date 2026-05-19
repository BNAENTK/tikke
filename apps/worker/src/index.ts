import { CORS_HEADERS, jsonResponse, errorResponse } from "./lib/cors";
import { handleHealth } from "./routes/health";
import { handleMe } from "./routes/me";
import { handleSettings } from "./routes/settings";
import { handleOverlayRooms } from "./routes/overlay";
import { handleEventsIngest } from "./routes/events";
import { handleDownload } from "./routes/download";
import { handleLeagueCutoffs } from "./routes/cutoffs";
import { handleTTS } from "./routes/tts";
import { handleAnnouncement } from "./routes/announcement";
import { handleSounds } from "./routes/sounds";
import { handleVip } from "./routes/vip";
import type { Env } from "./lib/auth";

export { OverlayRoom } from "./durable/OverlayRoom";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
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
      if (path === "/me") return handleMe(request, env);
      if (path === "/settings") return handleSettings(request, env);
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

      return errorResponse("Not Found", 404);
    } catch (err) {
      console.error("[worker] Unhandled error:", err);
      return jsonResponse({ error: "Internal Server Error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
