// 오버레이 인라인 스크립트 난독화 — CI에서만 대상 디렉터리를 제자리 변환한다.
// 저장소의 원본은 읽을 수 있는 상태로 남는다(로컬 작업/디프를 위해). CI 체크아웃은 일회용이라 제자리 변환이 안전하다.
//
//   node scripts/obfuscate-overlays.mjs <dir> [--check]
//
// 빌드 단계에서 강제하는 검증(실패해도 런타임엔 예외가 안 나서 조용히 망가지는 것들):
//   도용 표식(CSS 커스텀 프로퍼티)과 tkwm 워터마크 줄이 원형 그대로인가.
//   표식이 죽으면 감시가 영원히 "깨끗함"을 보고하고, tkwm 형태가 바뀌면 워커의 치환이 조용히 실패한다.
//
// HTML 속성 핸들러(onclick=...) 생존은 여기서 정적으로 판단할 수 없다.
// 난독화가 window.foo = ... 를 window[문자열배열] 로 바꾸므로 이름이 텍스트에서 사라지지만
// 런타임에는 정상 동작한다. 정적 검사로는 "죽음"과 "인코딩됨"을 구분할 수 없어 오탐이 난다.
// 실제 검증은 브라우저에서 typeof window[name] === "function" 으로 한다(오버레이 전수 확인 완료).
// 아래 정적 검사는 경고로만 남긴다 — 판단 근거가 아니라 눈에 띄게 하는 용도다.
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from "fs";
import { join, extname, dirname, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { createRequire } from "module";

// CI 잡마다 설치되는 패키지가 달라(워커 잡은 desktop을 설치하지 않는다) 해석 위치가 고정되지 않는다.
// 워크스페이스 안의 가능한 위치를 직접 훑어서 찾는다.
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
// 패키지 내부 진입점은 버전마다 다르다(dist/index.js 등) — 경로를 찍지 말고 각 위치에서 정식 해석을 시킨다
const bases = [
  resolve(root, "package.json"),
  resolve(root, "apps/worker/package.json"),
  resolve(root, "apps/desktop/package.json"),
];
let obfuscator = null;
for (const b of bases) {
  if (!existsSync(b)) continue;
  try {
    const req = createRequire(b);
    const mod = await import(pathToFileURL(req.resolve("javascript-obfuscator")).href);
    obfuscator = mod.default ?? mod;
    break;
  } catch { /* 다음 후보 */ }
}
if (!obfuscator) { console.error("javascript-obfuscator를 찾지 못했습니다. 확인한 위치:", bases); process.exit(2); }

const dir = process.argv[2];
const checkOnly = process.argv.includes("--check");
if (!dir) { console.error("usage: obfuscate-overlays.mjs <dir> [--check]"); process.exit(2); }

const OPTS = {
  compact: true,
  controlFlowFlattening: false,      // 오버레이는 RAF 루프가 많다 — 제어흐름 평탄화는 프레임 비용이 크다
  deadCodeInjection: false,
  debugProtection: false,
  disableConsoleOutput: false,
  identifierNamesGenerator: "mangled",
  renameGlobals: false,              // 전역을 바꾸면 HTML 속성 핸들러가 전부 끊긴다
  selfDefending: false,
  simplify: true,
  splitStrings: true,
  splitStringsChunkLength: 6,
  stringArray: true,
  stringArrayEncoding: ["base64"],
  stringArrayThreshold: 0.9,
  unicodeEscapeSequence: false,
};

// tkwm 치환은 워커가 이 정확한 형태를 정규식으로 찾는다
const TKWM_CSS = /tkwm:"[0-9a-f]+"/;
const TKWM_COMMENT = /<!--tkwm:[0-9a-f]+-->/;
// 도용 표식 — 값이 아니라 이름만 확인한다(의미는 여기 쓰지 않는다)
const MARKERS = ["--cell-aspct", "--seed-gama", "--reel-buffr"];

/** HTML 속성 핸들러가 호출하는 최상위 식별자를 뽑는다. onclick="foo(1)" → foo */
function handlerNames(html) {
  const names = new Set();
  const re = /\son[a-z]+\s*=\s*(["'])([^"']*)\1/gi;
  let m;
  while ((m = re.exec(html))) {
    const body = m[2];
    // 앞에 점이 붙은 건 메서드 호출이다(this.remove() 등) — 전역이 아니라 제외
    const idRe = /(^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g;
    let n;
    while ((n = idRe.exec(body))) {
      const id = n[2];
      if (!["if", "for", "while", "return", "typeof", "function", "catch", "switch"].includes(id)) names.add(id);
    }
  }
  return [...names];
}

/** 난독화 후에도 그 이름이 소스에 선언으로 남아 있는지 */
function nameSurvives(js, name) {
  const decl = new RegExp(`(function\\s+${name}\\s*\\(|\\b(?:var|let|const)\\s+${name}\\b|window\\.${name}\\s*=|${name}\\s*=\\s*function)`);
  return decl.test(js);
}

const files = readdirSync(dir).filter((f) => statSync(join(dir, f)).isFile());
let changed = 0, skipped = 0;
const problems = [];
const warnings = [];

for (const f of files) {
  const p = join(dir, f);
  if (extname(f).toLowerCase() !== ".html") { skipped++; continue; }
  const src = readFileSync(p, "utf8");

  const beforeMarkers = MARKERS.filter((m) => src.includes(m));
  const hadTkwmCss = TKWM_CSS.test(src);
  const hadTkwmComment = TKWM_COMMENT.test(src);
  const handlers = handlerNames(src);

  let failed = false;
  const out = src.replace(/<script(?![^>]*\ssrc=)([^>]*)>([\s\S]*?)<\/script>/gi, (whole, attrs, code) => {
    if (!code.trim()) return whole;
    if (/type\s*=\s*["'](?!text\/javascript)/i.test(attrs)) return whole; // JSON 등 비-JS 블록은 건드리지 않는다
    try {
      // 핸들러 이름을 예약 — 인코딩되면 window.foo 가 window[_0x..] 로 바뀌어
      // 동작은 하지만 정적 검증이 불가능해지고, 이름 변경 옵션이 켜지는 순간 조용히 끊긴다.
      const res = obfuscator.obfuscate(code, {
        ...OPTS,
        reservedNames: handlers,
        reservedStrings: handlers.map((h) => `^${h}$`),
      }).getObfuscatedCode();
      return `<script${attrs}>${res}</script>`;
    } catch (e) {
      problems.push(`${f}: 난독화 실패 — ${e.message}`);
      failed = true;
      return whole;
    }
  });
  if (failed) continue;

  // 속성 핸들러 — 경고만 (인코딩된 경우와 구분 불가)
  const unseen = handlers.filter((h) => !nameSurvives(out, h));
  if (unseen.length) warnings.push(`${f}: 핸들러 이름이 정적으로 안 보임(인코딩 추정) — ${unseen.join(", ")}`);

  // 표식/워터마크 생존 — 여기는 실패 처리
  const lostMarkers = beforeMarkers.filter((m) => !out.includes(m));
  if (lostMarkers.length) problems.push(`${f}: 표식 소실 — ${lostMarkers.length}건`);
  if (hadTkwmCss && !TKWM_CSS.test(out)) problems.push(`${f}: tkwm CSS 형태 깨짐`);
  if (hadTkwmComment && !TKWM_COMMENT.test(out)) problems.push(`${f}: tkwm 주석 형태 깨짐`);

  if (!checkOnly && out !== src) { writeFileSync(p, out); changed++; }
}

console.log(`[obfuscate-overlays] ${dir}: html ${changed}개 처리, 기타 ${skipped}개 유지`);
if (warnings.length) {
  console.log(`[obfuscate-overlays] 참고 ${warnings.length}건 (런타임 확인 대상):`);
  for (const w of warnings) console.log("  · " + w);
}
if (problems.length) {
  console.error("[obfuscate-overlays] 검증 실패:");
  for (const p of problems) console.error("  - " + p);
  process.exit(1);
}
console.log("[obfuscate-overlays] 검증 통과 (도용 표식 / tkwm 워터마크)");
