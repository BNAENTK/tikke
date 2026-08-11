// 임의 퍼센타일(캐논 외) 값이 계산에 새어 들어가는지 기계 검사.
//
// 배경: owner_rank.gap 의 목표%는 앵커마다 달라 22·25·67·85% 같은 행이 정상적으로 쌓인다.
// 그 값들은 서빙 대상이 아닌데도 "인원 역산 / 겨냥 힌트 / 정합성 기준" 계산에 섞여 들어가면
// N 이 무너지고 정상 컷이 폐기된다(2026-08-11 A2: 캐논 4칸 전부 폐기, 1%·60% 빈칸).
// 한 번 고쳐도 새 계산이 추가되면 같은 실수가 반복되므로 검사로 고정한다.
import { readFileSync } from "node:fs";

const FILES = [
  { path: "apps/worker/src/routes/cutoffs.ts", guard: "canonOf", fns: ["estimateLeagueSize", "dropIncoherentMeasures"] },
  { path: "apps/worker/src/lib/rank-cron.ts",  guard: "canonPctsOf", fns: ["fetchLeagueSizeEstimates", "fetchCutHints"] },
];

let bad = 0;
for (const f of FILES) {
  const src = readFileSync(f.path, "utf8");
  for (const fn of f.fns) {
    const start = src.indexOf(`function ${fn}`);
    if (start < 0) { console.log(`  경고  ${f.path}: ${fn} 를 못 찾음(이름이 바뀌었나?)`); bad++; continue; }
    // 함수 본문 대략 범위 — 다음 최상위 function 선언까지
    const next = src.indexOf("\nfunction ", start + 10);
    const body = src.slice(start, next > 0 ? next : start + 4000);
    if (!body.includes(f.guard)) {
      console.log(`  실패  ${f.path}: ${fn} 이 ${f.guard} 로 캐논을 거르지 않는다`);
      bad++;
    }
  }
}
console.log(bad === 0 ? "캐논 전용 검사 통과" : `캐논 전용 검사 실패 ${bad}건`);
process.exit(bad === 0 ? 0 : 1);
