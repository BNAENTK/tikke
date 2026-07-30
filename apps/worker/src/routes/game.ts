// 미니게임 룸 라우팅 — 방 만들기/조회/WS 연결을 GameRoom DO로 넘긴다.
import type { Env } from "../lib/auth";

// 헷갈리는 글자(0/O, 1/I/L)를 뺀 방코드 알파벳 — 방코드는 사람이 불러주고 받아 적는다.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LEN = 6;

function makeCode(): string {
  let s = "";
  const buf = new Uint8Array(CODE_LEN);
  crypto.getRandomValues(buf);
  for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[buf[i] % CODE_ALPHABET.length];
  return s;
}

function normCode(raw: string): string {
  return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LEN);
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

export async function handleGameRooms(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  // /game/rooms            POST  방 만들기 → { code }
  // /game/rooms/{code}     GET   방 정보
  // /game/rooms/{code}/ws  GET   WebSocket 연결 (playerId, name 쿼리)
  const parts = url.pathname.split("/").filter(Boolean); // ["game","rooms", code?, "ws"?]

  if (parts.length === 2 && request.method === "POST") {
    const body = await request.json<{ kind?: string; hostId?: string; durationSec?: number }>().catch(() => ({}));
    const code = makeCode();
    const stub = env.TIKKE_GAME.get(env.TIKKE_GAME.idFromName(code));
    const res = await stub.fetch(new Request("https://do/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }));
    if (!res.ok) return json({ ok: false, error: "create_failed" }, 500);
    return json({ ok: true, code });
  }

  const code = normCode(parts[2] ?? "");
  if (code.length !== CODE_LEN) return json({ ok: false, error: "bad_code" }, 400);
  const stub = env.TIKKE_GAME.get(env.TIKKE_GAME.idFromName(code));

  if (parts[3] === "ws") {
    // WS는 DO가 직접 업그레이드해야 하므로 쿼리를 그대로 넘긴다
    const target = new URL("https://do/ws");
    target.search = url.search;
    return stub.fetch(new Request(target.toString(), request));
  }

  if (parts.length === 3 && request.method === "GET") {
    const res = await stub.fetch(new Request("https://do/info"));
    const body = await res.json();
    return json({ ok: true, code, ...(body as Record<string, unknown>) });
  }

  return json({ ok: false, error: "not_found" }, 404);
}
