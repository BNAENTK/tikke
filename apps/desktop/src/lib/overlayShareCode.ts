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
    if (typeof v === "string" && v.length > 2000) { skipped++; continue; }
    values[key] = v;
  }
  return { ok: true, kind: payload.k, values, skipped };
}
