// 미니게임 공용 규칙 검증 — tsx 없이 돌리려고 ts를 벗겨 임시 mjs로 만든 게 아니라
// ts-node 대신 tsc 출력물을 쓴다. (실행 방법은 아래 npx tsx 참고)
import {
  createAppleBoard, applyAppleMove, appleRectSum, appleHasMove,
  createTilesBoard, applyTilesMove, tilesFirstHits, remainingTiles,
  parseCoord, parseCoordList, rcToCoord, TILES_CHAT, TILES_FULL,
} from "./src/minigame.ts";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

console.log("\n[사과] 시드 재현성");
const a1 = createAppleBoard(12345), a2 = createAppleBoard(12345), a3 = createAppleBoard(99);
ok("같은 시드 = 같은 보드", a1.cells.join(",") === a2.cells.join(","));
ok("다른 시드 = 다른 보드", a1.cells.join(",") !== a3.cells.join(","));
ok("크기 10x17 = 170칸", a1.cells.length === 170 && a1.rows === 10 && a1.cols === 17);
ok("값은 전부 1~9", a1.cells.every((v) => v >= 1 && v <= 9));

console.log("\n[사과] 합10 판정");
const b = createAppleBoard(7);
// 합이 10인 직사각형을 하나 찾아서 실제로 지워지는지 본다
let found = null;
outer:
for (let r1 = 0; r1 < b.rows && !found; r1++)
  for (let c1 = 0; c1 < b.cols; c1++)
    for (let r2 = r1; r2 < b.rows; r2++)
      for (let c2 = c1; c2 < b.cols; c2++)
        if (appleRectSum(b, r1, c1, r2, c2) === 10) { found = [r1, c1, r2, c2]; break outer; }
ok("합10 직사각형이 존재", !!found, JSON.stringify(found));
const before = remainingTiles(b);
const mv = applyAppleMove(b, ...found);
ok("합10이면 제거됨", mv.ok && mv.gained > 0, JSON.stringify(mv).slice(0, 80));
ok("제거 수만큼 남은 수가 줄어듦", remainingTiles(b) === before - mv.gained);
ok("같은 자리 재시도는 실패(이미 0)", !applyAppleMove(b, ...found).ok);

const b2 = createAppleBoard(7);
// 합이 10이 아닌 걸 찾아 거부되는지
let bad = null;
for (let r = 0; r < b2.rows && !bad; r++)
  for (let c = 0; c < b2.cols; c++)
    if (b2.cells[r * b2.cols + c] !== 10 && b2.cells[r * b2.cols + c] !== 1) { bad = [r, c, r, c]; break; }
const badRes = applyAppleMove(b2, ...bad);
ok("합≠10이면 거부 + 보드 불변", !badRes.ok && badRes.reason === "bad_sum" && remainingTiles(b2) === 170);
ok("범위 밖은 out_of_range", applyAppleMove(b2, 0, 0, 99, 99).reason === "out_of_range");
ok("빈 보드는 남은 수 0 + 수 없음", (() => {
  const e = createAppleBoard(1); e.cells.fill(0);
  return remainingTiles(e) === 0 && appleHasMove(e) === false;
})());

console.log("\n[타일] 보드");
const t1 = createTilesBoard(42, TILES_FULL), t1b = createTilesBoard(42, TILES_FULL);
ok("같은 시드 = 같은 보드", t1.cells.join(",") === t1b.cells.join(","));
ok("타일 정확히 200개", remainingTiles(t1) === 200, String(remainingTiles(t1)));
ok("보드 20x30 = 600칸", t1.cells.length === 600);
const tc = createTilesBoard(42, TILES_CHAT);
ok("채팅 보드 10x17, 타일 60", tc.cells.length === 170 && remainingTiles(tc) === 60);

console.log("\n[타일] 4방향 매치");
// 직접 구성: 같은 색을 좌우에 두고 가운데 빈 칸을 찍는다
const man = { kind: "tiles", rows: 3, cols: 5, seed: 0, cells: new Array(15).fill(0) };
man.cells[1 * 5 + 0] = 3; // 왼쪽
man.cells[1 * 5 + 4] = 3; // 오른쪽
const hitRes = applyTilesMove(man, 1, 2);
ok("좌우 같은 색 2방향 → 제거", hitRes.ok && hitRes.gained === 2, JSON.stringify(hitRes));
ok("제거 후 그 칸은 빈 칸", man.cells[1 * 5 + 0] === 0 && man.cells[1 * 5 + 4] === 0);

const man2 = { kind: "tiles", rows: 3, cols: 5, seed: 0, cells: new Array(15).fill(0) };
man2.cells[1 * 5 + 0] = 3;
man2.cells[1 * 5 + 4] = 5; // 다른 색
const noRes = applyTilesMove(man2, 1, 2);
ok("색이 다르면 no_match", !noRes.ok && noRes.reason === "no_match");

const man3 = { kind: "tiles", rows: 5, cols: 5, seed: 0, cells: new Array(25).fill(0) };
man3.cells[2 * 5 + 0] = 3; man3.cells[2 * 5 + 4] = 3;   // 좌우 색3
man3.cells[0 * 5 + 2] = 6; man3.cells[4 * 5 + 2] = 6;   // 상하 색6
const both = applyTilesMove(man3, 2, 2);
ok("두 색이 각각 2방향이면 넷 다 제거", both.ok && both.gained === 4, JSON.stringify(both.gained));

const man4 = { kind: "tiles", rows: 3, cols: 3, seed: 0, cells: new Array(9).fill(0) };
man4.cells[1 * 3 + 1] = 2;
ok("타일이 있는 칸을 찍으면 not_empty", applyTilesMove(man4, 1, 1).reason === "not_empty");
ok("가려진 타일은 첫 타일이 아님", (() => {
  const m = { kind: "tiles", rows: 1, cols: 5, seed: 0, cells: [0, 4, 7, 0, 0] };
  const hits = tilesFirstHits(m, 0, 4);   // 왼쪽으로 스캔하면 7이 먼저
  return hits[2] === 2;
})());

console.log("\n[좌표]");
ok("A1 = (0,0)", JSON.stringify(parseCoord("A1", 10, 17)) === JSON.stringify({ r: 0, c: 0 }));
ok("q10 소문자 = (9,16)", JSON.stringify(parseCoord("q10", 10, 17)) === JSON.stringify({ r: 9, c: 16 }));
ok("범위 밖 R1은 null", parseCoord("R1", 10, 17) === null);
ok("행 0은 null", parseCoord("A0", 10, 17) === null);
ok("쓰레기 문자열은 null", parseCoord("사과", 10, 17) === null);
ok("왕복 변환", rcToCoord(0, 0) === "A1" && rcToCoord(9, 16) === "Q10");
ok("두 좌표 파싱", parseCoordList("B3 D5", 10, 17).length === 2);
ok("구분자 물결·하이픈도 인식", parseCoordList("B3~D5", 10, 17).length === 2 && parseCoordList("B3-D5", 10, 17).length === 2);
ok("잘못된 토큰은 버림", parseCoordList("B3 zz9 D5", 10, 17).length === 2);

console.log(`\n결과: ${pass} pass / ${fail} fail\n`);
process.exit(fail ? 1 : 0);
