// 오버레이 디자인 공유 코드 — 설정 하나를 문자열로 만들고 되돌린다.
//
// 왜 기존 프리셋을 안 쓰나: 프리셋은 AppSettings 전체 스냅샷이라 API 키·룸 키가 들어 있다.
// 공유 코드는 카톡으로 오가는 문자열이므로 **허용 목록으로만** 만든다 —
// 그 오버레이의 기본값에 있는 키만 담는다. 빼는 방식(denylist)이면 새 키가 추가될 때마다
// 갱신을 잊는 순간 유출이 된다. 구조적으로 비밀이 닿을 수 없게 한다.

const PREFIX = "TIKKE";
const VERSION = 1;

export interface SharePayload {
  v: number;                        // 스키마 버전
  k: string;                        // 오버레이 종류(a/b/anim/…) — 엉뚱한 곳에 붙여넣는 것 방지
  d: Record<string, unknown>;       // 설정 값
}

function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/**
 * 공유 코드 생성. defaults 에 있는 키만 담는다 — 그게 곧 허용 목록이다.
 * 기본값과 같은 값은 빼서 코드를 짧게 만든다(가져올 때 어차피 기본값 위에 병합한다).
 */
export function encodeShareCode(
  kind: string, settings: Record<string, unknown>, defaults: Record<string, unknown>,
): string {
  const d: Record<string, unknown> = {};
  for (const key of Object.keys(defaults)) {
    if (!(key in settings)) continue;
    const v = settings[key];
    if (v === undefined || v === null) continue;
    const t = typeof v;
    if (t !== "string" && t !== "number" && t !== "boolean") continue; // 스칼라만
    if (t === "number" && !Number.isFinite(v as number)) continue;
    if (JSON.stringify(v) === JSON.stringify(defaults[key])) continue; // 기본값이면 생략
    d[key] = v;
  }
  const payload: SharePayload = { v: VERSION, k: kind, d };
  return `${PREFIX}-${VERSION}-${toBase64Url(JSON.stringify(payload))}`;
}

// ── 문자열 값 검증 ────────────────────────────────────────────────────────
// 키 허용 목록만으로는 부족하다. 색상·폰트 값은 CSS 커스텀 속성으로 들어가는데
// 커스텀 속성은 임의 토큰을 받고, var() 로 치환될 때 **선언이 하나 더 끼어들 수 있다**.
//   titleColor: "red; background-image: url(https://외부/추적.png)"
// 이러면 남의 방송 화면이 모르는 서버로 요청을 보낸다. 아는 사람끼리 코드를 주고받을
// 때는 위험이 낮았지만, 공개 갤러리에서는 실제 공격 경로가 된다.
//
// 규칙은 **기본값의 생김새에서 유도**한다. 키 목록을 따로 들고 있으면 오버레이가 늘 때마다
// 갱신을 잊는다 — 허용 목록을 기본값에서 뽑는 기존 방식과 같은 이유다.
const RE_COLOR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\(\s*[0-9.,%\s/deg]+\s*\)|transparent|currentcolor)$/i;
const RE_SLUG = /^[a-z0-9_-]{1,40}$/i;
// 폰트: 영문·한글·숫자·공백·쉼표·하이픈·따옴표만. 괄호·세미콜론·콜론·슬래시는 주입 도구다.
const RE_FONT = /^[\w가-힣ㄱ-ㅎㅏ-ㅣ ,'"-]{1,120}$/;
const CTRL = /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/** 문자열 값을 키·기본값 생김새에 맞게 검증한다. 통과 못 하면 null(=버림). */
function sanitizeString(key: string, v: string, def: string): string | null {
  if (v.length > 2000) return null;
  const looksColor = RE_COLOR.test(def) || /colou?r$/i.test(key);
  if (looksColor) return RE_COLOR.test(v.trim()) ? v.trim() : null;
  if (/font/i.test(key)) return RE_FONT.test(v.trim()) ? v.trim() : null;
  // 기본값이 슬러그면 그 자리에는 선택지 하나가 들어간다(애니메이션 종류 등)
  if (RE_SLUG.test(def)) return RE_SLUG.test(v.trim()) ? v.trim() : null;
  // 나머지는 자유 텍스트 — textContent 로만 그려지므로 HTML 주입은 불가능하다.
  // 제어문자·양방향 표식만 걷어낸다(화면을 뒤집는 데 쓰인다).
  const cleaned = v.replace(CTRL, "").slice(0, 200);
  return cleaned.length ? cleaned : null;
}

export type DecodeResult =
  | { ok: true; kind: string; values: Record<string, unknown>; skipped: number }
  | { ok: false; error: string };

/**
 * 공유 코드 해석. 남이 만든 문자열이므로 통과 조건을 좁게 잡는다.
 * - 형식/버전이 다르면 거부(반쯤 적용하지 않는다)
 * - expectKind 와 종류가 다르면 거부
 * - defaults 에 없는 키, 타입이 다른 값은 버린다
 * - 숫자는 기본값 기준으로 범위를 클램프한다
 */
export function decodeShareCode(
  code: string, expectKind: string, defaults: Record<string, unknown>,
): DecodeResult {
  const raw = code.trim();
  if (!raw) return { ok: false, error: "코드가 비어 있습니다." };
  const m = raw.match(/^TIKKE-(\d+)-([A-Za-z0-9\-_]+)$/);
  if (!m) return { ok: false, error: "형식이 올바르지 않습니다. TIKKE- 로 시작하는 코드여야 합니다." };
  const ver = Number(m[1]);
  if (ver !== VERSION) return { ok: false, error: `지원하지 않는 코드 버전입니다(v${ver}). 앱을 업데이트하세요.` };

  let payload: SharePayload;
  try {
    const parsed = JSON.parse(fromBase64Url(m[2])) as SharePayload;
    if (!parsed || typeof parsed !== "object" || typeof parsed.k !== "string" || typeof parsed.d !== "object") {
      return { ok: false, error: "코드가 손상됐습니다." };
    }
    payload = parsed;
  } catch { return { ok: false, error: "코드가 손상됐습니다." }; }

  if (payload.k !== expectKind) {
    return { ok: false, error: `다른 오버레이의 코드입니다(${payload.k}). 같은 종류에 붙여넣으세요.` };
  }

  const values: Record<string, unknown> = {};
  let skipped = 0;
  for (const [key, v] of Object.entries(payload.d ?? {})) {
    if (!(key in defaults)) { skipped++; continue; }          // 모르는 키는 버린다
    const want = typeof defaults[key];
    if (typeof v !== want) { skipped++; continue; }           // 타입이 다르면 버린다
    if (typeof v === "number") {
      if (!Number.isFinite(v)) { skipped++; continue; }
      // 기본값 규모를 기준으로 상한을 둔다 — 남이 넣은 극단값이 화면을 깨지 않게.
      const base = Math.abs(defaults[key] as number) || 1;
      const cap = Math.max(base * 100, 10000);
      values[key] = Math.max(-cap, Math.min(cap, v));
      continue;
    }
    if (typeof v === "string") {
      const s = sanitizeString(key, v, defaults[key] as string);
      if (s === null) { skipped++; continue; }
      values[key] = s;
      continue;
    }
    values[key] = v;
  }
  return { ok: true, kind: payload.k, values, skipped };
}
