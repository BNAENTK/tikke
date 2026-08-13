// 계정 공유 — 매니저에게 오버레이 조작 권한을 넘긴다.
//
// 지금까지 리모컨은 **룸 키를 그대로** 썼다. 룸 키는 취소할 수 없다 —
// 바꾸면 방송인이 쓰던 오버레이 주소가 전부 죽는다. 그래서 한 번 넘긴 권한을 되돌릴 방법이 없었다.
//
// 그래서 **초대 토큰**을 따로 발급한다. 토큰은 룸 키를 감추고, 언제든 지울 수 있고, 만료된다.
// 매니저는 룸 키를 끝까지 모른다.
import { corsHeaders, jsonResponse, errorResponse } from "../lib/cors";
import { requireAuth, type Env } from "../lib/auth";

interface ShareRecord {
  room: string;        // 이 토큰이 가리키는 오버레이 룸
  owner: string;       // 발급한 사용자 id
  label: string;       // "매니저 A" 같은 메모 — 누구에게 줬는지 기억용
  createdAt: number;
  expiresAt: number;
}

const KEY = (token: string): string => `share:${token}`;
const OWNER_KEY = (userId: string): string => `share:owner:${userId}`;
const MAX_DAYS = 90;

function newToken(): string {
  // 추측 불가한 길이. 룸 키(8~16자)보다 길게 잡는다 — 이건 권한이라 더 조심한다.
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return [...b].map((n) => n.toString(36).padStart(2, "0")).join("").slice(0, 32);
}

async function listOf(env: Env, userId: string): Promise<string[]> {
  try {
    const raw = await env.TIKKE_SETTINGS.get(OWNER_KEY(userId));
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

export async function handleShare(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders() });

  // ── 매니저가 쓰는 경로 (인증 없음, 토큰이 곧 권한) ──────────────────
  // /share/{token}/broadcast — 오버레이 룸으로 중계한다. 룸 키는 응답에 절대 넣지 않는다.
  const relay = /^\/share\/([A-Za-z0-9]{16,64})\/broadcast$/.exec(path);
  if (relay && request.method === "POST") {
    const rec = await env.TIKKE_SETTINGS.get(KEY(relay[1]));
    if (!rec) return errorResponse("링크가 없거나 만료되었습니다.", 403);
    let parsed: ShareRecord;
    try { parsed = JSON.parse(rec) as ShareRecord; } catch { return errorResponse("링크가 손상되었습니다.", 403); }
    if (parsed.expiresAt && parsed.expiresAt < Date.now()) return errorResponse("링크가 만료되었습니다.", 403);

    const body = await request.text();
    const stub = env.TIKKE_OVERLAY.get(env.TIKKE_OVERLAY.idFromName(parsed.room));
    const res = await stub.fetch("https://do/broadcast", {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
    });
    return new Response(res.body, { status: res.status, headers: corsHeaders() });
  }

  // /share/{token} — 매니저 화면이 "살아 있는 링크인지" 확인하는 용도. 룸 키는 안 준다.
  const check = /^\/share\/([A-Za-z0-9]{16,64})$/.exec(path);
  if (check && request.method === "GET") {
    const rec = await env.TIKKE_SETTINGS.get(KEY(check[1]));
    if (!rec) return errorResponse("링크가 없거나 만료되었습니다.", 403);
    const parsed = JSON.parse(rec) as ShareRecord;
    if (parsed.expiresAt && parsed.expiresAt < Date.now()) return errorResponse("링크가 만료되었습니다.", 403);
    return jsonResponse({ ok: true, label: parsed.label, expiresAt: parsed.expiresAt });
  }

  // ── 방송인이 쓰는 경로 (로그인 필요) ────────────────────────────────
  const user = await requireAuth(request, env);
  if (user instanceof Response) return user;

  // 목록
  if (path === "/share/list" && request.method === "GET") {
    const tokens = await listOf(env, user.id);
    const out: Array<{ token: string; label: string; createdAt: number; expiresAt: number }> = [];
    for (const tk of tokens) {
      const rec = await env.TIKKE_SETTINGS.get(KEY(tk));
      if (!rec) continue;
      const p = JSON.parse(rec) as ShareRecord;
      if (p.expiresAt && p.expiresAt < Date.now()) continue;
      out.push({ token: tk, label: p.label, createdAt: p.createdAt, expiresAt: p.expiresAt });
    }
    return jsonResponse({ shares: out });
  }

  // 발급
  if (path === "/share" && request.method === "POST") {
    const body = await request.json<{ room?: string; label?: string; days?: number }>()
      .catch(() => ({} as { room?: string; label?: string; days?: number }));
    const room = String(body.room ?? "").trim();
    if (!/^[a-z0-9]{8,16}$/i.test(room)) return errorResponse("룸 키가 올바르지 않습니다.", 400);
    const days = Math.min(MAX_DAYS, Math.max(1, Math.floor(Number(body.days) || 7)));
    const token = newToken();
    const rec: ShareRecord = {
      room, owner: user.id,
      label: String(body.label ?? "").slice(0, 40) || "이름 없음",
      createdAt: Date.now(),
      expiresAt: Date.now() + days * 86400_000,
    };
    // KV TTL 도 같이 걸어 둔다 — 만료된 토큰이 계속 쌓이지 않게.
    await env.TIKKE_SETTINGS.put(KEY(token), JSON.stringify(rec), { expirationTtl: days * 86400 });
    const list = await listOf(env, user.id);
    list.push(token);
    await env.TIKKE_SETTINGS.put(OWNER_KEY(user.id), JSON.stringify(list.slice(-50)));
    return jsonResponse({ ok: true, token, expiresAt: rec.expiresAt });
  }

  // 취소
  const del = /^\/share\/([A-Za-z0-9]{16,64})$/.exec(path);
  if (del && request.method === "DELETE") {
    const tk = del[1];
    const rec = await env.TIKKE_SETTINGS.get(KEY(tk));
    if (rec) {
      const p = JSON.parse(rec) as ShareRecord;
      // 남의 토큰은 못 지운다.
      if (p.owner !== user.id) return errorResponse("권한이 없습니다.", 403);
      await env.TIKKE_SETTINGS.delete(KEY(tk));
    }
    const list = (await listOf(env, user.id)).filter((x) => x !== tk);
    await env.TIKKE_SETTINGS.put(OWNER_KEY(user.id), JSON.stringify(list));
    return jsonResponse({ ok: true });
  }

  return errorResponse("Not found", 404);
}
