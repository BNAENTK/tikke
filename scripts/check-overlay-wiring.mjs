// 오버레이 연결 누락 검사 — 문서로만 남기면 또 빠진다. 배포 전에 기계가 잡는다.
//
// 실제로 났던 사고들:
//  · 신청곡: publish() 가 로컬로만 보내고 클라우드로 안 보내 TTLS 화면이 통째로 비었다
//  · 신청곡: 오버레이 HTML·클라우드 주소는 있는데 오버레이 페이지 카드가 없어 주소를 못 꺼냈다
//  · 여러 건: desktop 과 worker 의 오버레이 HTML 이 어긋나 TTLS 만 옛 파일을 봤다
//  · 여러 건: message 핸들러가 없어 미리보기/테스트 버튼이 먹통이었다
//
// 실행: node scripts/check-overlay-wiring.mjs   (pnpm check:overlays)
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// 경로에 한글이 있어 URL 그대로 쓰면 %EB%B0%94… 로 깨진다 — fileURLToPath 를 반드시 거친다
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DESKTOP_OVERLAYS = join(ROOT, "apps/desktop/public/overlays");
const WORKER_OVERLAYS = join(ROOT, "apps/worker/public/overlay");
const CLOUD_OVERLAY_TS = join(ROOT, "apps/desktop/electron/services/cloud-overlay.ts");
const EVENT_OVERLAY_TSX = join(ROOT, "apps/desktop/src/pages/EventOverlay.tsx");
const SERVICES_DIR = join(ROOT, "apps/desktop/electron/services");
const RENDERER_DIR = join(ROOT, "apps/desktop/src");

// index.html 은 오버레이 목록 페이지지 오버레이가 아니다
const NOT_AN_OVERLAY = new Set(["index.html"]);

/** 렌더러 파일 중 조건을 만족하는 게 하나라도 있는지 */
function anyRendererFile(pred, dir = RENDERER_DIR) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (anyRendererFile(pred, p)) return true; continue; }
    if (!/\.(ts|tsx)$/.test(e.name)) continue;
    if (pred(read(p))) return true;
  }
  return false;
}

const read = (p) => readFileSync(p, "utf8");
const md5 = (p) => createHash("md5").update(readFileSync(p)).digest("hex");

const problems = [];
const warn = [];
const fail = (msg) => problems.push(msg);

// ── 1. desktop 과 worker 의 오버레이 HTML 이 같은가 ────────────────────────
// TTLS 는 worker 사본을 읽는다. desktop 만 고치면 K 화면은 옛 파일이다.
{
  const desk = readdirSync(DESKTOP_OVERLAYS).filter((f) => f.endsWith(".html") && !NOT_AN_OVERLAY.has(f));
  for (const f of desk) {
    const w = join(WORKER_OVERLAYS, f);
    if (!existsSync(w)) { fail(`worker 사본 없음: ${f} — TTLS 에서 못 연다`); continue; }
    if (md5(join(DESKTOP_OVERLAYS, f)) !== md5(w)) {
      fail(`desktop 과 worker 의 ${f} 내용이 다르다 — TTLS 는 옛 파일을 본다`);
    }
  }
}

