// 퀴즈 단어 공급 — 한 번에 몇 개씩만 내려보낸다.
// 카테고리 전체를 주는 경로는 두지 않는다. 목록째 내려가면 앱에 박아두던 것과 다를 게 없다.
// 키당 시간당 상한을 둬서 대량 수집은 몇 시간이 걸리고, 그동안 키에 전부 기록된다.
import type { Env } from "../lib/auth";
import { WORD_DB } from "../data/words";

const MAX_BATCH = 5;          // 한 요청에 최대 5개 — 한 라운드가 15초 이상이라 실사용엔 충분하다
const HOURLY_LIMIT = 400;     // 키당 시간당 단어 수. 실사용은 수십, 전량 수집은 6시간 이상 걸린다
const CATEGORIES = Object.keys(WORD_DB);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET,OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS },
  });
}

/** 키·시간 단위 사용량. KV는 CAS가 없어 정확하진 않지만 대량 수집을 막기엔 충분하다. */
async function takeQuota(env: Env, key: string, want: number): Promise<number> {
  const bucket = `words:q:${key}:${Math.floor(Date.now() / 3_600_000)}`;
  let used = 0;
  try {
    const raw = await env.TIKKE_SETTINGS.get(bucket);
    used = raw ? Number(raw) || 0 : 0;
  } catch { used = 0; }
  const grant = Math.max(0, Math.min(want, HOURLY_LIMIT - used));
  if (grant > 0) {
    // 만료를 2시간으로 둬 시간 경계에서 버킷이 남아도 스스로 사라지게 한다
    try { await env.TIKKE_SETTINGS.put(bucket, String(used + grant), { expirationTtl: 7200 }); } catch { /* 쿼터 기록 실패가 게임을 막지 않게 */ }
  }
  return grant;
}

export async function handleWords(request: Request, env: Env): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url);

  // 카테고리 이름은 UI에 노출되는 값이라 게이트 없이 준다 — 단어는 주지 않는다
  if (url.searchParams.get("list") === "1") return json({ ok: true, categories: CATEGORIES });

  const key = (url.searchParams.get("key") ?? "").trim();
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(key)) return json({ ok: false, error: "key_required" }, 403);

  const category = url.searchParams.get("category") ?? "";
  const pool = WORD_DB[category];
  if (!pool) return json({ ok: false, error: "bad_category" }, 400);

  const want = Math.max(1, Math.min(MAX_BATCH, Number(url.searchParams.get("n")) || 1));
  const exclude = new Set((url.searchParams.get("exclude") ?? "").split(",").filter(Boolean));

  const grant = await takeQuota(env, key, want);
  if (grant <= 0) return json({ ok: false, error: "rate_limited" }, 429);

  let avail = pool.filter((w) => !exclude.has(w));
  if (avail.length === 0) avail = pool; // 카테고리 소진 → 처음부터 다시

  const out: string[] = [];
  const picked = new Set<string>();
  for (let i = 0; i < grant && picked.size < avail.length; i++) {
    let w: string;
    do { w = avail[Math.floor(Math.random() * avail.length)]; } while (picked.has(w));
    picked.add(w);
    out.push(w);
  }
  return json({ ok: true, words: out });
}
