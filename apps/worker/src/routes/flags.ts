// 앱 기능 원격 스위치 — 배포 없이 KV 값 하나로 끄고 켠다
import { requireAuth, stripBom, type Env } from "../lib/auth";

/**
 * KV 키 하나당 기능 하나. 값이 "off" 면 끈다(그 외 값·없음은 켜짐).
 *
 * 기본값을 "켜짐"으로 두는 이유: 워커가 죽거나 KV 조회가 실패해도 앱이 원래 동작을
 * 유지해야 한다. 스위치는 문제가 났을 때 내리는 비상용이지, 기능의 전제가 아니다.
 */
const FLAG_KEYS = ["tiktokGate"] as const;

/**
 * 스위치를 바꾼다. 앱(dev 빌드)의 토글이 부른다.
 *
 * 인증은 서버에서 두 겹으로 본다 — Supabase 로그인 + viewer_lookup_admins 화이트리스트.
 * UI 를 dev 로 숨기는 건 사고 방지일 뿐이고, 실제 권한은 여기서만 결정된다.
 */
export async function handleFlagsSet(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;

  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const sbUrl = stripBom(String(env.SUPABASE_URL ?? "")).trim();
  const sbKey = stripBom(String(env.SUPABASE_ANON_KEY ?? "")).trim();
  try {
    const res = await fetch(`${sbUrl}/rest/v1/rpc/fn_viewer_lookup_is_admin`, {
      method: "POST",
      headers: { apikey: sbKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok || (await res.json()) !== true) {
      return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
    }
  } catch {
    return new Response(JSON.stringify({ error: "admin check failed" }), { status: 502 });
  }

  const body = (await request.json().catch(() => ({}))) as { key?: string; on?: boolean };
  const key = String(body.key ?? "");
  if (!(FLAG_KEYS as readonly string[]).includes(key)) {
    return new Response(JSON.stringify({ error: "unknown flag" }), { status: 400 });
  }
  await env.TIKKE_SETTINGS.put(`flag:${key}`, body.on === false ? "off" : "on");
  console.log(`[flags] ${key}=${body.on === false ? "off" : "on"} by ${auth.id}`);
  return new Response(JSON.stringify({ ok: true, key, on: body.on !== false }), {
    headers: { "Content-Type": "application/json" },
  });
}

export async function handleFlags(env: Env): Promise<Response> {
  const flags: Record<string, boolean> = {};
  for (const key of FLAG_KEYS) {
    let on = true;
    try {
      const v = await env.TIKKE_SETTINGS.get(`flag:${key}`);
      on = String(v ?? "").trim().toLowerCase() !== "off";
    } catch {
      on = true; // 조회 실패 = 원래 동작 유지
    }
    flags[key] = on;
  }
  return new Response(JSON.stringify(flags), {
    headers: {
      "Content-Type": "application/json",
      // 끄는 결정이 너무 늦게 퍼지지 않도록 짧게. 앱도 자체 캐시를 둔다.
      "Cache-Control": "public, max-age=60",
      // 읽기 전용 공개 값이라 열어 둔다. 앱은 main 을 거치지만(CORS 무관),
      // 렌더러나 웹에서 직접 부를 때 조용히 실패해 "켜짐" 으로 오인하는 걸 막는다.
      "Access-Control-Allow-Origin": "*",
    },
  });
}
