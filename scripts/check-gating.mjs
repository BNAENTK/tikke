// 제품 게이팅 누락 검사 — tikke 와 yukke 는 한 코드베이스에서 갈리는 별개 앱이다.
// 게이팅을 빠뜨리면 tikke 사용자 화면에 유튜브 전용 기능이 튀어나온다.
//
// 실제로 났던 사고들:
//  · yukke 전용 화면을 만들고 YOUTUBE_ONLY_PAGES 에 안 넣어 tikke 에도 보였다
//  · 게이팅 id 를 실재하지 않는 이름으로 적어 아무것도 안 걸러졌다
//  · app.getName() 이 두 제품 모두 "@tikke/desktop" 이라 userData 를 공유했다
//    (설정·로그인이 섞이고 둘을 동시에 못 켰다)
//
// 새 화면·오버레이를 추가하면 아래 목록 중 하나에 반드시 넣어야 한다.
// 분류를 안 하면 이 검사가 막는다 — "깜빡했다" 를 기계가 잡는 게 요점이다.
//
// 실행: node scripts/check-gating.mjs   (pnpm check:gating)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// 경로에 한글이 있어 URL 그대로 쓰면 깨진다 — fileURLToPath 를 반드시 거친다
const ROOT = fileURLToPath(new URL("..", import.meta.url));
// 윈도우 체크아웃은 CRLF 다. 줄바꿈으로 자르는 검사가 조용히 빗나가지 않게 먼저 정규화한다.
const CR = String.fromCharCode(13);
const read = (p) => readFileSync(join(ROOT, p), "utf8").split(CR).join("");

const SIDEBAR = read("apps/desktop/src/components/Sidebar.tsx");
const PLATFORM = read("apps/desktop/src/hooks/usePlatform.ts");
const EVENT_OVERLAY = read("apps/desktop/src/pages/EventOverlay.tsx");
const YUKKE_BUILD = read("apps/desktop/electron-builder.yukke.json");
const DESKTOP_PKG = read("apps/desktop/package.json");

const problems = [];
const fail = (m) => problems.push(m);

// ── 분류표 ────────────────────────────────────────────────────────────────
// 여기 없는 id 가 나타나면 검사가 실패한다. 새로 만들면 둘 중 하나에 넣어라.

/** 유튜브(yukke) 전용 화면 — tikke 에서 숨겨야 한다 */
const YUKKE_PAGES = new Set(["yukkestudio", "points", "yukkeguide"]);

/** 틱톡(tikke) 전용 화면 — yukke 에서 숨겨야 한다 */
const TIKTOK_PAGES = new Set(["leaguecutoffs", "leagueranking", "roomobserver", "autolike"]);

/** 양쪽 공통 화면 */
const SHARED_PAGES = new Set([
  "dashboard", "whatsnew", "eventoverlay", "topdonor", "designgallery", "subtitle",
  "translation", "menuboard", "timer", "giphybrowser", "videorules", "trollgift",
  "sounds", "soundbrowser", "giftsound", "ytmp3", "songrequest", "tts", "dbmeter",
  "semantle", "choseong", "drawquiz", "fruitbox", "minigame-apple", "minigame-tiles",
  "giftbrowser", "cohost", "voicecmd", "commands", "eventlog", "chat", "gifts",
  "viewercrm", "ev-redcarpet", "broadcasthistory", "giftfx", "adminblocked", "deck",
  "integrations", "gta5", "settings", "overlays", "buildinfo",
]);

/** 유튜브(yukke) 전용 오버레이 — 카드에 youtubeOnly: true 가 있어야 한다 */
const YUKKE_OVERLAYS = new Set([
  "point-gauge", "unified-chat", "avatar-chat", "scoreboard", "bingo",
  "ending-credits", "led-board",
]);

/**
 * 유튜브 전용 서비스의 설정 기본값 — tikke 사용자에게 동작이 새면 안 된다.
 * 파일 안에서 이 문자열이 그대로 보여야 한다.
 */
const OFF_BY_DEFAULT = [
  ["apps/desktop/electron/services/points-service.ts", "enabled: false", "포인트 집계"],
  ["apps/desktop/electron/services/settings.ts", 'toonationAlertUrl: ""', "투네이션 알림창 주소"],
  ["apps/desktop/electron/services/settings.ts", 'depositToken: ""', "계좌 입금 토큰"],
  ["apps/desktop/electron/services/settings.ts", 'twitchChannel: ""', "트위치 채널"],
  ["apps/desktop/electron/services/settings.ts", 'chzzkChannel: ""', "치지직 채널"],
  ["apps/desktop/electron/services/settings.ts", 'soopChannel: ""', "SOOP 채널"],
];

