// 틱피니티 .tfc 사운드 설정 오프라인 복호화 → 파싱. 틱피니티 실행/로그인 불필요.
// 봉투: outer AES(정적키) → "v3:<midB64>:<innerCT(커스텀base64)>" → inner AES(키=shash(mid,3)) → {b64RawData} → reverse/base64/urldecode → soundsdatasource.
// 상세: tikke/context-notes-tikfinity-import.md
import { createHash, createDecipheriv } from "node:crypto";

const OUTER_KEY = "lolsurghwi378ukasfjsdf_s";
// 틱피니티가 v3에서 쓰는 커스텀 base64 알파벳 (표준 대비 U↔V, i↔j, r↔s 스왑)
const CUSTOM_B64 = "ABCDEFGHIJKLMNOPQRSTVUWXYZabcdefghjiklmnopqsrtuvwxyz0123456789+/=";
const STD_B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
const CUST_TO_STD: Record<string, string> = {};
for (let i = 0; i < CUSTOM_B64.length; i++) CUST_TO_STD[CUSTOM_B64[i]] = STD_B64[i];

export interface ParsedTfSound {
  triggerId: string;
  giftId: number | null;
  soundUrl: string;
  soundName: string;
  volume: number; // 0~1
  enabled: boolean;
}

export interface TfImportResult {
  sounds?: ParsedTfSound[];
  error?: string;
}

// 틱피니티 window.shash 포팅 — 커스텀 init/rotate의 MD5 변형. encVersion=3: btoa(input+salt) 선처리.
function rotl(x: number, n: number): number { return (x << n) | (x >>> (32 - n)); }
function shash(input: string, encVersion: number): string {
  const h = [305419896, 2595938032, 4275878552, 2271363873];
  if (encVersion === 3) input = Buffer.from(input + "dfgkjoi3kdjkfe", "binary").toString("base64");
  h[3] = 2271560481;
  h[1] = 2596069104;
  const enc = new TextEncoder().encode(input);
  const bitLen = enc.length * 8;
  let bytes = new Uint8Array([...enc, 128]);
  while (bytes.length % 64 !== 56) bytes = new Uint8Array([...bytes, 0]);
  const lenBuf = new Uint8Array(8);
  new DataView(lenBuf.buffer).setUint32(0, bitLen, true);
  bytes = new Uint8Array([...bytes, ...lenBuf]);
  for (let off = 0; off < bytes.length; off += 64) {
    const chunk = bytes.subarray(off, off + 64);
    const M = new Uint32Array(16);
    for (let i = 0; i < 16; i++) M[i] = new DataView(chunk.buffer, chunk.byteOffset).getUint32(i * 4, true);
    let a = h[0], b = h[1], c = h[2], d = h[3];
    for (let i = 0; i < 64; i++) {
      let F = 0, g = 0;
      if (i < 16) { F = (b & c) | (~b & d); g = i; }
      else if (i < 32) { F = (d & b) | (~d & c); g = (i * 5 + 1) % 16; }
      else if (i < 48) { F = b ^ c ^ d; g = (i * 3 + 5) % 16; }
      else { F = c ^ (b | ~d); g = (i * 7) % 16; }
      const K = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967295);
      const t = [d, b + rotl(a + F + M[g] + K, (i % 4) + 4), b, c];
      a = t[0]; b = t[1]; c = t[2]; d = t[3];
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

// CryptoJS.AES.decrypt(b64, passphrase) 호환 — OpenSSL "Salted__" + AES-256-CBC + EVP_BytesToKey(MD5)
function aesDecrypt(b64: string, passphrase: string): string {
  const data = Buffer.from(b64, "base64");
  const salt = data.subarray(8, 16);
  const ct = data.subarray(16);
  const pass = Buffer.from(passphrase, "binary");
  let derived = Buffer.alloc(0);
  let block = Buffer.alloc(0);
  while (derived.length < 48) {
    block = createHash("md5").update(Buffer.concat([block, pass, salt])).digest();
    derived = Buffer.concat([derived, block]);
  }
  const key = derived.subarray(0, 32);
  const iv = derived.subarray(32, 48);
  const dec = createDecipheriv("aes-256-cbc", key, iv);
  return Buffer.concat([dec.update(ct), dec.final()]).toString("utf8");
}

export function importTikfinityTfc(tfcContent: string): TfImportResult {
  try {
    const outer = aesDecrypt(tfcContent.trim(), OUTER_KEY);
    const parts = outer.split(":");
    if (parts[0] !== "v3") return { error: `지원하지 않는 틱피니티 포맷(${parts[0] || "?"}). v3만 지원 — 틱피니티 업데이트됐으면 알려줘.` };
    const mid = Buffer.from(parts[1], "base64").toString("utf8");
    const innerKey = shash(mid, 3);
    const innerStdB64 = parts.slice(2).join(":").split("").map((c) => CUST_TO_STD[c] ?? c).join("");
    const innerPlain = aesDecrypt(innerStdB64, innerKey);
    const inner = JSON.parse(innerPlain) as { b64RawData?: string };
    const urlEnc = Buffer.from(String(inner.b64RawData ?? "").split("").reverse().join(""), "base64").toString("utf8");
    const settings = JSON.parse(decodeURIComponent(urlEnc)) as { dynamicSettings?: { soundsdatasource?: unknown } };
    const sds = settings.dynamicSettings?.soundsdatasource;
    const arr = (typeof sds === "string" ? JSON.parse(sds) : sds) as Array<Record<string, unknown>>;
    if (!Array.isArray(arr)) return { error: "사운드 설정을 찾을 수 없음 (soundsdatasource 없음)." };
    const sounds: ParsedTfSound[] = arr
      .map((s) => {
        const triggerId = String(s.triggerId ?? "");
        return {
          triggerId,
          giftId: /^\d+$/.test(triggerId) ? Number(triggerId) : null,
          soundUrl: String(s.soundUrl ?? ""),
          soundName: String(s.soundName ?? "사운드"),
          volume: Math.max(0, Math.min(1, Number(s.volume ?? 80) / 100)),
          enabled: s.enabled !== false,
        };
      })
      .filter((s) => s.soundUrl);
    return { sounds };
  } catch (e) {
    return { error: `복호화 실패 — 올바른 .tfc 파일인지 확인. (${e instanceof Error ? e.message : String(e)})` };
  }
}
