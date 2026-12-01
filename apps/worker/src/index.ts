import { CORS_HEADERS, jsonResponse, errorResponse } from "./lib/cors";
import { handleHealth } from "./routes/health";
import { handleMe } from "./routes/me";
import { handleSettings } from "./routes/settings";
import { handleContent } from "./routes/content";
import { handleOverlayRooms } from "./routes/overlay";
import { handleGameRooms } from "./routes/game";
import { handleAnchorLeague } from "./routes/anchor";
import { handleWords } from "./routes/words";
import { handleEventsIngest } from "./routes/events";
import { handleDownload } from "./routes/download";
import { handleLeagueCutoffs, persistFinalSnapshot, handleCutoffSingle, handleCutoffHistory } from "./routes/cutoffs";
import { handleLeagueRankings } from "./routes/rankings";
import { handleCutoffCoverage } from "./routes/coverage";
import { handleTTS } from "./routes/tts";
import { handleClovaTTS, handleTypecastTTS, handleTypecastVoices } from "./routes/tts-premium";
import { handleGiphySearch } from "./routes/giphy";
import { handleAnnouncement } from "./routes/announcement";
import { handleSounds } from "./routes/sounds";
import { handleVip } from "./routes/vip";
import { handleBlocked } from "./routes/blocked";
import { handleYukkeUnlock, handleYukkeVersion, handleYukkeBlocks, handleYukkePassword } from "./routes/yukke";
import { adminGuard } from "./lib/try-limit";
import { handleShare } from "./routes/share";
import { runRankCron, runCutoffCron, fetchClassRankRaw, registerRoom, updateActiveRoom } from "./lib/rank-cron";
import { pruneLeagueCutoffs, pruneViewerCrm } from "./lib/cutoff-retention";
import { handleFlags, handleFlagsSet } from "./routes/flags";
import { runTheftWatch } from "./lib/theft-watch";
import { handleVoices } from "./routes/voices";
import { sendDiscordAlert } from "./lib/discord";
import { runDbWatch } from "./lib/db-watch";
import type { Env } from "./lib/auth";
// 이 파일엔 이미 하드코딩 IP 목록용 지역 변수 isBlockedIp 가 있어 이름이 겹친다 → 별칭으로 받는다.
import { isBlockedIp as isManuallyBlockedIp, isBlockedTiktokId, adminKey } from "./lib/auth";

export { OverlayRoom } from "./durable/OverlayRoom";
export { GameRoom } from "./durable/GameRoom";

/**
 * 접속 기록 저장(public.connect_logs). 차단 대상의 IP·틱톡 아이디를 나중에 조회하기 위한 것이다.
 * 예전엔 Discord 알림에만 남아서, 계정을 차단하려 할 때 그 사람 IP 를 우리 쪽에서 알 방법이 없었다.
 * 실패해도 접속 알림 흐름을 막지 않는다 — 기록은 부가 기능이고 알림이 본 기능이다.
 */
async function logConnect(
  env: Env,
  row: { userId: string; email: string; name: string; tiktokId: string; ip: string; country: string; platform: string },
): Promise<void> {
  const url = (env.SUPABASE_URL ?? "").replace(/^﻿/, "");
  const key = adminKey(env);
  if (!url || !key) return;
  try {
    // userId 는 토큰이 없으면 IP 가 들어온다(uuid 가 아니면 null 로 둔다 — 컬럼 타입이 uuid).
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.userId);
    await fetch(`${url}/rest/v1/connect_logs`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        user_id: isUuid ? row.userId : null,
        email: row.email || null,
        tiktok_id: row.tiktokId || null,
        ip: row.ip || null,
        country: row.country || null,
        platform: row.platform || null,
      }),
    });
  } catch { /* 기록 실패는 조용히 넘어간다 */ }
}

