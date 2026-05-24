// Supertone Voice Builder 프록시 + Tikketone 리브랜딩 라우트
import type { Env } from "../lib/auth";

const UPSTREAM = "https://supertonic.supertone.ai";
const UPSTREAM_HOST = "supertonic.supertone.ai";
const PROXY_PREFIX = "/tikketone";
const ROOT_PATH = "/voice-builder";

const BRAND_NAME = "Tikketone";
const BRAND_LOGO_URL = "https://tikke.kr/brand/tikketone-logo.svg";

// 클라이언트 사이드 브랜드 패치: DOM 텍스트/로고 교체 (하이드레이션 안전)
// Tikketone 디자인 토큰: cyan #00E5FF, violet #7C3AED, pink #FF2D87
const BRAND_PATCH_SCRIPT = `<script>(function(){
  // Tikketone 색상 변수 강제 주입
  var style = document.createElement('style');
  style.textContent = ':root{--tikketone-cyan:#00E5FF;--tikketone-violet:#7C3AED;--tikketone-pink:#FF2D87;}';
  document.head.appendChild(style);

  function patchText(){
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    var n;
    while ((n = walker.nextNode())) {
      if (n.parentElement && (n.parentElement.tagName === 'SCRIPT' || n.parentElement.tagName === 'STYLE')) continue;
      if (n.nodeValue && n.nodeValue.indexOf('Supertone') !== -1) nodes.push(n);
    }
    nodes.forEach(function(node){ node.nodeValue = node.nodeValue.replace(/Supertone/g, 'Tikketone'); });

    // alt/title/placeholder/aria-label 속성 치환
    var attrs = ['alt','title','placeholder','aria-label'];
    document.querySelectorAll('[alt],[title],[placeholder],[aria-label]').forEach(function(el){
      attrs.forEach(function(a){
        var v = el.getAttribute(a);
        if (v && v.indexOf('Supertone') !== -1) el.setAttribute(a, v.replace(/Supertone/g, 'Tikketone'));
      });
    });
  }

  function runPatch(){
    try { patchText(); } catch(e){ console.error('[tikketone] patch error', e); }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runPatch);
  } else {
    runPatch();
  }

  // Next.js 클라이언트 사이드 라우팅/하이드레이션 대비 MutationObserver
  var debounce = null;
  var observer = new MutationObserver(function(){
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(runPatch, 50);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
})();</script>`;

// 외부 도메인(직접 노출 OK)
const PASSTHROUGH_HOSTS = new Set([
  "supertone.ai",
  "support.supertone.ai",
]);

