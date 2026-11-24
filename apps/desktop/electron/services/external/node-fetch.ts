// Node 네트워크로 직접 태우는 fetch.
//
// Electron main 의 전역 `fetch` 는 Chromium 네트워크 스택을 쓴다. 브라우저 규칙(CORS,
// 헤더 정규화, 쿠키)이 끼어들 여지가 있어 youtubei.js 에는 Node 전송을 따로 넘긴다.
// 실측: 이 fetch 로 get_live_chat POST 가 200/145KB 로 정상 응답한다.
// 앱의 다른 요청은 건드리지 않는다.
import { request as httpsRequest, type Agent as HttpsAgent } from "node:https";
import { request as httpRequest, type Agent as HttpAgent } from "node:http";

type FetchInput = string | URL | Request;

/**
 * 연결을 재사용하게 하는 주머니(agent)를 받는다(K 2026-09-22).
 * 안 주면 예전 그대로 — node 기본 주머니를 쓴다.
 */
export interface NodeFetchInit extends RequestInit {
  agent?: HttpsAgent | HttpAgent;
}

function urlOf(input: FetchInput): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function headersOf(input: FetchInput, init?: RequestInit): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (h: ConstructorParameters<typeof Headers>[0] | undefined): void => {
    if (!h) return;
    if (h instanceof Headers) { h.forEach((v, k) => { out[k] = v; }); return; }
    if (Array.isArray(h)) { for (const [k, v] of h) out[k] = String(v); return; }
    for (const [k, v] of Object.entries(h)) out[k] = String(v);
  };
  if (typeof input !== "string" && !(input instanceof URL)) put(input.headers);
  put(init?.headers);
  // gzip 을 받으면 직접 풀어야 한다. 그럴 이유가 없으니 압축을 끈다.
  out["accept-encoding"] = "identity";
  return out;
}

async function bodyOf(input: FetchInput, init?: RequestInit): Promise<Buffer | undefined> {
  if (init?.body !== undefined && init.body !== null) {
    if (typeof init.body === "string") return Buffer.from(init.body);
    if (init.body instanceof Uint8Array) return Buffer.from(init.body);
    return Buffer.from(String(init.body));
  }
  if (typeof input !== "string" && !(input instanceof URL)) {
    const text = await input.clone().text().catch(() => "");
    if (text) return Buffer.from(text);
  }
  return undefined;
}

/**
 * 응답이 없을 때 기다릴 시간. 없으면 연결 요청이 영원히 안 끝나고,
 * 그 위에 걸린 연결 IPC·해제까지 같이 멈춘다(방송 중이면 그대로 먹통으로 보인다).
 */
const TIMEOUT_MS = 15000;
/** 리다이렉트 무한 고리 방지. */
const MAX_REDIRECT = 5;

/** fetch 와 같은 모양. youtubei.js 가 이걸 그대로 쓴다. */
export async function nodeFetch(input: FetchInput, init?: NodeFetchInit, hops = 0): Promise<Response> {
  const url = urlOf(input);
  const method =
    init?.method ??
    (typeof input !== "string" && !(input instanceof URL) ? input.method : undefined) ??
    "GET";
  const headers = headersOf(input, init);
  const body = await bodyOf(input, init);
  if (body) headers["content-length"] = String(body.byteLength);

  const send = url.startsWith("http://") ? httpRequest : httpsRequest;

  return new Promise<Response>((resolve, reject) => {
    const req = send(url, { method, headers, agent: init?.agent }, (res) => {
      const chunks: Buffer[] = [];
      let settled = false;
      // 본문 받는 중에 끊기면 res 쪽 error/aborted 로만 온다 — 안 잡으면 미처리 예외 + Promise 영원 대기(Codex).
      res.on("error", (e) => { if (!settled) { settled = true; reject(e); } });
      res.on("aborted", () => { if (!settled) { settled = true; reject(new Error("응답이 도중에 끊겼습니다")); } });
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        if (settled) return;
        settled = true;
        // 리다이렉트는 따라간다 — youtubei 는 fetch 가 알아서 따라간다고 가정한다.
        const loc = res.headers.location;
        if (loc && res.statusCode && res.statusCode >= 300 && res.statusCode < 400) {
          // 호출자가 redirect:"error" 를 주면 따라가지 않고 실패시킨다 — Authorization 등
          // 크리덴셜이 리다이렉트로 다른 오리진에 새는 걸 막는다(guard /sec/event 용, Codex).
          if (init?.redirect === "error") { reject(new Error("리다이렉트가 거부됐습니다")); return; }
          if (hops >= MAX_REDIRECT) { reject(new Error("리다이렉트가 너무 많습니다")); return; }
          nodeFetch(new URL(loc, url).toString(), { ...init, method, body: body ? new Uint8Array(body) : undefined }, hops + 1).then(resolve, reject);
          return;
        }
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (v === undefined) continue;
          // set-cookie 는 배열로 온다
          if (Array.isArray(v)) { for (const one of v) h.append(k, one); } else h.set(k, String(v));
        }
        const status = res.statusCode ?? 200;
        // 204·205·304 는 본문을 넣으면 Response 생성자가 던진다 — 콜백 안이라 호출자 catch 로 안 간다(Codex).
        const buf = status === 204 || status === 205 || status === 304 || status === 101 ? null : Buffer.concat(chunks);
        try { resolve(new Response(buf, { status, headers: h })); } catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    // 멈춘 요청은 끊는다. 끊으면 위 error 로 떨어져 호출한 쪽이 실패를 알 수 있다.
    req.setTimeout(TIMEOUT_MS, () => { req.destroy(new Error("요청 시간이 초과됐습니다")); });
    // 호출한 쪽이 취소하면(연결 해제 등) 바로 끊는다.
    const signal = init?.signal;
    if (signal) {
      // 취소 사유가 오류면 그대로 싣는다 — 기록에 "왜 끊었는지" 가 남는다(시간 상한 등).
      const why = (): Error => (signal.reason instanceof Error && signal.reason.name !== "AbortError" ? signal.reason : new Error("요청이 취소됐습니다"));
      if (signal.aborted) { req.destroy(why()); }
      else signal.addEventListener("abort", () => req.destroy(why()), { once: true });
    }
    if (body) req.write(body);
    req.end();
  });
}