export default {
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // 마감 전용(KST 23:45~23:58)도 같은 수집을 돈다. 어제 최종은 자정 직전 값이어야 하는데
    // 5분 간격만으로는 마지막 측정이 23:50 을 넘기지 못하는 칸이 생긴다.
    // 2026-11-27 DB 장애 대응으로 리그/순위 수집을 중지했다(사용자 결정). 되살리려면 LEAGUE_COLLECTION_PAUSED 를 false 로.
    // 보존 정리·도용 감시·DB 감시·CRM 정리는 계속 돈다.
    const LEAGUE_COLLECTION_PAUSED = true;
    if (event.cron === "*/5 * * * *" || event.cron === "45,50,53,56,58,59 14 * * *") {
      // 마감 cron(KST 23:45~59)은 수집을 끝낸 뒤 그 산출물을 어제 최종으로 확정 저장한다.
      // persistFinalSnapshot 내부에 KST 23:55 + KV 하루 1회 가드가 있어 다른 실행에선 즉시 반환한다.
      // 클라우드 수집을 멈춰 둔 동안(PC 로컬 수집기가 수집)도 확정 저장은 돈다 — DB 에 쌓인 값으로 계산한다(2026-12-05).
      const collect = LEAGUE_COLLECTION_PAUSED ? Promise.resolve() : runCutoffCron(env);
      if (event.cron === "45,50,53,56,58,59 14 * * *") {
        ctx.waitUntil(collect.then(() => persistFinalSnapshot(env).then(() => undefined)));
      } else {
        ctx.waitUntil(collect);
      }
      // 5분마다 컷오프 수집(풀 폴링 + 라이브 앵커 부족 리그 자체 발견).
      // 보존 정책은 내부에 하루 1회 가드가 있어 매 run 호출해도 안전.
      ctx.waitUntil(pruneLeagueCutoffs(env).then(() => undefined));
      // 도용 감시 — 내부 12시간 가드가 있어 5분 cron에 얹어도 실제 실행은 하루 2회다
      ctx.waitUntil(runTheftWatch(env).then(() => undefined));
      // DB 이상 증가 감시 — 내부 하루 1회 가드. 버그로 표가 폭증하면 그날 잡는다.
      ctx.waitUntil(runDbWatch(env));
    } else {
      if (!LEAGUE_COLLECTION_PAUSED) ctx.waitUntil(runRankCron(env));
      ctx.waitUntil(pruneViewerCrm(env));
    }
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const clientIp = request.headers.get("CF-Connecting-IP") ?? "";
    const origin = request.headers.get("origin") ?? "";
    const cf = request.cf as { asn?: number } | undefined;
    const asn = cf?.asn ?? 0;

    // 수동 차단 IP
    const BLOCKED_IPS = ["108.160.130.241", "124.51.158.9", "61.78.146.106"];

    // 수동 차단 계정(Supabase user id) — 무단 사용. Supabase ban과 별개로 기존 access_token(만료 전)까지 즉시 거부.
    const BLOCKED_USER_IDS: string[] = [];
    let isBlockedUser = false;
    const _authHeader = request.headers.get("Authorization");
    if (_authHeader?.startsWith("Bearer ") && BLOCKED_USER_IDS.length > 0) {
      try {
        const b64 = _authHeader.slice(7).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        const sub = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))).sub;
        if (sub && BLOCKED_USER_IDS.includes(sub)) isBlockedUser = true;
      } catch { /* JWT 아님 — 무시 */ }
    }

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

    if (isBlockedIp || isBlockedAsn || isBlockedUser || origin.startsWith("http://localhost:8788")) {
      if ((isBlockedIp || isBlockedAsn || isBlockedUser) && env.DISCORD_WEBHOOK_SECURITY && env.TIKKE_SETTINGS) {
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
            }, env.TIKKE_SETTINGS);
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

      const [blocked, countStr, ipBanned] = await Promise.all([
        env.TIKKE_SETTINGS.get(blockKey),
        env.TIKKE_SETTINGS.get(rateKey),
        // 수동 IP 차단(영구). rate limiter 의 blocked:{ip} 와 키를 나눠 둔다 —
        // 같은 키를 쓰면 속도 제한이 1시간 TTL 로 덮어써서 영구 차단이 조용히 풀린다.
        isManuallyBlockedIp(clientIp, env),
      ]);
      if (ipBanned) {
        return new Response(JSON.stringify({ error: "반복적인 카피 시도로 차단되었습니다. 문의 사항 또는 이의제기는 카카오톡 오픈채팅으로 보내주세요. https://open.kakao.com/o/sbGTDIYh" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      }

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
          }, env.TIKKE_SETTINGS));
        }
        return new Response("429 Too Many Requests", { status: 429 });
      }
      // KV 는 같은 키에 초당 1회 넘게 쓰면 실패한다. 여기서 await 하면 그 실패가
      // 미처리 예외가 돼 정상 요청이 500 이 되고, 매 요청마다 KV 쓰기 지연도 붙는다.
      // KV 로는 어차피 원자적 카운팅이 안 되므로(읽기-증가-쓰기 경합) 응답 뒤 저장을 유지한다.
      // 정확한 제한이 필요하면 Durable Object 나 CF Rate Limiting 바인딩으로 옮긴다.
      ctx.waitUntil(env.TIKKE_SETTINGS.put(rateKey, String(count), { expirationTtl: 120 }).catch(() => {}));
    }

    // 요청 로그 R2 저장 (비동기, 응답 지연 없음)
    // 오버레이 broadcast/ws는 제외 — 앱 자체 고빈도 트래픽(월 수백만 건)이라 R2 Class A 과금 주범.
    // 같은 IP가 같은 URL로 반복될 뿐이라 의심 접속 추적 가치도 없음 (2026-07 청구 $9 원인).
    const reqPath = new URL(request.url).pathname.replace(/\/+/g, "/");
    const skipLog = /^\/overlay\/rooms\/[^/]+\/(broadcast|ws)$/.test(reqPath);
    if (env.TIKKE_LOGS && !skipLog) {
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

    // 관리자 비밀번호 대입 차단 — 라우트마다 흩어진 검사 앞에서 한 번에 센다(lib/try-limit.ts).
    const adminBlocked = await adminGuard(request, env, path, clientIp);
    if (adminBlocked) return adminBlocked;

    try {
      if (path === "/health") return handleHealth(request, env);

      if (path === "/ping") {
        // 차단된 틱톡 아이디면 여기서 끊는다 — presence(온라인 목록)와 접속 알림이 오염되지 않게.
        // 실제 기능 차단은 requireAuth 쪽이 담당한다(이메일을 바꿔도 방송 계정으로 걸린다).
        if (await isBlockedTiktokId(request.headers.get("X-Tikke-Tiktok-Id"), env)) {
          return new Response(JSON.stringify({ error: "반복적인 카피 시도로 차단되었습니다. 문의 사항 또는 이의제기는 카카오톡 오픈채팅으로 보내주세요. https://open.kakao.com/o/sbGTDIYh" }), {
            status: 403,
            headers: { "Content-Type": "application/json" },
          });
        }
        // 접속 알림 중복 억제 수명(초). 하트비트(5분)가 계속 연장하므로 **연결이 살아 있는 동안엔**
        // 만료되지 않는다. 곧 이 값은 "연결이 끊긴 뒤 얼마나 지나야 새 연결로 보는가"다.
        //
        // 6시간이었을 때 실제로 알림이 누락됐다. 앱을 켜 둔 사용자가 방송을 끄고 몇 시간 뒤 다시 켜도
        // 하트비트가 키를 계속 연장해 새 방송 연결이 통째로 조용했다(= "또 누락").
        // 하트비트 3회(15분)를 놓치면 만료 — 연결이 실제로 끊겼다는 뜻이다. presence TTL(12분)과 같은 근거.
        const CONNECT_ALERT_TTL = 900;   // 15분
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
            // yukke(유튜브)판 연결. 없으면 틱톡 — 기존 앱은 이 헤더를 안 보낸다.
            const platform = request.headers.get("X-Tikke-Platform") ?? "tiktok";
            const country = String(cfMeta?.country ?? "?");
            // 온라인 사용자 presence — 틱톡 연결 중인 앱이 5분 하트비트로 갱신.
            // TTL 12분 = 하트비트 2회 놓치면 자동 소멸(오프라인 처리). /admin/online이 조회.
            if (tiktokId) {
              await env.TIKKE_SETTINGS.put(
                `presence:${userId}`,
                JSON.stringify({ email, name, tiktokId, ip: clientIp, country, lastSeen: Date.now() }),
                { expirationTtl: 720 },
              );
            }
            // 하트비트는 presence 갱신만 — Discord 알림 로직 태우면 dedup 키 만료마다
            // 같은 연결에 알림이 반복 발사되므로 스킵.
            //
            // 다만 **dedup 키의 수명은 하트비트가 연장한다**(아래). 그러지 않으면
            // 앱을 계속 켜 둔 사용자도 키가 만료된 뒤 재연결이 한 번만 일어나면 알림이 다시 뜬다.
            // 실제로 방송 중 일시중지·WS 끊김으로 live-monitor 가 자동 재연결하므로,
            // 사용자는 아무것도 안 했는데 30분마다 알림이 반복됐다.
            if (request.headers.get("X-Tikke-Heartbeat") === "1") {
              if (tiktokId) {
                const k = `tiktok_connected:${userId}:${tiktokId}`;
                if (await env.TIKKE_SETTINGS.get(k)) {
                  await env.TIKKE_SETTINGS.put(k, "1", { expirationTtl: CONNECT_ALERT_TTL });
                } else {
                  // 키가 없는데 연결은 살아 있다 = **알림이 나가지 못한 연결**이다.
                  // 연결 시점 ping 이 유실됐거나(앱 재시작·네트워크 순단) 웹훅 전송이 실패해 키를 안 남긴 경우다.
                  // 예전엔 여기서 그냥 돌아가서, 그 연결은 끊길 때까지 영영 조용했다.
                  const sent = await sendDiscordAlert(webhook, {
                    type: "TIKTOK_CONNECTED",
                    platform, email, name: name || undefined,
                    userId, tiktokId, ip: clientIp, country,
                  }, env.TIKKE_SETTINGS);
                  if (sent) await env.TIKKE_SETTINGS.put(k, "1", { expirationTtl: CONNECT_ALERT_TTL });
                }
              }
              return;
            }
            // 접속 기록은 **알림 뒤에** 남긴다. 알림 앞에 두면 Supabase 왕복이 알림보다 먼저 걸려
            // waitUntil 이 잘릴 때 알림을 통째로 잃는다 — 기록은 부가 기능이고 알림이 본 기능이다.

            // 구글 로그인(틱톡 미연결)과 틱톡 연결을 type·dedup 키 모두 분리.
            // 같은 prefix를 쓰면 로그인 알림이 먼저 키를 점유해 틱톡 알림을 묻어버림(누락 원인).
            if (tiktokId) {
              // 틱톡 연결 — userId+tiktokId별 dedup(새 틱톡 계정 연결 시 별도 알림).
              const alertKey = `tiktok_connected:${userId}:${tiktokId}`;
              const alreadyAlerted = await env.TIKKE_SETTINGS.get(alertKey);
              // 이미 알린 연결이면 수명만 연장하고 조용히 넘어간다(자동 재연결이 알림을 만들지 않게).
              if (alreadyAlerted) {
                await env.TIKKE_SETTINGS.put(alertKey, "1", { expirationTtl: CONNECT_ALERT_TTL });
              } else {
                // **보낸 뒤에 키를 쓴다.** 예전엔 키를 먼저 썼는데, 전송이 실패하거나 waitUntil 이
                // 잘리면 키만 남아 그 사용자의 연결 알림이 영영 안 나갔다. 게다가 하트비트가
                // 5분마다 그 키를 연장해서 침묵이 영구화됐다(= "간헐적으로 누락"의 정체).
                // 실패하면 키를 안 남기므로 다음 ping 때 다시 시도된다.
                const sent = await sendDiscordAlert(webhook, {
                  type: "TIKTOK_CONNECTED",
                  platform,
                  email,
                  name: name || undefined,
                  userId,
                  tiktokId,
                  ip: clientIp,
                  country,
                }, env.TIKKE_SETTINGS);
                if (sent) await env.TIKKE_SETTINGS.put(alertKey, "1", { expirationTtl: CONNECT_ALERT_TTL });
              }
            }

            // 로그인 알림은 틱톡 연결 여부와 **독립**이다. 예전엔 else 였는데, 앱을 켤 때
            // 틱톡 자동 재연결이 먼저 붙으면 ping 에 틱톡 아이디가 실려 이 분기를 아예 안 탔고,
            // 그 틱톡 알림마저 6시간 dedup 에 걸려 스킵되면 **아무 알림도 안 갔다**(로그인 알림 누락).
            // 로그인 사실과 방송 연결 사실은 서로 다른 정보라 각자 판정한다.
            //
            // 단 **토큰이 없는 ping 은 로그인이 아니다.** 토큰이 없으면 userId 가 clientIp 로
            // 떨어지고 email/name 이 빈 문자열이라, 예전엔 "이름(없음) 이메일(없음) 역할 일반"
            // 짜리 유령 로그인 알림이 나갔다(틱톡 연결 알림과 같은 ping 에서 동시에 발사됨).
            // 게다가 그 키가 `login:{IP}` 라 같은 IP 의 **진짜** 로그인 알림을 1시간 덮어버렸다.
            // 신원을 모르는 ping 은 로그인 사실을 증명하지 못하므로 알리지 않는다.
            if (email) {
              // 구글 로그인 — userId별 dedup. 1시간.
              const alertKey = `login:${userId}`;
              const alreadyAlerted = await env.TIKKE_SETTINGS.get(alertKey);
              if (!alreadyAlerted) {
                // 틱톡 알림과 같은 이유로 **보낸 뒤에** 키를 쓴다(실패하면 다음 ping 이 다시 시도).
                const sent = await sendDiscordAlert(webhook, {
                  type: "LOGIN",
                  email,
                  name: name || undefined,
                  userId,
                  ip: clientIp,
                  country,
                }, env.TIKKE_SETTINGS);
                if (sent) await env.TIKKE_SETTINGS.put(alertKey, "1", { expirationTtl: 3600 });
              }
            }

            // 접속 기록 — 알림을 다 보낸 뒤에 남긴다(위 주석 참고). 실패해도 알림엔 영향 없다.
            await logConnect(env, { userId, email, name, tiktokId, ip: clientIp, country, platform });
          })());
        }
        return new Response("ok");
      }
      if (path === "/download") return handleDownload();
      if (path === "/download/yukke") return handleDownload("yukke");
      if (path === "/yukke/unlock") return handleYukkeUnlock(request, env);
      if (path === "/yukke/version") return handleYukkeVersion(request);
      if (path === "/admin/yukke/blocks") return handleYukkeBlocks(request, env);
      if (path === "/admin/yukke/password") return handleYukkePassword(request, env);
      if (path === "/share" || path.startsWith("/share/")) return handleShare(request, env);
      if (path === "/league/_harvest-run") {
        // [관리자] 강화된 컷오프 cron(자체 발견 포함)을 1회 트리거 — 검증용. 비블로킹(발견 최대 ~90s).
        const secret = request.headers.get("Authorization");
        if (!env.ADMIN_SECRET || secret !== `Bearer ${env.ADMIN_SECRET}`) return new Response("403", { status: 403 });
        const before = (await env.TIKKE_SETTINGS.get("cutoff:rooms", "json")) ?? {};
        const beforeSummary = Object.fromEntries(Object.entries(before as Record<string, unknown[]>).map(([k, v]) => [k, v.length]));
        ctx.waitUntil(runCutoffCron(env));
        return new Response(JSON.stringify({ triggered: true, poolBefore: beforeSummary, note: "실행 중. ~2분 후 /league/coverage 또는 Supabase 확인" }, null, 2), { headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
      }
      // [관리자] 어제 최종 확정 저장 1회 강제 — 배포 후 자정 안 기다리고 검증할 때. force=시각/KV 가드 무시.
      if (path === "/league/_persist-final") {
        const secret = request.headers.get("Authorization");
        if (!env.ADMIN_SECRET || secret !== `Bearer ${env.ADMIN_SECRET}`) return new Response("403", { status: 403 });
        const r = await persistFinalSnapshot(env, true);
        return new Response(JSON.stringify(r, null, 2), { headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
      }
      // 도용 감시 수동 실행 — 결과를 바로 확인할 때 쓴다
      if (path === "/admin/theft-watch") {
        if (!env.ADMIN_SECRET || request.headers.get("x-admin-secret") !== env.ADMIN_SECRET) {
          return new Response("unauthorized", { status: 401 });
        }
        const r = await runTheftWatch(env, true);
        return new Response(JSON.stringify(r), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
      }
      if (path === "/league/_prune") {
        // [관리자] 보존 정책 즉시 1회 실행 (하루 1회 가드 무시)
        const secret = request.headers.get("Authorization");
        if (!env.ADMIN_SECRET || secret !== `Bearer ${env.ADMIN_SECRET}`) return new Response("403", { status: 403 });
        const r = await pruneLeagueCutoffs(env, true);
        return new Response(JSON.stringify(r, null, 2), { headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
      }
      if (path === "/league/anchor") return handleAnchorLeague(request, env);
      // ?fresh=1 — 캐시를 건너뛴다. 정기 점검이 2분 전 값을 보고 "지금 상태"를 판정하던 문제.
      const wantFresh = url.searchParams.get("fresh") === "1";
      if (path === "/league/cutoffs") return handleLeagueCutoffs(wantFresh);
      if (path === "/league/cutoffs/single") return handleCutoffSingle(url);
      if (path === "/league/cutoffs/history") return handleCutoffHistory(url);
      if (path === "/league/rankings") return handleLeagueRankings(wantFresh);
      if (path === "/league/coverage") return handleCutoffCoverage(url);
      // 라이브 발견 진단 — 워커 로그를 볼 수단이 없어 마지막 실행 결과를 노출한다.
      // 비밀값은 없다(실행 시각·브라우저 사용 초·핸들 수·에러 문구뿐).
      // 외부 기준값 미러 진단 — 워커 로그를 상시 볼 수단이 없어 마지막 실행 상태를 노출한다.
      // 비밀값 없음(실행 시각·브라우저 사용 초·저장 칸 수뿐).
      // 순위표 판정 진단 — 리그별로 마지막 크론이 왜 저장했는지/버렸는지 남긴다.
      // wrangler tail 이 3회 연속 빈 응답이라 로그로는 못 본다. 비밀값 없음(리그·사유·수치뿐).
      if (path === "/league/_rank-state") {
        const raw = await env.TIKKE_SETTINGS.get("rank:skip-reasons");
        let st: Record<string, unknown> | null = null;
        try { st = raw ? JSON.parse(raw) as Record<string, unknown> : null; } catch { st = null; }
        return new Response(JSON.stringify(st ?? { note: "아직 기록 없음(다음 크론 대기)" }, null, 2),
          { headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
      }
      if (path === "/league/_discovery-state") {
        const raw = await env.TIKKE_SETTINGS.get("live-discovery:state");
        let st: Record<string, unknown> | null = null;
        try { st = raw ? JSON.parse(raw) as Record<string, unknown> : null; } catch { st = null; }
        const lastRunMs = Number(st?.lastRunMs ?? 0);
        return new Response(JSON.stringify({
          state: st,
          마지막실행: lastRunMs ? new Date(lastRunMs + 9 * 3600 * 1000).toISOString().slice(0, 19) + " KST" : "없음",
          경과분: lastRunMs ? Math.round((Date.now() - lastRunMs) / 60000) : null,
          브라우저바인딩: !!env.MYBROWSER,
          // 세션 값 자체는 노출하지 않는다. 설정 여부와 사용 여부만 본다.
          세션설정됨: !!(env.TIKTOK_SESSION_ID ?? ""),
          로그인사용: st?.useLogin === true,
        }, null, 2), { headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
      }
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
      if (path === "/flags" && request.method === "POST") return handleFlagsSet(request, env);
      if (path === "/flags") return handleFlags(env);
      if (path === "/content") return handleContent(request, env);
      if (path.startsWith("/overlay/rooms")) return handleOverlayRooms(request, env);
      if (path === "/game/rooms" || path.startsWith("/game/rooms/")) return handleGameRooms(request, env);
      if (path === "/game/words") return handleWords(request, env);

      // Serve overlay HTML: /overlay/{type}?room={roomId}
      // /overlay/chat?room=KEY → assets /overlay/chat.html?room=KEY
      if (path === "/overlay" || path.startsWith("/overlay/")) {
        const segment = path.replace(/^\/overlay\/?/, "") || "chat";
        // gifts.json 등 HTML이 아닌 자산은 게이트 없이 통과 — 오버레이가 상대경로로 직접 받아간다
        if (/\.(json|png|jpg|jpeg|webp|svg|gif|mp3|wav|woff2?)$/i.test(segment)) {
          return env.ASSETS.fetch(request);
        }
        // /overlay/name.html 직접 접근도 게이트 대상 — 확장자만 붙이면 우회되면 의미가 없다
        const name = segment.replace(/\.html$/i, "");
        if (/^[a-z][a-z0-9-]*$/.test(name)) {
          // 도용 방지 게이트 — room 또는 test 파라미터 없이는 원문을 주지 않는다.
          // 실제 사용 URL(getUrls)은 항상 ?room=KEY가 붙으므로 기존 사용자는 영향이 없고,
          // 파라미터 없는 대량 크롤링(curl 순회)만 끊긴다.
          const roomParam = url.searchParams.get("room") ?? "";
          const isTest = url.searchParams.get("test") === "1";
          if (!isTest && !/^[A-Za-z0-9_-]{4,64}$/.test(roomParam)) {
            return new Response("room required", { status: 403, headers: { "Cache-Control": "no-store" } });
          }
          const assetUrl = new URL(request.url);
          assetUrl.pathname = `/overlay/${name}.html`;
          const assetReq = new Request(assetUrl.toString(), {
            method: "GET",
            headers: { "Accept": "text/html" },
          });
          const res = await env.ASSETS.fetch(assetReq);
          if (res.status === 200) {
            // 사용자별 워터마크 — 정적 tkwm은 전 사용자 동일값이라 유출 경로를 못 잡는다.
            // room 키 기반 해시로 치환해 유출본에서 어느 방 키로 받아갔는지 식별한다.
            // (역산 방지를 위해 원문 키는 넣지 않고 FNV-1a 해시만 넣는다)
            let html = await res.text();
            const wmSrc = roomParam || `anon:${request.headers.get("CF-Connecting-IP") ?? ""}`;
            let h = 0x811c9dc5;
            for (let i = 0; i < wmSrc.length; i++) {
              h ^= wmSrc.charCodeAt(i);
              h = Math.imul(h, 0x01000193) >>> 0;
            }
            const wm = h.toString(16).padStart(8, "0") + (isTest ? "t" : "r");
            html = html.replace(/tkwm:"[0-9a-f]+"/g, `tkwm:"${wm}"`);
            html = html.replace(/<!--tkwm:[0-9a-f]+-->/g, `<!--tkwm:${wm}-->`);
            return new Response(html, {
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
      if (path === "/announcement") return handleAnnouncement(request, env);
      if (path === "/sounds/index" || path === "/sounds/search" || path === "/sounds/play") {
        return handleSounds(request, ctx);
      }
      if (path === "/vip" || path === "/vip/check" || path === "/vip/list") {
        return handleVip(request, env);
      }
      if (path === "/blocked" || path === "/blocked/list" || path === "/blocked/lookup") {
        return handleBlocked(request, env);
      }

      if (path.startsWith("/voices")) {
        return handleVoices(request, env);
      }

      // [관리자] R2 요청 로그 스캔 — 특정 IP의 실제 API 호출 기록 조회(무단 접근 포렌식).
      // ?ip=X&date=YYYY-MM-DD(logs prefix). 키에 IP 포함된 것만 get(효율). 무단수집 직접 증거.
      if (path === "/admin/r2-scan" && request.method === "GET") {
        const secret = request.headers.get("x-admin-secret");
        if (!secret || secret !== env.ADMIN_SECRET) return errorResponse("Forbidden", 403);
        if (!env.TIKKE_LOGS) return errorResponse("no logs bucket", 500);
        const ip = url.searchParams.get("ip") ?? "";
        const datePrefix = url.searchParams.get("date") ?? ""; // "2026-07-11" → logs/2026-07-11
        const prefix = `logs/${datePrefix}`;
        const hits: unknown[] = [];
        const pathCounts: Record<string, number> = {};
        let cursor: string | undefined;
        let scanned = 0;
        do {
          const listed = await env.TIKKE_LOGS.list({ prefix, limit: 1000, cursor });
          for (const obj of listed.objects) {
            scanned++;
            if (ip && !obj.key.includes(ip)) continue;
            const body = await env.TIKKE_LOGS.get(obj.key);
            if (!body) continue;
            try {
              const entry = JSON.parse(await body.text()) as Record<string, unknown>;
              const p = String(entry.url ?? "").replace(/^https?:\/\/[^/]+/, "").split("?")[0];
              pathCounts[p] = (pathCounts[p] ?? 0) + 1;
              if (hits.length < 50) hits.push(entry);
            } catch { /* skip */ }
          }
          cursor = listed.truncated ? listed.cursor : undefined;
        } while (cursor && scanned < 20000);
        return jsonResponse({ ip, datePrefix, scanned, matched: Object.values(pathCounts).reduce((a, b) => a + b, 0), pathCounts, sample: hits });
      }

      // 현재 틱톡에 연결해 앱 사용 중인 사용자 목록 (presence KV, 최근 12분)
      if (path === "/admin/online" && request.method === "GET") {
        const secret = request.headers.get("x-admin-secret");
        if (!secret || secret !== env.ADMIN_SECRET) {
          return errorResponse("Forbidden", 403);
        }
        const list = await env.TIKKE_SETTINGS.list({ prefix: "presence:" });
        type PresenceRow = Record<string, unknown> & { userId: string };
        const users = (await Promise.all(
          list.keys.map(async (k): Promise<PresenceRow | null> => {
            const raw = await env.TIKKE_SETTINGS.get(k.name);
            if (!raw) return null;
            try {
              return { ...JSON.parse(raw) as Record<string, unknown>, userId: k.name.slice("presence:".length) };
            } catch { return null; }
          }),
        )).filter((u): u is PresenceRow => u !== null);
        users.sort((a, b) => Number(b.lastSeen ?? 0) - Number(a.lastSeen ?? 0));
        return jsonResponse({ count: users.length, users });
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

      // 수집용 틱톡 세션 갱신 — 만료가 수집 전체를 멈추는 단일 급소라, 재배포 없이 갱신할 길을 둔다.
      // 시크릿(TIKTOK_SESSION_ID)은 정적이라 만료되면 손으로 고칠 때까지 멈춘다.
      // 관리자 시크릿을 가진 데스크탑(=운영자 본인 설치본)만 올릴 수 있다.
      if (path === "/admin/rank/session" && request.method === "POST") {
        // **ADMIN_SECRET 을 쓰지 않는다.** 그 값은 데스크탑 클라이언트에 하드코딩돼 있어
        // 앱을 뜯으면 누구나 읽을 수 있고, 그러면 아무나 수집 세션을 바꿔치기할 수 있다.
        // 클라이언트에 없는 별도 시크릿으로만 연다(운영자 설치본 설정에만 존재).
        const secret = request.headers.get("x-rank-secret");
        if (!env.RANK_SESSION_SECRET || secret !== env.RANK_SESSION_SECRET) return errorResponse("Forbidden", 403);
        let body: { session_id?: unknown };
        try { body = await request.json() as { session_id?: unknown }; }
        catch { return errorResponse("bad json", 400); }
        const sid = String(body.session_id ?? "").trim();
        // 형식만 본다 — 값 자체는 로그·응답 어디에도 남기지 않는다.
        // 실제 sessionid 는 영숫자 외에 -_ 도 섞여 온다. 너무 좁게 잡으면 정상 세션이 거부된다.
        if (!/^[A-Za-z0-9_-]{16,256}$/.test(sid)) return errorResponse("invalid session", 400);
        await env.TIKKE_SETTINGS.put("rank:session", sid);
        await env.TIKKE_SETTINGS.delete("rank:session-bad");
        await env.TIKKE_SETTINGS.delete("rank:session-alerted");
        return jsonResponse({ ok: true, updated: true });
      }

      // 데스크탑 연결 시 활성 room 업데이트
      //
      // 이건 **모든 사용자의 앱**이 부르는 저권한 경로다. 그래서 토큰이 클라이언트에 들어갈 수밖에 없고,
      // 관리자 시크릿을 같이 쓰면 그 값으로 /league/_prune 같은 파괴적 엔드포인트까지 열린다.
      // 전용 토큰(ROOM_REPORT_SECRET)으로 분리한다. 권한은 "활성 방 등록" 하나뿐이다.
      // ADMIN_SECRET 도 계속 받는다 — 운영자 도구가 쓰던 경로를 깨지 않기 위해서다.
      if (path === "/admin/rank/update-room" && request.method === "POST") {
        const secret = request.headers.get("x-admin-secret") ?? "";
        const okRoom = env.ROOM_REPORT_SECRET && secret === env.ROOM_REPORT_SECRET;
        const okAdmin = env.ADMIN_SECRET && secret === env.ADMIN_SECRET;
        if (!okRoom && !okAdmin) {
          return errorResponse("Forbidden", 403);
        }
        const body = await request.json<{ roomId?: string; anchorId?: string }>();
        if (!body.roomId || !body.anchorId) {
          return errorResponse("roomId and anchorId required", 400);
        }
        // 저권한 경로라 형식을 확인한다 — 아무 문자열이나 풀에 들어가면 조회가 헛돈다.
        if (!/^\d{6,32}$/.test(String(body.roomId)) || !/^\d{6,32}$/.test(String(body.anchorId))) {
          return errorResponse("invalid room/anchor", 400);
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
