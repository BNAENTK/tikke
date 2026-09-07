// 리그 조각컷의 캐논 퍼센타일 표 — 워커(수집 겨냥)·워커(서빙)·앱(하베스터)의 단일 출처
//
// 전에는 league-discovery.ts 와 routes/cutoffs.ts 에 같은 표가 따로 있었다. 2026-08-27 에
// A 유지컷이 60%→50% 로 바뀌었을 때 두 곳을 따로 고쳐야 했고, 앱까지 사본이 생기면
// 다음 변경 때 반드시 어긋난다. 그래서 여기 하나로 모은다.
//
// **표가 둘인 건 실수가 아니다.** 겨냥용과 서빙용은 일부러 다르다.
//  - 겨냥(collect)은 "지금 실제로 안내가 오는 자리"만 찔러야 한다. 안 오는 자리를 찾는 건 낭비다.
//  - 서빙(serve)은 되돌아갈 때를 대비해 옛 자리도 받아 둔다. 빈칸보다 낫기 때문이다.
// 합치지 말 것 — 합치면 둘 중 하나가 반드시 틀어진다.

/** 겨냥용. A 는 50 만(60 은 2026-08-27 이전 값), 500 은 D 와 같은 [10,20]. */
const COLLECT_GROUPS: Array<{ min: number; max: number; pcts: number[] }> = [
  { min: 1800, max: 2000, pcts: [1, 10, 20, 50] },
  { min: 1100, max: 1500, pcts: [1, 10, 20, 70] },
  { min: 600, max: 1000, pcts: [10, 20, 80] },
  { min: 100, max: 500, pcts: [10, 20] },
];

/** 서빙용. A 는 50·60 공존, 500 은 C 취급이라 80 을 포함한다. */
const SERVE_GROUPS: Array<{ min: number; max: number; pcts: number[] }> = [
  { min: 1800, max: 2000, pcts: [1, 10, 20, 50, 60] },
  { min: 1100, max: 1500, pcts: [1, 10, 20, 70] },
  { min: 600, max: 1000, pcts: [10, 20, 80] },
  { min: 500, max: 500, pcts: [10, 20, 80] },
  { min: 100, max: 400, pcts: [10, 20] },
];

const pick = (groups: Array<{ min: number; max: number; pcts: number[] }>, ct: number): number[] =>
  groups.find((g) => ct >= g.min && ct <= g.max)?.pcts ?? [];

/** 수집 겨냥에 쓸 캐논 % */
export const canonPctsOf = (ct: number): number[] => pick(COLLECT_GROUPS, ct);

/** 서빙이 읽는 % */
export const servedPctsOf = (ct: number): number[] => pick(SERVE_GROUPS, ct);

/**
 * 저장해도 되는 퍼센타일인지. **적재 가드**가 쓴다.
 *
 * 두 표의 합집합이다. 겨냥 표만으로 막으면 A 가 60% 로 되돌아간 날 서빙이 찾는 행이
 * 아예 안 쌓이고, 서빙 표만으로 막으면 겨냥이 쓰는 자리를 놓친다.
 * 이 밖의 값(실측된 p3·p9·p92~94 같은 것)은 서빙이 어차피 버리므로 저장할 이유가 없다.
 */
export const isStorablePct = (ct: number, pct: number): boolean =>
  canonPctsOf(ct).includes(pct) || servedPctsOf(ct).includes(pct);