// ── 2. 오버레이마다 postMessage 핸들러가 있는가 ───────────────────────────
// 없으면 앱의 미리보기·테스트 버튼이 조용히 먹통이 된다.
{
  for (const f of readdirSync(DESKTOP_OVERLAYS).filter((f) => f.endsWith(".html") && !NOT_AN_OVERLAY.has(f))) {
    const src = read(join(DESKTOP_OVERLAYS, f));
    // reload 패치에도 message 리스너가 있어 그것만 있는 경우를 걸러낸다
    const own = src.replace(/\/\* tikke-reload-patch \*\/[\s\S]*?<\/script>/, "");
    if (!/addEventListener\(\s*["']message["']/.test(own)) {
      warn.push(`${f}: postMessage 핸들러가 없다 — 미리보기/테스트 버튼이 안 먹는다`);
    }
  }
}

// ── 3. 오버레이를 화면에서 꺼낼 수 있는가 ────────────────────────────────
// 신청곡 사고: HTML·클라우드 주소·서버 배선은 다 있는데 오버레이 페이지 카드도, 전용 페이지도
// 없어 사용자가 주소를 꺼낼 방법이 아예 없었다. 안내 문서에는 "복사하세요" 라고 적혀 있었다.
//
// 라벨 문자열만 보면 오탐이 난다 — 어떤 화면은 아무 주소에서 룸키만 뽑아 직접 조립한다
// (MiniGameVersus). 그래서 "오버레이 이름이 렌더러 어딘가에 등장하는가" 로 본다.
{
  const cloud = read(CLOUD_OVERLAY_TS);
  const eventOverlaySrc = read(EVENT_OVERLAY_TSX);
  const labels = [...cloud.matchAll(/"([^"]+)":\s*`\$\{base\}\/([a-z0-9-]+)/g)]
    .map((m) => ({ label: m[1], name: m[2] }));
  if (!labels.length) fail("cloud-overlay.ts 에서 오버레이 주소 목록을 못 읽었다 — 이 검사 자체가 낡았다");

  for (const { label, name } of labels) {
    if (!existsSync(join(DESKTOP_OVERLAYS, `${name}.html`))) {
      fail(`cloud-overlay.ts 의 "${label}" 이 없는 파일을 가리킨다: ${name}.html`);
    }
  }
  // 사용자가 주소에 닿는 길은 둘 중 하나다.
  //   ① 오버레이 페이지 카드 (path: "/overlay/<이름>")
  //   ② 전용 페이지가 getUrls() 를 불러 그 라벨로 주소를 꺼낸다
  // 신청곡은 둘 다 없었다 — 페이지에 이름은 적혀 있었지만 주소를 꺼내지 않았다.
  // 그래서 "라벨이 어딘가 등장하는가" 로는 못 잡는다. 꺼내는 행위를 봐야 한다.
  for (const { label, name } of labels) {
    const hasCard = eventOverlaySrc.includes(`"/overlay/${name}"`);
    const hasPage = anyRendererFile((src) => src.includes("getUrls") && src.includes(`"${label}"`));
    // ③ 룸키만 뽑아 주소를 직접 조립하는 화면 (MiniGameVersus 방식)
    const hasBuilt = anyRendererFile((src) => src.includes(`/overlay/${name}?room=`));
    if (!hasCard && !hasPage && !hasBuilt) {
      fail(`"${label}"(${name}): 오버레이 페이지 카드도, 주소를 꺼내는 화면도 없다 — 사용자가 주소를 얻을 수 없다`);
    }
  }
}

// ── 4. 오버레이로 상태를 쏘는 서비스가 클라우드로도 보내는가 ──────────────
// 오늘 신청곡이 통째로 비어 있던 원인. 로컬만 보내면 TTLS 는 아무것도 못 받는다.
{
  const EXEMPT = new Set([
    // 로컬 전용이 맞는 것들만 여기 둔다. 추가할 땐 이유를 적을 것.
    "overlay-server.ts",   // 서버 자신
    "cloud-overlay.ts",    // 클라우드 쪽 구현
  ]);
  for (const f of readdirSync(SERVICES_DIR).filter((f) => f.endsWith(".ts"))) {
    if (EXEMPT.has(f)) continue;
    const src = read(join(SERVICES_DIR, f));
    if (!/overlayServer\.broadcast\s*\(/.test(src)) continue;
    if (!/cloudOverlayService\.broadcast/.test(src)) {
      fail(`${f}: overlayServer.broadcast 만 쓰고 클라우드로 안 보낸다 — TTLS 화면이 빈다`);
    }
  }
}

// ── 결과 ──────────────────────────────────────────────────────────────────
for (const w of warn) console.log(`  경고  ${w}`);
for (const p of problems) console.log(`  실패  ${p}`);
if (problems.length) {
  console.log(`\n오버레이 연결 검사 ${problems.length}건 실패${warn.length ? ` (경고 ${warn.length}건)` : ""}`);
  process.exit(1);
}
console.log(`오버레이 연결 검사 통과${warn.length ? ` (경고 ${warn.length}건)` : ""}`);