export async function handleTikketoneProxy(request: Request, _env: Env): Promise<Response> {
  const url = new URL(request.url);

  // /tikketone 접두사 제거 → 업스트림 경로 산출
  let upstreamPath = url.pathname.startsWith(PROXY_PREFIX)
    ? url.pathname.slice(PROXY_PREFIX.length)
    : url.pathname;

  // 빈 경로 또는 루트 → voice-builder 페이지로
  if (upstreamPath === "" || upstreamPath === "/") {
    upstreamPath = ROOT_PATH;
  }

  const upstreamUrl = `${UPSTREAM}${upstreamPath}${url.search}`;

  // 업스트림으로 보낼 요청 헤더 정리
  const upstreamHeaders = new Headers(request.headers);
  upstreamHeaders.set("host", UPSTREAM_HOST);
  upstreamHeaders.set("origin", UPSTREAM);
  upstreamHeaders.set("referer", `${UPSTREAM}${ROOT_PATH}`);
  upstreamHeaders.delete("cf-connecting-ip");
  upstreamHeaders.delete("cf-ipcountry");
  upstreamHeaders.delete("cf-ray");
  upstreamHeaders.delete("cf-visitor");
  upstreamHeaders.delete("x-forwarded-for");
  upstreamHeaders.delete("x-forwarded-proto");
  upstreamHeaders.delete("x-real-ip");

  const upstreamRequest = new Request(upstreamUrl, {
    method: request.method,
    headers: upstreamHeaders,
    body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
    redirect: "manual",
  });

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetch(upstreamRequest);
  } catch (err) {
    console.error("[tikketone-proxy] upstream fetch failed:", err);
    return new Response("Upstream fetch error", { status: 502 });
  }

  // 응답 헤더 정리
  const responseHeaders = new Headers(upstreamResponse.headers);
  responseHeaders.delete("content-security-policy");
  responseHeaders.delete("content-security-policy-report-only");
  responseHeaders.delete("x-frame-options");
  responseHeaders.delete("strict-transport-security");
  responseHeaders.set("access-control-allow-origin", "*");

  // 쿠키 도메인 재작성: supertone.ai → tikke.kr
  const setCookies = upstreamResponse.headers.get("set-cookie");
  if (setCookies) {
    const rewritten = setCookies
      .replace(/Domain=[^;]+/gi, "Domain=tikke.kr")
      .replace(/;\s*Secure/gi, "; Secure")
      .replace(/;\s*SameSite=None/gi, "; SameSite=Lax");
    responseHeaders.set("set-cookie", rewritten);
  }

  // 3xx 리다이렉트 Location 재작성
  const location = upstreamResponse.headers.get("location");
  if (location) {
    responseHeaders.set("location", rewriteUrlForBrowser(location));
  }

  const contentType = upstreamResponse.headers.get("content-type") || "";

  // HTML 응답: HTMLRewriter로 브랜드 교체 + 경로 재작성
  if (contentType.includes("text/html")) {
    const rewriter = new HTMLRewriter()
      .on("title", { element(el) { el.setInnerContent(`${BRAND_NAME} Voice Builder`); } })
      .on('meta[property="og:title"]', { element(el) { el.setAttribute("content", BRAND_NAME); } })
      .on('meta[name="twitter:title"]', { element(el) { el.setAttribute("content", BRAND_NAME); } })
      .on('meta[property="og:site_name"]', { element(el) { el.setAttribute("content", BRAND_NAME); } })
      .on('meta[property="og:url"]', { element(el) { el.setAttribute("content", `https://tikke.kr${PROXY_PREFIX}/`); } })
      .on('link[rel="canonical"]', { element(el) { el.setAttribute("href", `https://tikke.kr${PROXY_PREFIX}/`); } })
      .on('link[rel*="icon"]', { element(el) { el.setAttribute("href", BRAND_LOGO_URL); } })
      // 절대경로 자산 → /tikketone 프리픽스 부여
      .on("link[href], script[src], img[src], source[src], iframe[src], a[href], form[action]", {
        element(el) {
          for (const attr of ["href", "src", "action"]) {
            const v = el.getAttribute(attr);
            if (!v) continue;
            const rewritten = rewriteUrlForBrowser(v);
            if (rewritten !== v) el.setAttribute(attr, rewritten);
          }
        },
      })
      // <head>에 클라이언트 사이드 브랜드 패치 스크립트 주입
      // (Next.js 하이드레이션 JSON/스크립트는 절대 건드리지 않음. DOM 텍스트만 교체)
      .on("head", {
        element(el) {
          el.append(BRAND_PATCH_SCRIPT, { html: true });
        },
      });

    return rewriter.transform(
      new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        headers: responseHeaders,
      })
    );
  }

  // JS/JSON 응답: 절대경로 URL 문자열 치환
  if (
    contentType.includes("application/javascript") ||
    contentType.includes("text/javascript") ||
    contentType.includes("application/json") ||
    contentType.includes("text/css")
  ) {
    const text = await upstreamResponse.text();
    const rewritten = rewriteUrlsInText(text);
    responseHeaders.set("content-length", String(new TextEncoder().encode(rewritten).length));
    return new Response(rewritten, {
      status: upstreamResponse.status,
      headers: responseHeaders,
    });
  }

  // 그 외(이미지/폰트/오디오 등): 바디 그대로 통과
  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    headers: responseHeaders,
  });
}

// 브라우저용 URL 재작성:
//  - /xyz (절대경로) → /tikketone/xyz
//  - https://supertonic.supertone.ai/xyz → /tikketone/xyz
//  - 이미 /tikketone 시작 OR 외부 도메인 → 그대로
function rewriteUrlForBrowser(value: string): string {
  if (!value) return value;
  // 절대 URL
  if (/^https?:\/\//i.test(value)) {
    try {
      const u = new URL(value);
      if (u.hostname === UPSTREAM_HOST) {
        return `${PROXY_PREFIX}${u.pathname}${u.search}${u.hash}`;
      }
      if (PASSTHROUGH_HOSTS.has(u.hostname)) {
        return value;
      }
      return value;
    } catch {
      return value;
    }
  }
  // 프로토콜 상대 (//host/path)
  if (value.startsWith("//")) {
    return value;
  }
  // 루트 절대 경로
  if (value.startsWith("/")) {
    if (value.startsWith(`${PROXY_PREFIX}/`) || value === PROXY_PREFIX) return value;
    return `${PROXY_PREFIX}${value}`;
  }
  return value;
}

// JS/JSON/CSS 내 URL 치환
function rewriteUrlsInText(text: string): string {
  // upstream 절대 URL → /tikketone 경로
  let out = text.replace(
    new RegExp(`https?:\\/\\/${UPSTREAM_HOST.replace(/\./g, "\\.")}`, "g"),
    `https://tikke.kr${PROXY_PREFIX}`
  );
  // 루트 자산 경로 ("/_next/...", "/voice-builder/...", "/api/...") → "/tikketone/..."
  // 따옴표/괄호로 감싸진 형태만 치환해 오탐 줄임
  const rootAssetRoots = ["_next", "voice-builder", "api", "static", "assets"];
  for (const root of rootAssetRoots) {
    const re = new RegExp(`(["'(\\s=])\\/(${root})(\\/|["'\\)\\s])`, "g");
    out = out.replace(re, `$1${PROXY_PREFIX}/$2$3`);
  }
  return out;
}
