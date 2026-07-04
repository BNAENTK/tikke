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
import { handleClovaTTS, handleTypecastTTS, handleTypecastVoices } from "./routes/tts-premium";
import { handleGiphySearch } from "./routes/giphy";
import { handleAnnouncement } from "./routes/announcement";
import { handleSounds } from "./routes/sounds";
import { handleVip } from "./routes/vip";
import { runRankCron, runCutoffCron, fetchClassRankRaw, registerRoom, updateActiveRoom } from "./lib/rank-cron";
import { handleVoices } from "./routes/voices";
import { sendDiscordAlert } from "./lib/discord";
import type { Env } from "./lib/auth";

export { OverlayRoom } from "./durable/OverlayRoom";

export default {
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (event.cron === "*/30 * * * *") {
      ctx.waitUntil(runCutoffCron(env));
      // 외부 미러(league-mirror-sync) 비활성: tikdo가 compare API를 로그인 전용으로 막아(401) 무인증
      // fetch 불가. 자체 수집(source=tikke)이 컷오프를 커버. 복구하려면 tikdo 로그인 자동화 필요.
    } else {
      ctx.waitUntil(runRankCron(env));
    }
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const clientIp = request.headers.get("CF-Connecting-IP") ?? "";
    const origin = request.headers.get("origin") ?? "";
    const cf = request.cf as { asn?: number } | undefined;
    const asn = cf?.asn ?? 0;

    // 수동 차단 IP
    const BLOCKED_IPS = ["108.160.130.241", "124.51.158.9"];

    // 알려진 VPS/데이터센터 ASN (실제 사용자는 여기서 안 옴)
    const BLOCKED_ASNS = [
      20473,  // Vultr
      14061,  // DigitalOcean
      63949,  // Linode/Akamai
      24940,  // Hetzner
      51167,  // Contabo
      9009,   // M247
    ];

    const isBlockedIp = BLOCKED_IPS.includes(clientIp);
    const isBlockedAsn = BLOCKED_ASNS.includes(asn);

    if (isBlockedIp || isBlockedAsn || origin.startsWith("http://localhost:8788")) {
      if ((isBlockedIp || isBlockedAsn) && env.DISCORD_WEBHOOK_SECURITY && env.TIKKE_SETTINGS) {
        const cfMeta = request.cf as Record<string, unknown> | undefined;
        const alertKey = `discord_alerted:${clientIp}`;
        const webhook = env.DISCORD_WEBHOOK_SECURITY;
        ctx.waitUntil((async () => {
          const alreadyAlerted = await env.TIKKE_SETTINGS.get(alertKey);
          if (!alreadyAlerted) {
            await env.TIKKE_SETTINGS.put(alertKey, "1", { expirationTtl: 3600 });
            await sendDiscordAlert(webhook, {
              type: "BLOCKED",
              ip: clientIp,
              country: String(cfMeta?.country ?? "?"),
              asn,
              asOrg: String(cfMeta?.asOrganization ?? "?"),
              url: request.url,
            });
          }
        })());
      }
      return new Response("403 Forbidden", { status: 403 });
    }

    // 속도 제한: 분당 120회 초과 시 1시간 자동 차단
    // 브로드캐스트 경로는 room key가 암묵적 인증 — 선물/채팅마다 호출되므로 제외
    const skipRateLimit = /^\/overlay\/rooms\/[a-z0-9]{8,16}\/broadcast$/.test(new URL(request.url).pathname);
    if (!skipRateLimit && clientIp && env.TIKKE_SETTINGS) {
      const minuteBucket = Math.floor(Date.now() / 60000);
      const rateKey = `ratelimit:${clientIp}:${minuteBucket}`;
      const blockKey = `blocked:${clientIp}`;

      const [blocked, countStr] = await Promise.all([
        env.TIKKE_SETTINGS.get(blockKey),
        env.TIKKE_SETTINGS.get(rateKey),
      ]);

      if (blocked) {
        return new Response("403 Forbidden", { status: 403 });
      }

      const count = parseInt(countStr ?? "0") + 1;
      if (count > 120) {
        ctx.waitUntil(env.TIKKE_SETTINGS.put(blockKey, "1", { expirationTtl: 3600 }));
        if (env.DISCORD_WEBHOOK_SECURITY) {
          const cfMeta = request.cf as Record<string, unknown> | undefined;
          const webhook = env.DISCORD_WEBHOOK_SECURITY;
          ctx.waitUntil(sendDiscordAlert(webhook, {
            type: "RATE_LIMITED",
            ip: clientIp,
            country: String(cfMeta?.country ?? "?"),
            asn,
            asOrg: String(cfMeta?.asOrganization ?? "?"),
            url: request.url,
          }));
        }
        return new Response("429 Too Many Requests", { status: 429 });
      }
      ctx.waitUntil(env.TIKKE_SETTINGS.put(rateKey, String(count), { expirationTtl: 120 }));
    }

    // 요청 로그 R2 저장 (비동기, 응답 지연 없음)
    if (env.TIKKE_LOGS) {
      const cf = request.cf as Record<string, unknown> | undefined;
      const logEntry = {
        ts: new Date().toISOString(),
        ip: clientIp,
        country: request.headers.get("CF-IPCountry") ?? "",
        asn: cf?.asn ?? 0,
        asOrg: cf?.asOrganization ?? "",
        city: cf?.city ?? "",
        method: request.method,
        url: request.url,
        origin,
        ua: request.headers.get("user-agent") ?? "",
      };
      const now = new Date();
      const key = `logs/${now.toISOString().slice(0,10)}/${now.getUTCHours().toString().padStart(2,"0")}/${now.getTime()}-${clientIp.replace(/[:/]/g,"_")}.json`;
      ctx.waitUntil(env.TIKKE_LOGS.put(key, JSON.stringify(logEntry)));
    }

    // CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+/g, "/");

    try {
      if (path === "/health") return handleHealth(request, env);

      if (path === "/ping") {
        if (env.DISCORD_WEBHOOK && env.TIKKE_SETTINGS) {
          const cfMeta = request.cf as Record<string, unknown> | undefined;
          const webhook = env.DISCORD_WEBHOOK;
          ctx.waitUntil((async () => {
            const token = request.headers.get("Authorization")?.replace("Bearer ", "");
            let email = "";
            let userId = clientIp;
            let name = "";
            if (token) {
              try {
                const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
                const jsonStr = new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0)));
                const payload = JSON.parse(jsonStr);
                email = payload.email ?? "";
                userId = payload.sub ?? clientIp;
                name = payload.user_metadata?.full_name ?? payload.user_metadata?.name ?? "";
              } catch {}
            }
            // 앱에서 연결한 틱톡 아이디(헤더). 미연결이면 빈 문자열.
            const tiktokId = request.headers.get("X-Tikke-Tiktok-Id") ?? "";
            const country = String(cfMeta?.country ?? "?");
            // 구글 로그인(틱톡 미연결)과 틱톡 연결을 type·dedup 키 모두 분리.
            // 같은 prefix를 쓰면 로그인 알림이 먼저 키를 점유해 틱톡 알림을 묻어버림(누락 원인).
            if (tiktokId) {
              // 틱톡 연결 — userId+tiktokId별 dedup(새 틱톡 계정 연결 시 별도 알림). 30분.
              const alertKey = `tiktok_connected:${userId}:${tiktokId}`;
              const alreadyAlerted = await env.TIKKE_SETTINGS.get(alertKey);
              if (!alreadyAlerted) {
                await env.TIKKE_SETTINGS.put(alertKey, "1", { expirationTtl: 1800 });
                await sendDiscordAlert(webhook, {
                  type: "TIKTOK_CONNECTED",
                  email,
                  name: name || undefined,
                  userId,
                  tiktokId,
                  ip: clientIp,
                  country,
                });
              }
            } else {
              // 구글 로그인 — userId별 dedup. 1시간.
              const alertKey = `login:${userId}`;
              const alreadyAlerted = await env.TIKKE_SETTINGS.get(alertKey);
              if (!alreadyAlerted) {
                await env.TIKKE_SETTINGS.put(alertKey, "1", { expirationTtl: 3600 });
                await sendDiscordAlert(webhook, {
                  type: "LOGIN",
                  email,
                  name: name || undefined,
                  userId,
                  ip: clientIp,
                  country,
                });
              }
            }
          })());
        }
        return new Response("ok");
      }
      if (path === "/download") return handleDownload();
      if (path === "/league/cutoffs") return handleLeagueCutoffs();
      if (path === "/league/coverage") return handleCutoffCoverage(url);
      if (path === "/league/report-room" && request.method === "POST") {
        try {
          const body = await request.json() as { class_type?: number; room_id?: string; anchor_id?: string };
          const { class_type, room_id, anchor_id } = body;
          if (typeof class_type !== "number" || !room_id || !anchor_id)
            return new Response("bad request", { status: 400, headers: CORS_HEADERS });
          ctx.waitUntil(registerRoom(env, class_type, room_id, anchor_id));
          return new Response("ok", { headers: CORS_HEADERS });
        } catch { return new Response("error", { status: 500, headers: CORS_HEADERS }); }
      }
      if (path === "/league/cutoff-test") {
        const secret = request.headers.get("Authorization");
        if (!env.ADMIN_SECRET || secret !== `Bearer ${env.ADMIN_SECRET}`) return new Response("403", { status: 403 });
        const stripBom = (s: string) => s.replace(/^﻿/, "");
        const sessionId = stripBom(env.TIKTOK_SESSION_ID ?? "");
        const stored = await env.TIKKE_SETTINGS.get("rank:active_room");
        let activeRoom: { roomId?: string; anchorId?: string } | null = null;
        try { if (stored) activeRoom = JSON.parse(stored); } catch { activeRoom = null; } // KV 손상 방어
        const roomId = activeRoom?.roomId || env.TIKTOK_ROOM_ID;
        const anchorId = activeRoom?.anchorId || env.TIKTOK_ANCHOR_ID;
        // raw TikTok 응답 전체 반환 (파싱 없이)
        try {
          // @ts-ignore
          const { createHash } = await import("node:crypto");
          const body = new URLSearchParams({ room_id: roomId ?? "", rank_type: "16", anchor_id: anchorId ?? "", gap_interval: "0" }).toString();
          const ssStub = createHash("md5").update(body).digest("hex");
          const khronos = Math.floor(Date.now() / 1000).toString();
          const urlParams = new URLSearchParams({ aid:"8311",app_name:"tiktok_live_studio",device_id:"7554000689589044756",install_id:"7554001404097169173",channel:"studio",version_code:"1.27.0",device_platform:"windows",timezone_name:"Asia/Seoul",language:"ko-KR",app_language:"ko-KR",webcast_language:"ko-KR",priority_region:"kr",webcast_sdk_version:"1270",live_mode:"6" }).toString();
          const ttUrl = `https://webcast22-normal-c-alisg.tiktokv.com/webcast/ranklist/list/v2/?${urlParams}`;
          const ttRes = await fetch(ttUrl, {
            method: "POST",
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36",
              "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
              Accept: "application/json, text/plain, */*",
              Cookie: `sessionid=${sessionId}; sessionid_ss=${sessionId}; sid_tt=${sessionId}; store-idc=alisg; store-country-code=kr; tt-target-idc=alisg`,
              "x-ss-stub": ssStub, "x-khronos": khronos, "x-tt-store-region": "kr",
            },
            body,
          });
          const raw = await ttRes.text();
          return new Response(JSON.stringify({ http_status: ttRes.status, roomId, anchorId, session_len: sessionId.length, raw: JSON.parse(raw) }, null, 2), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
        } catch (e) {
          return new Response(JSON.stringify({ error: String(e) }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
        }
      }
      if (path === "/me") return handleMe(request, env, ctx);
      if (path === "/settings") return handleSettings(request, env, ctx);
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
      if (path === "/api/tts/clova") return handleClovaTTS(request, env);
      if (path === "/api/tts/typecast") return handleTypecastTTS(request, env);
      if (path === "/api/tts/typecast/voices") return handleTypecastVoices(request, env);
      if (path === "/api/giphy/search") return handleGiphySearch(request, env);
      if (path === "/api/giphy/_diag") {
        // 임시 진단 — 여러 타입/엔드포인트 조합 실제 status 반환 (키값 노출 X)
        if (!env.GIPHY_API_KEY) return new Response(JSON.stringify({ configured: false }), { headers: { "Content-Type": "application/json" } });
        const k = env.GIPHY_API_KEY;
        const combos: Record<string, string> = {
          gifs_trending: `https://api.giphy.com/v1/gifs/trending?api_key=${k}&limit=1&rating=pg-13`,
          gifs_search_ko: `https://api.giphy.com/v1/gifs/search?api_key=${k}&q=cat&limit=1&offset=0&rating=pg-13&lang=ko`,
          stickers_trending: `https://api.giphy.com/v1/stickers/trending?api_key=${k}&limit=1&rating=pg-13`,
          clips_trending: `https://api.giphy.com/v1/clips/trending?api_key=${k}&limit=1&rating=pg-13`,
          clips_search: `https://api.giphy.com/v1/clips/search?api_key=${k}&q=cat&limit=1&rating=pg-13&lang=ko`,
        };
        const out: Record<string, unknown> = { keyLen: k.length };
        for (const [name, u] of Object.entries(combos)) {
          try { const r = await fetch(u); const b = r.ok ? "" : (await r.text().catch(() => "")).slice(0, 150); out[name] = { status: r.status, ok: r.ok, err: b }; }
          catch (e) { out[name] = { fetchErr: e instanceof Error ? e.message : String(e) }; }
        }
        return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json" } });
      }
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
