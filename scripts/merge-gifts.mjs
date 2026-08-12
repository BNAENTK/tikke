// 틱피니티 공개 목록의 신규 선물을 정적 선물 데이터에 **추가**한다.
//
// 규칙 셋 — 어기면 기존 동작이 깨진다.
//  1) 삭제 금지. 로컬 1,889개 ⊅ API 902개 — API 에 없는 1,432개는 구형/지역 선물이고
//     tiklive.ts 가 정적 폴백으로 그대로 쓴다.
//  2) 기존 항목 수정 금지. 이름·다이아·이미지가 바뀌면 giftDedup 의 그룹 키가 바뀌어
//     대표 giftId 가 흔들리고, 사용자가 저장해 둔 사운드 룰이 안 맞게 된다.
//     최신 이름/가격은 앱이 켜져 있을 때 라이브 목록이 덮어쓴다.
//  3) 기존 그룹의 대표를 빼앗는 신규는 제외. 그룹 대표 = 같은 (이름|다이아|이미지) 중 최소 id 라
//     신규 id 가 더 작으면 대표가 바뀐다(실측 35건). 그런 선물은 화면에 이미 같은 게 보이므로
//     빼도 잃는 게 없다.
//
// 사용: node scripts/merge-gifts.mjs          (미리보기)
//       node scripts/merge-gifts.mjs --write  (실제 반영)
import { readFileSync, writeFileSync } from "node:fs";

const API = "https://tikfinity.zerody.one/api/getAllGifts?lang=ko";
const DESKTOP = new URL("../apps/desktop/", import.meta.url);
const JSON_PATH = new URL("public/overlays/gifts.json", DESKTOP);
const TS_PATH = new URL("src/data/tiktokGifts.ts", DESKTOP);
const WRITE = process.argv.includes("--write");

const local = JSON.parse(readFileSync(JSON_PATH, "utf8"));
const tsSrc = readFileSync(TS_PATH, "utf8");

const res = await fetch(API, { headers: { "User-Agent": "Mozilla/5.0 Chrome/136.0.0.0", Accept: "application/json" } });
if (!res.ok) { console.error(`선물 API 응답 ${res.status}`); process.exit(1); }
const api = await res.json();
if (!Array.isArray(api)) { console.error("선물 API 응답이 배열이 아님"); process.exit(1); }

const key = (n, d, img) => `${n}|${d}|${img}`;
const byId = new Map(local.map((g) => [g.i, g]));
const minIdByKey = new Map();
for (const g of local) {
  const k = key(g.n, g.d, g.img);
  const cur = minIdByKey.get(k);
  if (cur === undefined || g.i < cur) minIdByKey.set(k, g.i);
}

const add = [];
let skippedSteal = 0;
for (const g of api) {
  const i = typeof g.id === "number" ? g.id : 0;
  const n = typeof g.name === "string" ? g.name : "";
  if (i <= 0 || !n) continue;
  if (byId.has(i)) continue;                       // 규칙 2 — 기존은 손대지 않는다
  const d = typeof g.diamond_count === "number" ? g.diamond_count : 0;
  const urls = g.image?.url_list;
  const img = Array.isArray(urls) && typeof urls[0] === "string" ? urls[0] : "";
  const cur = minIdByKey.get(key(n, d, img));
  if (cur !== undefined && i < cur) { skippedSteal++; continue; }   // 규칙 3
  add.push({ i, n, d, img });
}

console.log(`로컬 ${local.length}개 · API ${api.length}개`);
console.log(`추가 ${add.length}개 · 대표를 빼앗아 제외한 것 ${skippedSteal}개`);
console.log("추가 샘플:", add.slice(0, 6).map((g) => `${g.n}(${g.d})`).join(", "));

if (!WRITE) { console.log("\n미리보기만 함. 실제 반영은 --write"); process.exit(0); }
if (add.length === 0) { console.log("추가할 것 없음"); process.exit(0); }

// gifts.json — 뒤에 붙인다(순서는 소비자가 안 따진다)
const merged = [...local, ...add];
writeFileSync(JSON_PATH, JSON.stringify(merged), "utf8");

// tiktokGifts.ts — 배열 리터럴 끝(`];`)에 같은 항목을 필드명만 바꿔 붙인다
const rows = add.map((g) => JSON.stringify({ id: g.i, name: g.n, diamondCount: g.d, image: g.img })).join(",");
const at = tsSrc.lastIndexOf("];");
if (at < 0) { console.error("tiktokGifts.ts 에서 배열 끝을 못 찾음"); process.exit(1); }
const nextTs = tsSrc.slice(0, at) + "," + rows + tsSrc.slice(at);
writeFileSync(TS_PATH, nextTs.replace(/^(\/\/ .*?)\d+개\)/m, `$1${merged.length}개)`), "utf8");

console.log(`\ngifts.json ${local.length} → ${merged.length}`);
console.log(`tiktokGifts.ts 에 ${add.length}개 추가`);
