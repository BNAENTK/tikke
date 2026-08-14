// 차단 관리 — 전 엔드포인트 ADMIN_SECRET 전용. 배포 없이 런타임에 추가/해제한다.
// 이메일뿐 아니라 틱톡 아이디·IP 도 같이 다룬다.
//  - 이메일: 새 지메일로 갈아타면 소용없다.
//  - 틱톡 아이디: 방송인이 못 버리는 자산이라 **가장 확실**하다.
//  - IP: 유동·NAT·VPN 때문에 보조 수단이다(잘못 넣으면 무고한 사용자가 같이 막힌다).
import { CORS_HEADERS, jsonResponse, errorResponse } from "../lib/cors";
import { BLOCKED_KV_KEY, BLOCKED_TIKTOK_KV_KEY, BLOCKED_IP_KV_KEY, adminKey, stripBom } from "../lib/auth";
import type { Env } from "../lib/auth";

interface AdminEnv extends Env { ADMIN_SECRET?: string; }

function checkAdmin(request: Request, env: AdminEnv): boolean {
  const auth = request.headers.get("Authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return !!env.ADMIN_SECRET && token === env.ADMIN_SECRET;
}

// 종류별 정규화 — 틱톡 아이디는 @ 를 벗기고, IP 는 대소문자가 없다.
const KINDS = {
  email:    { key: BLOCKED_KV_KEY,        norm: (v: string) => v.trim().toLowerCase() },
  tiktokId: { key: BLOCKED_TIKTOK_KV_KEY, norm: (v: string) => v.trim().replace(/^@/, "").toLowerCase() },
  ip:       { key: BLOCKED_IP_KV_KEY,     norm: (v: string) => v.trim() },
} as const;
type Kind = keyof typeof KINDS;

async function readList(env: AdminEnv, key: string): Promise<string[]> {
  const raw = await env.TIKKE_SETTINGS.get(key);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

async function writeList(env: AdminEnv, key: string, list: string[]): Promise<void> {
  await env.TIKKE_SETTINGS.put(key, JSON.stringify(list));
}

async function readAll(env: AdminEnv): Promise<Record<Kind, string[]>> {
  const [emails, tiktokIds, ips] = await Promise.all([
    readList(env, KINDS.email.key),
    readList(env, KINDS.tiktokId.key),
    readList(env, KINDS.ip.key),
  ]);
  return { email: emails, tiktokId: tiktokIds, ip: ips };
}

/** body 에서 어떤 종류가 왔는지 고른다. 기존 호출부는 {email} 만 보내므로 그대로 동작한다. */
function pickKind(body: Record<string, unknown>): { kind: Kind; value: string } | null {
  for (const kind of Object.keys(KINDS) as Kind[]) {
    const v = body[kind];
    if (typeof v === "string" && v.trim()) return { kind, value: KINDS[kind].norm(v) };
  }
  return null;
}

/** 접속 기록 역추적 — IP 로 계정을 찾거나, 계정으로 쓰던 IP 를 찾는다. */
async function lookup(env: AdminEnv, url: URL): Promise<Response> {
  // 시크릿에 BOM 이 섞여 들어오는 일이 있다 — 안 벗기면 URL 이 깨져 fetch 가 던지고 워커가 1101 로 죽는다.
  const supabaseUrl = stripBom(env.SUPABASE_URL ?? "");
  const key = adminKey(env);
  if (!supabaseUrl || !key) return errorResponse("Supabase 미설정", 500);

  const email = url.searchParams.get("email");
  const ip = url.searchParams.get("ip");
  const tiktokId = url.searchParams.get("tiktokId");
  let filter = "";
  if (email) filter = `email=ilike.${encodeURIComponent(email.trim())}`;
  else if (ip) filter = `ip=eq.${encodeURIComponent(ip.trim())}`;
  else if (tiktokId) filter = `tiktok_id=ilike.${encodeURIComponent(tiktokId.trim().replace(/^@/, ""))}`;
  else return errorResponse("email | ip | tiktokId 중 하나 필요", 400);

  // 예외를 그대로 두면 워커가 통째로 죽어(1101) 원인조차 안 보인다 → 메시지로 돌려준다.
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/connect_logs?${filter}&select=email,tiktok_id,ip,country,platform,created_at&order=created_at.desc&limit=100`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } },
    );
    if (!res.ok) return errorResponse(`조회 실패 ${res.status}: ${(await res.text()).slice(0, 200)}`, 502);
    return jsonResponse({ rows: await res.json() });
  } catch (err) {
    return errorResponse(`조회 예외: ${err instanceof Error ? err.message : String(err)}`, 502);
  }
}

// vip 와 달리 공개 check 엔드포인트를 두지 않는다 —
// 특정 값의 차단 여부가 공개되면 차단 대상이 우회 시점을 즉시 확인할 수 있다.
export async function handleBlocked(request: Request, env: AdminEnv): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (!checkAdmin(request, env)) return errorResponse("Forbidden", 403);

  // GET /blocked/list → {emails, tiktokIds, ips}  (KV 관리분만. 코드 하드코딩분은 포함 안 됨)
  if (request.method === "GET" && path === "/blocked/list") {
    const all = await readAll(env);
    // emails 키는 기존 형태 그대로 둔다(하위호환).
    return jsonResponse({ emails: all.email, tiktokIds: all.tiktokId, ips: all.ip });
  }

  // GET /blocked/lookup?email=|ip=|tiktokId= → 접속 기록 역추적
  if (request.method === "GET" && path === "/blocked/lookup") {
    return lookup(env, url);
  }

  // POST /blocked body {email|tiktokId|ip} → 차단 추가
  if (request.method === "POST" && path === "/blocked") {
    const body = await request.json<Record<string, unknown>>();
    const picked = pickKind(body);
    if (!picked) return errorResponse("email | tiktokId | ip 중 하나 필요", 400);
    const list = await readList(env, KINDS[picked.kind].key);
    if (!list.includes(picked.value)) list.push(picked.value);
    await writeList(env, KINDS[picked.kind].key, list);
    const all = await readAll(env);
    return jsonResponse({ ok: true, added: picked, emails: all.email, tiktokIds: all.tiktokId, ips: all.ip });
  }

  // DELETE /blocked body {email|tiktokId|ip} → 차단 해제
  if (request.method === "DELETE" && path === "/blocked") {
    const body = await request.json<Record<string, unknown>>();
    const picked = pickKind(body);
    if (!picked) return errorResponse("email | tiktokId | ip 중 하나 필요", 400);
    const list = (await readList(env, KINDS[picked.kind].key)).filter((v) => v !== picked.value);
    await writeList(env, KINDS[picked.kind].key, list);
    const all = await readAll(env);
    return jsonResponse({ ok: true, removed: picked, emails: all.email, tiktokIds: all.tiktokId, ips: all.ip });
  }

  return new Response(null, { status: 405, headers: CORS_HEADERS });
}
