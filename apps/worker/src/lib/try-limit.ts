// 비밀번호 대입 차단 — IP 당 5회 틀리면 **영구 차단**(만료 없음). 해제는 tikke.kr/admin-yukke.
//
// yukke 다운로드 암호와 관리자 비밀번호(ADMIN_SECRET)가 같이 쓴다. 키 접두사로 나눈다.
// 맞히면 카운트를 지운다 — 정상 사용자의 오타가 몇 달에 걸쳐 쌓여 막히지 않게.
// KV 는 원자적 증가가 없어 동시 요청이면 한두 번 더 시도될 수 있다(소프트 리밋).
import { errorResponse } from "./cors";
import type { Env } from "./auth";

export const TRY_LIMIT = 5;
export const YUKKE_TRY_PREFIX = "yukke:try:";
export const ADMIN_TRY_PREFIX = "admin:try:";

// 어드민 목록이 키마다 get 하지 않도록 횟수·시각을 메타데이터에도 같이 둔다.
interface TryMeta { tries: number; at: number }

export interface TryRow { ip: string; tries: number; blocked: boolean; at: number | null }

/** 지금까지 틀린 횟수. KV 장애면 0 — 아래 비밀번호 검사는 그대로 돈다. */
export async function getTries(kv: KVNamespace, key: string): Promise<number> {
  try {
    return Number((await kv.get(key)) ?? "0") || 0;
  } catch { return 0; }
}

/** 실패 1회 기록 후 새 횟수를 돌려준다. */
export async function recordFail(kv: KVNamespace, key: string, tries: number): Promise<number> {
  const next = tries + 1;
  const meta: TryMeta = { tries: next, at: Date.now() };
  try { await kv.put(key, String(next), { metadata: meta }); } catch { /* 기록 실패는 무시 */ }
  return next;
}

export async function clearTries(kv: KVNamespace, key: string): Promise<void> {
  try { await kv.delete(key); } catch { /* 지우기 실패는 무시 — 다음 성공 때 다시 지운다 */ }
}

export async function listTries(kv: KVNamespace, prefix: string): Promise<TryRow[]> {
  const rows: TryRow[] = [];
  let cursor: string | undefined;
  do {
    const listed = await kv.list<TryMeta>({ prefix, cursor });
    for (const k of listed.keys) {
      let tries = Number(k.metadata?.tries);
      // 메타데이터 없는 옛 키 — 값에서 읽는다.
      if (!Number.isFinite(tries)) tries = Number((await kv.get(k.name)) ?? "0") || 0;
      rows.push({ ip: k.name.slice(prefix.length), tries, blocked: tries >= TRY_LIMIT, at: k.metadata?.at ?? null });
    }
    cursor = listed.list_complete ? undefined : listed.cursor;
  } while (cursor);
  return rows;
}

// ── 관리자 비밀번호 ──────────────────────────────────────────────
//
// ADMIN_SECRET 검사는 라우트마다 흩어져 있고(x-admin-secret 헤더 / Authorization: Bearer 두 방식),
// 그 자체엔 횟수 제한이 없다. 라우트로 가기 전에 여기서 한 번에 세고 막는다.

// Bearer 로 ADMIN_SECRET 을 받는 경로. 다른 경로의 Bearer 는 사용자 로그인 토큰이라 세면 안 된다.
function bearerIsAdmin(path: string, method: string): boolean {
  if (path === "/blocked" || path === "/blocked/list" || path === "/blocked/lookup") return true;
  if (path === "/league/_harvest-run" || path === "/league/_prune" || path === "/league/cutoff-test") return true;
  if (path === "/vip/list") return method === "GET";
  if (path === "/vip") return method === "POST" || method === "DELETE";
  if (path === "/announcement") return method === "POST" || method === "DELETE";
  return false;
}

function presentedAdminSecret(request: Request, path: string): string | null {
  const header = request.headers.get("x-admin-secret");
  if (header) return header;
  const auth = request.headers.get("Authorization") ?? "";
  if (auth.startsWith("Bearer ") && bearerIsAdmin(path, request.method)) return auth.slice(7).trim();
  return null;
}

/**
 * 관리자 비밀번호를 내민 요청만 검사한다. 막아야 하면 응답을, 아니면 null(그대로 라우팅).
 * 맞는 비밀번호여도 차단된 IP 면 막는다 — 대입으로 맞힌 뒤 쓰는 것까지 막기 위해서다.
 */
export async function adminGuard(request: Request, env: Env, path: string, ip: string): Promise<Response | null> {
  const presented = presentedAdminSecret(request, path);
  if (presented === null || !env.ADMIN_SECRET || !ip) return null;
  // 모든 사용자 앱이 x-admin-secret 헤더로 보내는 방 등록 토큰 — 관리자 시도가 아니다.
  if (env.ROOM_REPORT_SECRET && presented === env.ROOM_REPORT_SECRET) return null;

  const key = ADMIN_TRY_PREFIX + ip;
  const tries = await getTries(env.TIKKE_SETTINGS, key);
  if (tries >= TRY_LIMIT) return errorResponse("관리자 비밀번호를 5회 틀려 이 접속에서는 더 이상 시도할 수 없습니다.", 429);

  if (presented === env.ADMIN_SECRET) {
    if (tries > 0) await clearTries(env.TIKKE_SETTINGS, key);
    return null;
  }
  const next = await recordFail(env.TIKKE_SETTINGS, key, tries);
  const left = TRY_LIMIT - next;
  if (left <= 0) return errorResponse("관리자 비밀번호를 5회 틀려 이 접속에서는 더 이상 시도할 수 없습니다.", 429);
  return errorResponse(`관리자 비밀번호가 맞지 않습니다. (남은 시도 ${left}회)`, 403);
}