// ── 1. 사이드바 화면이 전부 분류돼 있나 ────────────────────────────────────
const pageIds = new Set([
  ...[...SIDEBAR.matchAll(/\{\s*id:\s*"([a-z0-9-]+)"/g)].map((m) => m[1]),
  ...[...SIDEBAR.matchAll(/id:\s*"([a-z0-9-]+)" as SidebarPage/g)].map((m) => m[1]),
]);
for (const id of pageIds) {
  if (!YUKKE_PAGES.has(id) && !TIKTOK_PAGES.has(id) && !SHARED_PAGES.has(id)) {
    fail(`화면 "${id}" 가 분류되지 않았다 — check-gating.mjs 의 YUKKE_PAGES / TIKTOK_PAGES / SHARED_PAGES 중 하나에 넣어라`);
  }
}

// ── 2. 분류가 실제 게이팅 목록과 일치하나 ──────────────────────────────────
const listOf = (name) => {
  const m = new RegExp(`${name}\\s*=\\s*\\[([^\\]]*)\\]`).exec(PLATFORM);
  return m ? new Set([...m[1].matchAll(/"([a-z0-9-]+)"/g)].map((x) => x[1])) : new Set();
};
const gatedYukke = listOf("YOUTUBE_ONLY_PAGES");
const gatedTiktok = listOf("TIKTOK_ONLY_PAGES");

for (const id of YUKKE_PAGES) {
  if (!gatedYukke.has(id)) fail(`yukke 전용 화면 "${id}" 가 YOUTUBE_ONLY_PAGES 에 없다 — tikke 에도 보인다`);
  if (!pageIds.has(id)) fail(`YUKKE_PAGES 의 "${id}" 는 사이드바에 없는 화면이다 — 오타이거나 지워진 화면`);
}
for (const id of TIKTOK_PAGES) {
  if (!gatedTiktok.has(id)) fail(`틱톡 전용 화면 "${id}" 가 TIKTOK_ONLY_PAGES 에 없다 — yukke 에서 빈 화면이 뜬다`);
}
// 게이팅 목록에만 있고 실재하지 않는 id — 과거에 실제로 있었다
for (const id of gatedYukke) {
  if (!pageIds.has(id)) fail(`YOUTUBE_ONLY_PAGES 의 "${id}" 가 사이드바에 없다 — 아무것도 안 걸러진다`);
}
for (const id of gatedTiktok) {
  if (!pageIds.has(id)) fail(`TIKTOK_ONLY_PAGES 의 "${id}" 가 사이드바에 없다 — 아무것도 안 걸러진다`);
}

// ── 3. 오버레이 카드 게이팅 ────────────────────────────────────────────────
// 카드 하나를 통째로 잘라 그 안에 youtubeOnly 가 있는지 본다.
const cards = EVENT_OVERLAY.split(/\n  \{\n/).slice(1);
const cardFlag = new Map();
for (const c of cards) {
  const id = /^\s*id:\s*"([a-z0-9-]+)"/m.exec(c)?.[1];
  if (!id) continue;
  cardFlag.set(id, /youtubeOnly:\s*true/.test(c));
}
for (const id of YUKKE_OVERLAYS) {
  if (!cardFlag.has(id)) { fail(`YUKKE_OVERLAYS 의 "${id}" 카드가 EventOverlay 에 없다`); continue; }
  if (!cardFlag.get(id)) fail(`yukke 전용 오버레이 "${id}" 카드에 youtubeOnly: true 가 없다 — tikke 오버레이 목록에 뜬다`);
}
for (const [id, flagged] of cardFlag) {
  if (flagged && !YUKKE_OVERLAYS.has(id)) {
    fail(`오버레이 "${id}" 에 youtubeOnly 가 붙었는데 분류표에 없다 — YUKKE_OVERLAYS 에 넣어라`);
  }
}

// ── 4. tikke 로 동작이 새지 않나 (기본값 꺼짐) ─────────────────────────────
for (const [file, needle, what] of OFF_BY_DEFAULT) {
  if (!read(file).includes(needle)) {
    fail(`${what} 기본값이 바뀌었다 (${file} 에 \`${needle}\` 없음) — tikke 사용자에게 기능이 샌다`);
  }
}

// ── 5. 두 앱의 정체성이 갈려 있나 ──────────────────────────────────────────
// 이게 없으면 userData(%APPDATA%)를 공유해 설정·로그인이 섞이고 동시에 못 켠다.
let yb;
try { yb = JSON.parse(YUKKE_BUILD); } catch { yb = null; }
if (!yb) {
  fail("electron-builder.yukke.json 을 읽을 수 없다");
} else {
  const em = yb.extraMetadata ?? {};
  if (!em.name || !em.productName) {
    fail("electron-builder.yukke.json 에 extraMetadata.name / productName 이 없다 — Tikke 와 userData 를 공유하게 된다");
  }
  if (em.name && em.name === JSON.parse(DESKTOP_PKG).name) {
    fail("extraMetadata.name 이 tikke 와 같다 — userData 가 안 갈린다");
  }
  if (yb.appId === "com.tikke.desktop") fail("yukke 의 appId 가 tikke 와 같다");
  if (yb.publish?.repo === "tikke-download") fail("yukke 가 tikke 저장소로 발행한다 — 업데이트가 섞인다");
}
// tikke 쪽에 productName 을 넣으면 기존 사용자 설정 경로가 바뀐다(날아간다)
const tikkePkg = JSON.parse(DESKTOP_PKG);
if (tikkePkg.productName) {
  fail("apps/desktop/package.json 에 productName 이 생겼다 — 기존 tikke 사용자의 userData 경로가 바뀌어 설정이 날아간다");
}

// ── 결과 ──────────────────────────────────────────────────────────────────
for (const p of problems) console.log(`  실패  ${p}`);
if (problems.length) {
  console.log(`\n제품 게이팅 검사 ${problems.length}건 실패`);
  process.exit(1);
}
console.log(`제품 게이팅 검사 통과 (화면 ${pageIds.size}개 / 오버레이 ${cardFlag.size}개)`);
