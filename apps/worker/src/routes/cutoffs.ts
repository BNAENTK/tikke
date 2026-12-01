// 리그 조각컷 API — Tikke Supabase 직접 쿼리 (Cloudflare Cache 적용)
//
// 재구성 원칙 (실데이터 검증 기반):
//  1) 실측만 낸다. 추정 단계(시간 정규화·진행률 추정·곡선 보간·단조 리프트)는 전부 없앴다 —
//     라운드 초반에 실제의 1/50까지 벗어나 "틀린 숫자"가 됐다. 값이 없으면 빈칸이 낫다.
//  2) 지난 회차 행 배제 — round_end_at이 지금보다 과거면 그 행은 이미 끝난 회차 값이다.
//  3) 순위 목표 행(beNumberX 변종) 배제 — 상위 앵커의 자기 점수가 컷으로 둔갑해 값이 폭등한다.
//  4) 컷은 owner_score + gap_amount로 다시 계산한다. 저장된 cutoff_score는 다른 시점 값으로 덮인 행이 있다.
//  5) 앵커 에코 제거 — 동일 컷이 넓은 퍼센타일 범위(스팬 25%p+, 4개+)에 복제된 것은
//     곡선 위의 점이 아니라 한 앵커의 점수가 라벨만 바뀌며 반복 기록된 것.
//  6) 컷은 하루 중 상승만 하므로 퍼센타일별 MAX 채택. 어제 동일 % 대비 3배 초과는 이상치로 버리고,
//     리셋 직후 섞여 들어오는 이전 라운드 잔재도 버린다.
import { servedPctsOf } from "../../../../packages/shared/src/league";
import { CORS_HEADERS } from "../lib/cors";
import type { Env } from "../lib/auth";

const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";
// 응답 구조를 바꿀 때마다 v를 올릴 것 — 안 올리면 배포 후에도 이전 형태가 계속 서빙된다.
// (v4→v5: 18리그 항상 출력 + class 레벨 tier 필드 추가)
// v7: 실측 정합성 검사 추가 — 순위표와 어긋나는 썩은 컷을 버리고 순위표로 다시 채운다.
// v15: 어제 대비 과소값 폐기 가드 추가
const CACHE_KEY = "https://tikke-worker.tikke.workers.dev/league/cutoffs?v=36";
const CACHE_TTL = 120; // 2분 — 수집 주기(5분)보다 짧게 둬 값이 늦게 반영되지 않게

// gzip 을 **명시적으로** 요청한다. Workers fetch 는 Accept-Encoding 을 자동으로 안 붙인다.
// 실측: 순위표 1000행이 138KB → 32KB. Supabase 전송량이 한도의 4배였던 주된 이유다.
const SB_HEADERS = { "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}`, "Accept-Encoding": "gzip" };

// ── 순위표 기반 컷 산출 ─────────────────────────────────────────────────────
// 안내 문구 역산은 앵커 한 명당 구간 하나뿐이라 빈칸이 남는다. 순위표가 있으면
// 백분위 위치의 점수가 곧 컷이므로 한 번의 관측으로 모든 구간을 채울 수 있다.
interface RankRow { class_type: number | null; rank: number; score: number }

// 최근 갱신분만 쓴다. 옛 행은 리그 라벨이 풀 키로 잘못 붙던 시절 것이 섞여 있고
// (A1 목록에 203명이 잡혀 백분위가 통째로 어긋났다), 순위 자체도 오래되면 의미가 없다.
const RANK_FRESH_MS = 30 * 60 * 1000;

// freshOnly=false는 어제 기준값용 — 어제 순위표는 당연히 30분 밖이므로 신선도를 걸면 안 된다.
/**
 * 그 순위표가 언제 갱신됐는지. 앵커 팁이 없어 순위표에서 계산한 컷의 측정 시각으로 쓴다.
 * 순위표는 5분 크론이 통째로 새로 쓰므로 리그별로 나눌 필요가 없다.
 */
let lastRankTableAt: string | null = null;

async function fetchRankTable(day: string, freshOnly = true): Promise<Map<number, number[]>> {
  const byClass = new Map<number, number[]>();
  let newest = "";
  const since = new Date(Date.now() - RANK_FRESH_MS).toISOString();
  const freshFilter = freshOnly ? `&updated_at=gte.${since}` : "";
  // 응답을 Cloudflare 쪽에 캐시해 **Supabase 로 나가는 전송량**을 줄인다. 값 계산은 그대로다.
  //
  // 어제 순위표는 하루 종일 바뀌지 않는데 매 요청 6페이지(252KB)를 새로 받고 있었다.
  // 오늘 분도 5분 주기 수집이라 60초 캐시로는 값이 늦지 않는다.
  // 신선 목록(freshOnly)은 `since` 가 매초 달라져 URL 이 매번 바뀌므로 캐시 대상이 아니다.
  //
  // 실측(2026-08-19): Supabase 무료 한도 5GB 대비 19.77GB 사용 중이었고,
  // 그중 서빙 경로의 순위표 조회가 하루 ~360MB 였다.
  const isYesterday = day !== new Date(Date.now() + KST_OFFSET).toISOString().slice(0, 10);
  const cacheTtl = freshOnly ? 0 : (isYesterday ? 21600 : 60);
  try {
    for (let offset = 0; offset < 8000; offset += 1000) {
      const res = await fetch(
        // region=kr만 — 리그 순위표는 지역별로 갈리는데 해외 앵커를 프로브하면 그 지역 목록이
        // 한국 리그로 저장돼 있었다(2026-08-02 A1 1위가 2,197,445, 실제 한국 1위는 585,100).
        `${SB_URL}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${day}&class_type=not.is.null&region=eq.kr${freshFilter}&select=class_type,rank,score,updated_at&order=class_type.asc,rank.asc&limit=1000&offset=${offset}`,
        // cacheTtl 을 그냥 걸면 429/5xx 도 같이 캐시된다 — 어제 분은 최대 6시간 동안
        // 빈 순위표로 계산될 수 있다. 성공 응답만 캐시하고 오류는 즉시 다시 묻는다.
        cacheTtl > 0
          ? { headers: SB_HEADERS, cf: { cacheTtlByStatus: { "200-299": cacheTtl, "300-399": 0, "400-599": 0 }, cacheEverything: true } }
          : { headers: SB_HEADERS },
      );
      if (!res.ok) break;
      const rows = (await res.json()) as RankRow[];
      if (!Array.isArray(rows) || !rows.length) break;
      for (const r of rows) {
        const upd = (r as unknown as { updated_at?: string }).updated_at;
        if (freshOnly && upd && upd > newest) newest = upd;
        const ct = Number(r.class_type);
        const score = Number(r.score);
        if (!Number.isFinite(ct) || !Number.isFinite(score) || score <= 0) continue;
        const arr = byClass.get(ct) ?? [];
        arr.push(score);
        byClass.set(ct, arr);
      }
      if (rows.length < 1000) break;
    }
  } catch { /* 순위표 없으면 기존 방식만 쓴다 */ }
  for (const arr of byClass.values()) arr.sort((a, b) => b - a); // 점수 내림차순
  // 오늘 신선 목록에서만 기억한다. 어제 표(freshOnly=false)의 시각을 담으면
  // 오늘 값에 어제 시각이 붙는다.
  if (freshOnly && newest) lastRankTableAt = newest;
  return byClass;
}

// TikTok은 순위표를 상위 99명까지만 준다. 리그 전체 인원(N)을 모르면 백분위 위치를 못 잡는다
// (99명 기준으로 계산하면 실제의 2배쯤 높게 나온다). 그래서 실측 컷으로 N을 역산한다:
// 어떤 실측이 "상위 P%의 컷 = C"라고 알려주면, 순위표에서 C의 위치가 곧 P%의 위치이므로
// N ≈ 그 위치 ÷ (P/100). 여러 실측이 있으면 중위값을 쓴다.
// ct 를 받아 **캐논 퍼센타일만** 재료로 쓴다.
//
// owner_rank.gap 의 목표%는 앵커마다 달라서 22·25·67·85% 같은 임의 퍼센타일 행이 정상적으로 쌓인다.
// 그 값들은 서빙에 쓰지 않는데도 인원 역산에는 섞여 들어와 N 을 무너뜨렸고, N 이 무너지면
// 위치 계산·상한 가드·정합성 가드가 줄줄이 틀린다(2026-08-11 A2: 정상값 4개가 전부 폐기됨).
// 호출부마다 걸러 주기를 기대하면 언젠가 빠뜨린다 — 함수 안에서 강제한다.
/**
 * 채택된 실측 한 칸. `at` 은 그 값을 만든 측정 시각(created_at)이다.
 * 하위 컷(60·70·80%)은 앵커 팁으로만 얻어 갱신이 드문드문한데, 피크 시간대엔 분당 1% 넘게 오른다
 * (실측 2026-08-26 B2 70%: 5분에 +8.1%). 값만 내보내면 15분 전 숫자를 지금 값으로 읽는다.
 */
type Best = { cut: number; at?: string };

function estimateLeagueSize(ct: number, scores: number[], measured: Map<number, Best>): number | null {
  const canonSet = new Set(canonOf(ct));
  const sizes: number[] = [];
  for (const [pct, v] of measured) {
    if (!canonSet.has(pct)) continue;
    // 1% 구간은 위치가 1~2위라 인원이 조금만 달라도 역산이 수천까지 튄다 — 재료로 쓰지 않는다.
    // (실측: 같은 리그에서 10%·20%는 N≈140으로 일치하는데 1%만 N≈4600이 나왔다.)
    if (!(v.cut > 0) || pct < 10) continue;
    // 내림차순 목록에서 컷 이상인 인원 수 = 그 컷의 순위 위치
    let pos = 0;
    while (pos < scores.length && scores[pos] >= v.cut) pos++;
    if (pos <= 0 || pos >= scores.length) continue; // 목록 밖이면 위치를 못 믿는다
    sizes.push(pos / (pct / 100));
  }
  if (!sizes.length) return null;
  sizes.sort((a, b) => a - b);
  const n = Math.round(sizes[Math.floor(sizes.length / 2)]);
  return n >= scores.length ? n : null; // 전체가 목록보다 작을 수는 없다
}

// 실측 컷 하나가 썩으면 그 칸만 틀리고 끝나지 않는다. 단조 검사(dropInversions)가
// "1% 컷 < 10% 컷"을 모순으로 보고 **멀쩡한 쪽**을 지워 빈칸까지 만든다
// (2026-08-04 실측 B3: 1%가 21,612 로 썩어 있어 — 외부 기준 74,463 — 순위표로 계산한
//  정확한 10%(26,230, 외부 26,231)가 역전으로 버려졌다).
//
// 그래서 단조 검사 전에 실측 자체를 검증한다. 컷이 "상위 P%"라면 순위표에서 그 점수 이상인
// 인원이 P% 여야 하므로 리그 인원이 역산된다. 같은 리그의 다른 실측들이 가리키는 인원과
// 크게 어긋나는 컷은 값이 썩은 것이다 — 버리면 순위표가 그 칸을 대신 채운다.
// 기준을 세운 실측이 여럿이면 기준을 믿을 수 있으므로 이탈 판정을 좁게, 하나뿐이면 넓게 잡는다.
// 목록 안에 드는 실측이 하나뿐인 리그가 흔해서(유지컷은 대부분 목록 밖) 2표를 요구하면
// 정작 썩은 값이 있는 리그가 검사에서 빠진다(2026-08-04 B3: 목록 안 실측이 20% 하나뿐).
const MEASURE_SUSPECT_X = 4;      // 2표 이상일 때
const MEASURE_SUSPECT_X1 = 8;     // 1표뿐일 때 — 근거가 약하니 더 확실한 이탈만 버린다

function dropIncoherentMeasures(
  scores: number[], best: Map<number, Best>, freshBest: Map<number, Best>,
  ct: number, drops?: Drop[],
): void {
  // 위치를 믿을 수 있는(목록 안에 드는) 실측만 재료로 쓴다. 1% 구간은 위치가 1~2위라
  // 인원이 조금만 달라도 역산이 수천까지 튀므로 기준을 세우는 데는 쓰지 않는다(판정 대상이기는 하다).
  const posOf = (cut: number): number => {
    let pos = 0;
    while (pos < scores.length && scores[pos] >= cut) pos++;
    return pos;
  };
  // 기준은 **캐논 퍼센타일로만** 세운다.
  // owner_rank.gap 의 목표%는 앵커마다 제각각이라 22·25·67·85% 같은 임의 퍼센타일 행이 정상적으로 쌓이는데,
  // 그 값들은 서빙에 쓰지도 않으면서 기준 산출에는 섞여 들어와 중앙값을 무너뜨렸다.
  // 실측(2026-08-11 A2): 기준이 43 으로 내려앉아 정상 캐논값 4개(1·10·20·60%)가 전부 폐기되고
  // 순위표 파생값이 대신 나갔다 — 1%·60% 는 빈칸, 20% 는 외부 대비 -15%.
  const canonSet = new Set(canonOf(ct));
  const votes: number[] = [];
  for (const [pct, v] of best) {
    if (!canonSet.has(pct) || pct < 10 || !(v.cut > 0)) continue;
    const pos = posOf(v.cut);
    if (pos <= 0 || pos >= scores.length) continue;
    votes.push(pos / (pct / 100));
  }
  if (!votes.length) return; // 근거가 없으면 아무것도 버리지 않는다
  votes.sort((a, b) => a - b);
  const n = votes[Math.floor(votes.length / 2)];
  const x = votes.length >= 2 ? MEASURE_SUSPECT_X : MEASURE_SUSPECT_X1;
  for (const [pct, v] of [...best]) {
    if (!canonSet.has(pct) || !(v.cut > 0)) continue;   // 판정도 캐논만 — 임의 %는 서빙 대상이 아니다
    const pos = posOf(v.cut);
    if (pos <= 0 || pos >= scores.length) continue; // 목록 밖은 판정 불가 — 건드리지 않는다
    const implied = pos / (pct / 100);
    if (implied > n * x || implied * x < n) {
      best.delete(pct);
      freshBest.delete(pct);
      drops?.push({ percentile: pct, cut: v.cut, reason: `정합성 이탈 (역산 ${Math.round(implied)} vs 기준 ${Math.round(n)}, 허용 ${x}배)` });
      console.log(`[cutoffs] 실측 정합성 이탈 폐기 ct=${ct} ${pct}%=${v.cut} (역산 ${Math.round(implied)} vs 기준 ${Math.round(n)})`);
    }
  }
}

// 상위 p%의 컷 = 내림차순 정렬에서 ceil(N × p/100)번째 점수.
// 그 위치가 목록 밖이면(하위 구간) 계산하지 않는다 — 지어내지 않는다.
function cutFromRanks(scores: number[] | undefined, pct: number, total?: number): number | null {
  if (!scores?.length) return null;
  const n = total && total > 0 ? total : scores.length;
  const pos = Math.max(1, Math.ceil((n * pct) / 100));
  if (pos > scores.length) return null;
  const v = scores[pos - 1];
  return Number.isFinite(v) && v > 0 ? v : null;
}

const KST_OFFSET = 9 * 3600 * 1000;
const OUTLIER_X = 3;          // 어제 동일 % 대비 배수 상한
// 앵커 실측이 이보다 묵으면 "지금 값" 으로 볼 수 없다. 컷은 라운드 안에서 계속 오르는데
// 새벽·오전에는 그 순위대에 방송 켠 사람이 없어 몇 시간씩 갱신이 끊긴다
// (실측 2026-08-27 10:15 D5 10%: 605분 전 값, B1 1%: 288분 전 값).
const STALE_ANCHOR_MS = 2 * 3600 * 1000;
const ECHO_MIN_COUNT = 4;     // 에코 판정: 동일 score가 몇 개 % 이상에 걸쳐야
const ECHO_MIN_SPAN = 25;     // 에코 판정: 퍼센타일 스팬(%p)
const STALE_ROUND_X = 8;      // 라운드 잔재 판정: 곡선 환산 기준값이 최솟값의 이 배수를 넘으면 버림
// 목록 밖 유지컷이 최하위 점수의 이 배수를 넘으면 이전 회차 잔재로 본다.
// 실측 근거: 잔재는 18배·30배로 크고, 정상 유지컷은 1.3~1.7배에 머문다.
const OUT_OF_BOARD_X = 3;

/** 서빙이 버린 칸과 사유 — 왜 빈칸인지 응답으로 바로 확인하려고 남긴다.
 *  워커 로그는 방송 트래픽에 묻혀 잡히지 않는다(2026-08-06 실측: tail 두 번 빈손). */
export interface Drop { percentile: number; cut: number; reason: string }

interface Row {
  class_type: number;
  percentile: number;
  cutoff_score: number;
  league_tier_id: string;
  created_at: string;
  source: string;
  owner_score?: number | null;
  gap_amount?: number | null;
  gap_variant?: string | null;
  anchor_rank?: number | null;
  round_end_at?: string | null;
  league_date?: string;        // history 응답에서 날짜별 그룹화에 쓴다
}

// gap_description i18n key가 beNumberX인 행은 "몇 위가 되려면"이라 두 번째 숫자가 목표 '순위'다.
// 이미 그 순위 근처인 상위 앵커의 자기 점수가 컷으로 둔갑해 값이 폭등한다.
// (실측 2026-08-01: 820행 중 728행이 이 변종이었고, 전부 percentile == anchor_rank - 1이었다.)
// 수집 단계에서 막았지만 과거에 쌓인 행이 남아 있어 서빙에서도 배제한다.
// 이미 끝난 회차의 행. 리셋 직후엔 같은 시각 수집분에 두 회차가 섞여 들어오는데
// (A1 60%는 새 회차 owner=0, 10%/20%는 직전 회차 owner=111,456이었다), 회차 종료 시각이
// 지금보다 과거면 그 행은 지난 회차 값이다. round_end_at이 없는 옛 행은 판단하지 않는다.
const isPastRoundRow = (r: Row, nowMs: number): boolean =>
  !!r.round_end_at && new Date(r.round_end_at).getTime() <= nowMs;

// 리그 회차는 KST 자정에 끝난다. round_end_at이 자정이 아닌 행은 리그 회차가 아니라
// 다른 랭킹 컨텍스트(이벤트/기간 한정 랭킹)에서 온 값이라 컷 곡선에 섞이면 안 된다.
// 실측 2026-08-02 03시: 오늘 46행 중 8행이 비자정 회차였고, 그중 하나가 A1 20%에
// 116,847을 올려 10%컷(59,656)보다 큰 역전을 만들었다. round_end_at이 없는 옛 행은 판단하지 않는다.
const isOffRoundRow = (r: Row): boolean => {
  if (!r.round_end_at) return false;
  const t = new Date(r.round_end_at).getTime();
  if (!Number.isFinite(t)) return false;
  return (t + KST_OFFSET) % 86400000 !== 0;
};

// 컷은 퍼센타일이 커질수록(=쉬워질수록) 낮아져야 한다. 역전은 물리적으로 불가능하다.
// 위반 행은 버린다 — 값을 만들어내는 게 아니라 불가능한 값을 빼는 것이므로 이 파일이 금지한
// '추정'에 해당하지 않는다.
//
// 낮은 %부터 그리디로 기준선을 잡으면 안 된다. 그 값이 낡았을 때 뒤의 정상값을 전부 날린다 —
// 실측 2026-08-02 A2: 낡은 10%=3,313(00:16 수집)이 기준이 되어 같은 시각 갓 들어온
// 20%=65,100·60%=16,061을 둘 다 죽였다. 그래서 서로 모순되지 않는 칸이 가장 많이 남는 조합
// (최장 비증가 부분수열)을 고른다. 길이가 같으면 낮은 % 쪽을 남긴다.
// 단조 충돌은 **어느 쪽이 낡았는지**로 갈라야 한다.
/** 단조 검사에서 빠진 칸을 사유와 함께 기록한다 */
function dropInversionsTracked(entries: Entry[], drops?: Drop[]): Entry[] {
  const kept = dropInversions(entries);
  if (drops) {
    const keptPct = new Set(kept.map((e) => e.percentile));
    for (const e of entries) {
      if (!keptPct.has(e.percentile)) {
        drops.push({ percentile: e.percentile, cut: e.cutoff_score, reason: "단조성 위반 (낮은 %가 더 싼 컷)" });
      }
    }
  }
  return kept;
}

function dropInversions(entries: Entry[]): Entry[] {
  const sorted = [...entries].sort((a, b) => a.percentile - b.percentile);
  const n = sorted.length;
  if (n <= 1) return sorted;
  const len = new Array<number>(n).fill(1);
  const prev = new Array<number>(n).fill(-1);
  for (let i = 1; i < n; i++) {
    for (let j = 0; j < i; j++) {
      if (sorted[j].cutoff_score >= sorted[i].cutoff_score && len[j] + 1 > len[i]) {
        len[i] = len[j] + 1;
        prev[i] = j;
      }
    }
  }
  let end = 0;
  for (let i = 1; i < n; i++) if (len[i] > len[end]) end = i;
  const keep: Entry[] = [];
  for (let i = end; i >= 0; i = prev[i]) {
    keep.push(sorted[i]);
    if (prev[i] < 0) break;
  }
  return keep.reverse();
}

// 순위표에 없는 앵커(anchor_rank 0)가 만든 유지컷 행 — 리그 유지선이 아니라
// 그 사람 기준의 다른 문턱이라 실제의 1/8~1/26 크기다(실측 2026-08-12: C3 80% 1,669 vs 64,
// B5 70% 6,244 vs 691, A2 60% 22,907 vs 2,700). B4 70% 는 이 값만 있어 어제 최종이 빈칸이 됐다.
// 수집 쪽에서도 막았지만, 이미 쌓인 행이 남아 있으므로 읽을 때도 거른다.
// 같은 칸에 순위 있는 앵커의 값이 있을 때만 순위 0 값을 버린다.
//
// 무조건 버리면 D 리그가 통째로 빈다 — 인원이 많아 유지선(20%)이 순위 표시 범위 밖이라
// 그 선을 아는 사람은 순위 0 으로만 나온다(실측 2026-08-13: D2 20% 를 순위 0 앵커 3명이 153 으로 일치).
// 반대로 B·C 리그는 순위 있는 앵커가 유지선을 알고, 그때 순위 0 값은 1/8~1/26 로 작다.
function makeUnrankedMaintFilter(
  rows: Row[],
  // 어제 같은 시각 값(cell -> cut). 있으면 그 절반 이상인 순위 0 값은 살린다.
  // 무조건 버리면 새벽 내내 유지컷이 빈칸으로 남는다(실측 2026-08-16 04시: 4칸 공백).
  // 쓰레기 값은 실제의 1/8~1/26 이라 "어제 같은 시각의 절반" 문턱을 못 넘는다.
  sameTime?: Map<string, number>,
  yestFinal?: Map<string, number>,
  nowMinRef = 0,
): (r: Row) => boolean {
  const rankedCells = new Set<string>();
  for (const r of rows) {
    if (r.anchor_rank != null && Number(r.anchor_rank) > 0) rankedCells.add(`${r.class_type}|${r.percentile}`);
  }
  return (r: Row): boolean => {
    // 자정 확정 저장분(source='final')은 이미 서빙이 산출한 값이라 수집용 가드를 다시 거치지 않는다.
    if (r.source === "final") return false;
    const ct = Number(r.class_type);
    const p = Number(r.percentile);
    if (!maintOf(ct).includes(p)) return false;
    if (!(r.anchor_rank != null && Number(r.anchor_rank) === 0)) return false;
    // D 리그(class_type <= 500)만 예외다. 인원이 많아 유지선(20%)이 순위 표시 범위 밖이라
    // 그 선을 아는 사람은 순위 0 으로만 나온다(실측: D2 20% 를 순위 0 앵커 3명이 153 으로 일치).
    // A·B·C 는 순위 있는 앵커가 유지선을 안다. 그쪽 순위 0 값은 실제의 1/8~1/26 이라 항상 버린다.
    // 대안이 있을 때만 버리는 규칙으로는, 그 회차에 대안이 없으면 쓰레기가 그대로 나간다
    // (실측 2026-08-15: A1 60% 가 순위 0 값 35,733 뿐이라 통과 — 실제 49,707, -28%).
    // 순위 있는 값이 이미 있으면 그걸 쓴다 — 순위 0 값은 버린다.
    // 낮에는 이 경우가 대부분이고, 그때 순위 0 값은 실제의 1/8~1/26 로 나온다.
    if (rankedCells.has(`${ct}|${p}`)) return true;
    // 대안이 없으면 **쓴다**. 실측(2026-08-16 마감)에서 유지컷 6칸이 순위 0 행 하나뿐이었는데
    // 값은 전부 정확했다(A1 60% 40,171 vs 외부 39,268 · A3 60% 14,600 vs 14,624 · C4 80% 626 vs 667).
    // 한때 A·B·C 는 무조건 버리게 했더니 그날 유지컷 5칸이 빈칸이 되고 A3 는 순위표 파생값(-79%)이 나갔다.
    // 다만 명백한 쓰레기는 막는다 — 어제 같은 시각의 절반, 없으면 어제 최종에 시간 비례 문턱.
    const cut = cutOf(r);
    const ref = sameTime?.get(`${ct}|${p}`);
    if (ref && ref > 0) return !(cut >= ref * 0.5);
    const fin = yestFinal?.get(`${ct}|${p}`);
    if (fin && fin > 0) {
      const ratio = Math.max(0, Math.min(1, (nowMinRef - 180) / (1440 - 180)));
      return !(cut >= fin * 0.05 * Math.sqrt(ratio));
    }
    return false;   // 비교 기준이 아예 없으면 살린다 — 빈칸보다 낫다
  };
}

const isRankTargetRow = (r: Row): boolean =>
  (!!r.gap_variant && /beNumberX/i.test(r.gap_variant)) ||
  (r.gap_variant == null && r.anchor_rank != null && Number(r.percentile) === Number(r.anchor_rank) - 1);

// 컷 = 앵커 점수 + 남은 다이아. 저장된 cutoff_score가 다른 시점 값으로 덮여 어긋난 행이 있어
// (실측: 오늘 386행 중 69행 불일치, 최대 9배) 원자료로 다시 계산한다.
const cutOf = (r: Row): number => {
  // null 을 먼저 걸러야 한다 — Number(null) 은 0 이라 isFinite·>=0 을 그대로 통과한다.
  // 그래서 owner_score/gap_amount 가 없는 행(외부 기준값 등)이 전부 컷 0 으로 평가돼
  // `c > 0` 필터에서 사라졌다(실측 2026-08-10: 어제 B5 70% ext 6,100 이 무시되고 자체값 4,590 이 남음).
  if (r.owner_score == null || r.gap_amount == null) return Number(r.cutoff_score);
  const own = Number(r.owner_score);
  const gap = Number(r.gap_amount);
  if (Number.isFinite(own) && Number.isFinite(gap) && own >= 0 && gap >= 0) return own + gap;
  return Number(r.cutoff_score);
};
interface Entry {
  class_type: number;
  percentile: number;
  cutoff_score: number;
  league_tier_id: string;
  fresh?: boolean;            // 최근 30분 실측에서 온 값인가 — 단조 충돌 판정에 쓴다
  measured_at?: string;       // 이 값을 만든 측정 시각. 화면이 "몇 분 전 값" 을 보여 줄 근거
}

// class_type → 리그 라벨. 수집된 league_tier_id가 비어 있어도 항상 정확한 이름을 내보내기 위한
// 고정 맵. 이게 없으면 소비자(웹)가 `String(class_type)` 폴백으로 "500" 같은 숫자를 표시한다.
const TIER_BY_CLASS: Record<number, string> = {
  2000: "A1", 1900: "A2", 1800: "A3",
  1500: "B1", 1400: "B2", 1300: "B3", 1200: "B4", 1100: "B5",
  1000: "C1", 900: "C2", 800: "C3", 700: "C4", 600: "C5",
  500: "D1", 400: "D2", 300: "D3", 200: "D4", 100: "D5",
};

// 리그 그룹별 캐논 퍼센타일 (1600/1700은 존재하지 않음).
// D1(500)만 예외로 유지컷 80%을 가진다 — 실측 확인(D1은 80% 8건, D2~D5는 10/20만).
// D 그룹 전체를 [10,20]으로 두면 D1 데이터가 통째로 걸러져 빈 리그로 나온다.
// A 그룹 유지컷은 2026-08-27 에 60% → 50% 로 바뀌었다(틱톡 쪽 변경).
// DB 근거: 08-22~08-26 은 60% 만, 08-27 은 50·60 공존, 08-28 부터 50% 만 들어온다.
// 외부(tikdo)도 같은 날부터 50% 를 쓴다. 둘 다 캐논으로 두는 이유는 되돌아가도 빈칸이 안 되게 하려는 것이다.
// 어느 쪽을 내보낼지는 `pickMaint` 가 정한다 — 화면에는 항상 한 칸만 나간다.
// 표는 packages/shared/src/league.ts 하나로 모았다(서빙용 servedPctsOf). 값은 그대로다 —
// A 는 50·60 공존, 500 은 C 취급(80 포함).
const canonOf = servedPctsOf;

// 그 리그의 "유지" 구간 퍼센타일. A 만 두 개다(50 현행 · 60 구형).
// `Math.max(...canonOf(ct))` 로 잡으면 A 에서 60 만 유지로 보고 50 이 필터를 통과해 버린다.
const maintOf = (ct: number): number[] => (ct >= 1800 ? [50, 60] : [Math.max(...canonOf(ct))]);

// 유지 칸은 하나만 내보낸다 — 50·60 이 함께 온 날에 화면에 두 줄이 뜨면 어느 쪽이 기준인지 모른다.
// tikdo parity: 외부(tikdo)와 현재 틱톡 안내가 A 유지선을 60 으로 주므로 60 을 우선한다.
// 60 이 없을 때만 50 을 쓴다(틱톡이 50 으로 되돌아가도 빈칸이 안 되게). K 확인 시 되돌리기 쉬움.
function pickMaint<T extends { percentile: number }>(ct: number, entries: T[]): T[] {
  if (ct < 1800) return entries;
  if (!entries.some((e) => e.percentile === 60)) return entries;
  return entries.filter((e) => e.percentile !== 50);
}

const groupOf = (ct: number): string =>
  ct >= 1800 ? "A" : ct >= 1100 ? "B" : ct >= 500 ? "C" : "D";
// 곡선의 기준 퍼센타일 — 전 그룹에서 20%가 가장 자주 실측된다
const BASE_PCT = 20;

// 리그 곡선 비율(20% 대비). 결측 칸을 이웃 값으로 평평하게 복사하면 1%/10%가 20%와 같아져
// 심하게 과소평가된다. 실측 한 칸만 있어도 곡선 형태로 나머지를 채우기 위한 사전.
// 기본값은 최근 7일 자체 수집분에서 산출했고, 매 요청마다 당일/전일 실측으로 갱신한다.
const PRIOR_FALLBACK: Record<string, Record<number, number>> = {
  A: { 1: 4.55, 10: 1.99, 50: 0.52, 60: 0.33 },   // 50 은 08-27 실측 3리그(0.51·0.52·0.54) 중앙값
  B: { 1: 5.06, 10: 1.47, 70: 0.17 },
  C: { 10: 1.74, 80: 0.12 },
  D: { 10: 2.62 },
};
const PRIOR_MIN_SAMPLES = 5;

const median = (a: number[]): number => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

// 실측 캐논 값들에서 그룹별 비율을 재산출 (표본이 적으면 기본값 유지)
function buildPrior(rows: Row[]): Record<string, Record<number, number>> {
  const perLeagueDay = new Map<string, Map<number, number>>();
  for (const r of rows) {
    const canon = canonOf(r.class_type);
    const p = Number(r.percentile);
    if (!canon.includes(p)) continue;
    const k = `${r.class_type}|${kstDate(new Date(r.created_at).getTime())}`;
    let m = perLeagueDay.get(k);
    if (!m) { m = new Map(); perLeagueDay.set(k, m); }
    m.set(p, Math.max(m.get(p) ?? 0, cutOf(r)));
  }
  const samples = new Map<string, number[]>();
  for (const [k, m] of perLeagueDay) {
    const ct = Number(k.split("|")[0]);
    const base = m.get(BASE_PCT);
    if (!base || base <= 0) continue;
    for (const p of canonOf(ct)) {
      const v = m.get(p);
      if (p === BASE_PCT || !v) continue;
      const key = `${groupOf(ct)}|${p}`;
      const arr = samples.get(key) ?? [];
      arr.push(v / base);
      samples.set(key, arr);
    }
  }
  const out: Record<string, Record<number, number>> = JSON.parse(JSON.stringify(PRIOR_FALLBACK));
  for (const [key, arr] of samples) {
    if (arr.length < PRIOR_MIN_SAMPLES) continue;
    const [g, p] = key.split("|");
    (out[g] ??= {})[Number(p)] = median(arr);
  }
  return out;
}

const kstDate = (ms: number): string => new Date(ms + KST_OFFSET).toISOString().slice(0, 10);
// 하루 안 분(minute). **자정 직후 도착분은 24시 이후로 센다.**
//
// 날짜 도장은 조회 **시작** 시각 기준이라, 23:59:5x 에 시작한 조회의 응답이 자정을 넘겨 도착하면
// 그 행은 어제 날짜인데 created_at 은 00:00 이다. 그대로 0분으로 넣으면 어제 성장 곡선이
// "어제 00시에 이미 최종값이었다"가 되고, 오늘 새벽 정상값이 "어제 같은 시각의 절반 미만"으로
// 전부 폐기된다(실측 2026-08-21 03시 C5 80%: 정상값 20 이 어제 최종 248 의 절반 문턱에 걸려 빈칸).
// 예전에 ext 보정 행으로 겪은 것과 같은 구조다 — 그때는 곡선에서 제외해 막았고, 여기서는 시각을 바로잡는다.
const kstMinuteOfDay = (iso: string): number => {
  const m = Math.floor(((new Date(iso).getTime() + KST_OFFSET) % 86400000) / 60000);
  return m < 20 ? m + 1440 : m;
};

async function fetchDay(day: string, extra = ""): Promise<Row[]> {
  const out: Row[] = [];
  for (let offset = 0; offset < 6000; offset += 1000) {
    const res = await fetch(
      `${SB_URL}/rest/v1/league_cutoffs?league_date=eq.${day}&source=neq.canary${extra}&order=created_at.asc&limit=1000&offset=${offset}`,
      { headers: SB_HEADERS },
    );
    if (!res.ok) throw new Error(`Supabase ${res.status}`);
    const rows = (await res.json()) as Row[];
    if (!Array.isArray(rows)) break;
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

// 앵커 에코 제거 (원칙 3)
function dropAnchorEchoes(rows: Row[]): Row[] {
  const spread = new Map<string, Set<number>>();
  for (const r of rows) {
    const k = `${r.class_type}|${cutOf(r)}`;
    let s = spread.get(k);
    if (!s) { s = new Set(); spread.set(k, s); }
    s.add(Number(r.percentile));
  }
  const echo = new Set<string>();
  for (const [k, set] of spread) {
    if (set.size < ECHO_MIN_COUNT) continue;
    const arr = [...set];
    if (Math.max(...arr) - Math.min(...arr) >= ECHO_MIN_SPAN) echo.add(k);
  }
  return rows.filter((r) => !echo.has(`${r.class_type}|${cutOf(r)}`));
}

// 어제 intraday 성장곡선 (ct|pct → 시각순 누적최대)
// 어제의 시간대별 성장 곡선. **외부 보정값(source='ext')은 제외한다.**
//
// ext 행은 "그날 최종값"을 사후에 적어 넣은 것이라 created_at 이 자정 이후다.
// 곡선에 넣으면 "어제 00시대에 이미 최종값이었다"가 되어, 오늘 새벽 값이 전부 과소로 폐기된다
// (실측 2026-08-16 03:07: A1 60% 가 "어제 같은 시각 49,707 의 25% 미만"으로 폐기 — 그 49,707 은
//  전날 23:59 최종값이고, 03시대 정상값은 그보다 훨씬 작다).
function buildGrowth(yestRows: Row[]): Map<string, Array<{ min: number; cut: number }>> {
  const m = new Map<string, Array<{ min: number; cut: number }>>();
  for (const r of yestRows) {
    if (r.source === "ext") continue;
    const k = `${r.class_type}|${r.percentile}`;
    let arr = m.get(k);
    if (!arr) { arr = []; m.set(k, arr); }
    arr.push({ min: kstMinuteOfDay(r.created_at), cut: cutOf(r) });
  }
  for (const arr of m.values()) {
    arr.sort((a, b) => a.min - b.min);
    let run = 0;
    for (const p of arr) { run = Math.max(run, p.cut); p.cut = run; }
  }
  return m;
}

// 어제 곡선 형태 — 캐논 MAX + 비캐논 이웃 보간 + 단조 강제
function yestShape(ct: number, yestRows: Row[]): Record<number, number> | null {
  const canon = canonOf(ct);
  const byP = new Map<number, number>();
  // 외부 기준값(source='ext')이 있으면 **그것만 쓴다**. MAX 채택으로 섞으면 우리 값이 더 클 때
  // 그게 남는데, 자체 수집은 그 순위대 앵커가 밤에 끊기면 저녁 값에 멈춰 있어 신뢰할 수 없다
  // (실측 2026-08-07: B5 유지 우리 2,900 vs 실제 6,689). 어제 최종은 정답지를 따른다.
  const ext = new Map<number, number>();
  for (const r of yestRows) {
    if (r.class_type !== ct || r.source !== "ext") continue;
    const c = cutOf(r);
    if (Number.isFinite(c) && c > 0) ext.set(Number(r.percentile), Math.max(ext.get(Number(r.percentile)) ?? 0, c));
  }
  for (const r of yestRows) {
    if (r.class_type !== ct) continue;
    const p = Number(r.percentile), c = cutOf(r);
    if (!Number.isFinite(c) || c <= 0) continue;
    if (ext.has(p)) { byP.set(p, ext.get(p) as number); continue; }
    byP.set(p, Math.max(byP.get(p) ?? 0, c));
  }
  if (!byP.size) return null;
  const m: Record<number, number> = {};
  for (const p of canon) { const v = byP.get(p); if (v) m[p] = v; }
  const sorted = [...byP].map(([p, c]) => ({ p, c })).sort((a, b) => a.p - b.p);
  for (const p of canon) {
    if (m[p]) continue;
    const lo = sorted.filter((x) => x.p < p).sort((a, b) => b.p - a.p)[0];
    const hi = sorted.filter((x) => x.p > p).sort((a, b) => a.p - b.p)[0];
    if (lo && hi) {
      const t = (p - lo.p) / (hi.p - lo.p);
      m[p] = Math.round(lo.c + t * (hi.c - lo.c));
    }
  }
  let run = 0;
  for (const p of [...canon].sort((a, b) => b - a)) {
    if (m[p] == null) continue;
    run = Math.max(m[p], run);
    m[p] = run;
  }
  return Object.keys(m).length ? m : null;
}

// 어제 곡선을 임의 %로 보간 조회
function interpAt(shape: Record<number, number> | null, pct: number): number | null {
  if (!shape) return null;
  const pts = Object.entries(shape).map(([p, c]) => ({ p: Number(p), c })).sort((a, b) => a.p - b.p);
  if (!pts.length) return null;
  if (pct <= pts[0].p) return pts[0].c;
  if (pct >= pts[pts.length - 1].p) return pts[pts.length - 1].c;
  for (let i = 1; i < pts.length; i++) {
    if (pct <= pts[i].p) {
      const t = (pct - pts[i - 1].p) / (pts[i].p - pts[i - 1].p);
      return Math.round(pts[i - 1].c + t * (pts[i].c - pts[i - 1].c));
    }
  }
  return null;
}

// 리그 1개의 오늘 곡선 재구성
function reconstruct(
  ct: number, todayRows: Row[], yestRows: Row[],
  growth: Map<string, Array<{ min: number; cut: number }>>, nowMin: number,
  prior: Record<string, Record<number, number>>,
  rankTable: Map<number, number[]>,
  wideRankTable?: Map<number, number[]>,
  yestRankTable?: Map<number, number[]>,
  drops?: Drop[],
): Entry[] | null {
  const canon = canonOf(ct);
  if (!canon.length) return null;
  const rows = todayRows.filter((r) => r.class_type === ct);
  const ranks = rankTable.get(ct);
  if (!rows.length && !ranks?.length) return null;
  // 고정 맵 우선 — 수집 라벨은 변종/빈값이 섞인다
  const tier = TIER_BY_CLASS[ct] ?? rows.find((r) => r.league_tier_id)?.league_tier_id ?? "";
  const shape = yestShape(ct, yestRows);

  // 실측만 채택한다. 값을 만들어내는 단계(시간 정규화·진행률 추정·곡선 보간·이웃 보간·단조 리프트)는
  // 전부 제거했다 — 추정은 라운드 초반에 실제의 1/50까지 벗어나 "틀린 숫자"가 됐다. 없으면 빈칸이 낫다.
  const best = new Map<number, Best>();
  // 인원 역산 전용 — 최근 실측만 모은다. 몇 시간 전 컷은 그 사이 컷이 올라 순위표에서의
  // 위치가 목록 밖으로 밀려나 역산이 실패하고, 그 리그 전체가 빈칸으로 남았다.
  const freshBest = new Map<number, Best>();
  const freshFrom = Date.now() - RANK_FRESH_MS;

  // 이상치 상한 — 어제 곡선이 그 퍼센타일을 감싸는 구간에서만 값을 그대로 쓴다.
  // interpAt은 곡선 바깥을 평평하게 클램프하는데, 그러면 10%를 어제 20% 값과 직접 비교하게 된다.
  // 10%는 20%보다 원래 몇 배 높으므로 정상값이 이상치로 걸린다 —
  // 실측 2026-08-02 D5: 어제 곡선이 {20%:24}뿐이라 10% 상한이 24(허용 72)로 잡혀
  // 오늘 실측 116이 버려졌고, 순위표가 독립적으로 계산한 10% 컷은 123이었다(116이 맞다는 방증).
  // 바깥 구간은 그룹 곡선 비율로 환산해 같은 퍼센타일 기준으로 맞춘 뒤 비교한다.
  const capGroup = groupOf(ct);
  const capRatio = (p: number): number => (p === BASE_PCT ? 1 : prior[capGroup]?.[p] ?? 0);
  const shapePts = shape ? Object.keys(shape).map(Number).sort((a, b) => a - b) : [];
  const capAt = (pct: number): number | null => {
    if (!shape || !shapePts.length) return null;
    if (pct >= shapePts[0] && pct <= shapePts[shapePts.length - 1]) return interpAt(shape, pct);
    const anchor = pct < shapePts[0] ? shapePts[0] : shapePts[shapePts.length - 1];
    const rA = capRatio(anchor);
    const rP = capRatio(pct);
    // 환산 비율을 모르면 상한을 걸지 않는다 — 틀린 상한으로 정상값을 버리는 쪽이 더 나쁘다
    if (!(rA > 0) || !(rP > 0)) return null;
    return shape[anchor] * (rP / rA);
  };

  for (const r of rows) {
    const pct = Number(r.percentile);
    const raw = cutOf(r);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    const cap = capAt(pct);
    if (cap != null && raw > cap * OUTLIER_X) continue;
    const cur = best.get(pct);
    if (!cur || raw > cur.cut) best.set(pct, { cut: raw, at: r.created_at });
    if (new Date(r.created_at).getTime() >= freshFrom) {
      const f = freshBest.get(pct);
      if (!f || raw > f.cut) freshBest.set(pct, { cut: raw, at: r.created_at });
    }
  }

  // (4-b) 라운드 잔재 제거 — 리그 리셋 직후에는 새 라운드 값(거의 0)과 이전 라운드 잔재(어제 규모)가
  // 같은 시각 수집분에 섞인다. 최댓값을 쓰면 잔재가 실시간 값으로 둔갑한다.
  // 컷은 라운드 안에서 상승만 하므로 잔재는 항상 위쪽에 있다 → 곡선 기준으로 환산한 값이
  // 최솟값 대비 지나치게 큰 항목을 버린다. 정상적인 날은 항목 간 편차가 2배 안쪽이라 영향이 없다.
  //
  // **리셋 창(KST 03시 이전)에만** 돈다. 잔재는 리셋 직후에만 섞이고, round_end_at 이 있는 행은
  // 이미 isPastRoundRow 가 걸러낸다. 하루 종일 켜 두면 정상값을 죽인다 — 유지컷은 낮 동안
  // 조각컷보다 훨씬 늦게 오르므로 환산 기준이 낮게 잡히고, 그 기준으로 10%·20% 실측이 폐기된다
  // (실측 2026-08-17 05시: C5·C4·B2 의 10%/20% 와 B5 1% 가 전부 이 줄에서 죽고 순위표 파생값으로 대체).
  //
  // 비율은 **그 리그 어제 곡선**을 먼저 쓴다. 그룹 곡선은 리그마다 형태가 달라 잔재 판정을 뒤집는다 —
  // 실측 2026-08-17 05시 D1: D1 은 그룹 C 곡선(80% 비율 0.12)을 쓰는데 실제 D1 은 0.022 라
  // 유지컷 7 의 환산 기준이 58 로 내려앉아, 정상 실측 10%=1714·20%=647 이 8배 초과로 폐기됐다
  // (10% 는 순위표 파생값 1716 으로 대체되고 20% 는 빈칸이 됐다).
  // 게다가 **round_end_at 이 없는 옛 행이 섞여 있을 때만** 돈다.
  // 지금 수집분은 전부 round_end_at 을 갖고, 지난 회차는 isPastRoundRow 가 이미 걸러낸다.
  // 그런데도 이 필터를 켜 두니 정상값만 죽였다 — 실측 2026-08-22 02시: B1 1%=213,170·B1 10%=21,490·
  // B2 1%=120,060 이 폐기됐는데 셋 다 외부 대조에서 정답이었다(213,210 / 21,539 / 120,097).
  // 새벽에는 유지컷이 거의 0 이라 환산 기준이 바닥을 치고, 그러면 멀쩡한 1%·10% 가 8배를 넘는다.
  const hasLegacyRow = rows.some((r) => !r.round_end_at);
  if (nowMin < 180 && hasLegacyRow) {
    const gg = groupOf(ct);
    const base = shape?.[BASE_PCT];
    const ratio = (p: number): number => {
      if (p === BASE_PCT) return 1;
      if (base && base > 0 && shape?.[p] && shape[p] > 0) return shape[p] / base;
      return prior[gg]?.[p] ?? 0;
    };
    const implied: Array<{ pct: number; base: number }> = [];
    for (const [pct, v] of best) {
      const rt = ratio(pct);
      if (rt > 0 && v.cut > 0) implied.push({ pct, base: v.cut / rt });
    }
    if (implied.length >= 2) {
      const minBase = Math.min(...implied.map((x) => x.base));
      for (const x of implied) {
        if (x.base > minBase * STALE_ROUND_X) {
          const cut = best.get(x.pct)?.cut ?? 0;
          best.delete(x.pct);
          // 조용히 지우면 원인 추적이 불가능하다 — 실제로 D1 20% 가 이 줄에서 몇 시간씩 사라졌다.
          drops?.push({
            percentile: x.pct, cut,
            reason: `라운드 잔재 (환산 ${Math.round(x.base)} vs 최소 ${Math.round(minBase)}, 허용 ${STALE_ROUND_X}배)`,
          });
        }
      }
    }
  }

  // (4-c) 실측 정합성 검사 — 순위표와 대조해 다른 실측들과 어긋나는 컷을 버린다.
  // 반드시 단조 검사보다 **먼저** 해야 한다. 나중에 하면 썩은 값이 이미 멀쩡한 값을 지운 뒤다.
  //
  // 판정에는 **넓은 목록(오늘 수집분 전체)** 을 쓴다. 신선 목록(최근 30분)은 앵커 한 명이 준
  // 주변 구간뿐이라 짧고, 컷이 그 아래로 벗어나면 "목록 밖"이 되어 판정 자체가 건너뛰어진다
  // (2026-08-04 B3: 배포 후에도 썩은 1%가 안 걸러진 원인). 여기서 하는 일은 값을 만드는 게
  // 아니라 위치를 세는 것이므로 옛 점수가 섞여도 무방하다 — 값 산출은 아래에서 신선 목록으로 한다.
  const judgeRanks = (wideRankTable?.get(ct)?.length ?? 0) > (ranks?.length ?? 0)
    ? wideRankTable?.get(ct) : ranks;
  if (judgeRanks?.length) dropIncoherentMeasures(judgeRanks, best, freshBest, ct, drops);

  // (4-d) 신선 실측과 모순되는 **낡은 실측**을 여기서 버린다. 컷은 오르기만 하므로 충돌 시 낡은 쪽이 틀렸다.
  // 서빙 마지막 단계에서 버리면 이미 순위표 보완이 끝난 뒤라 그 칸이 그냥 빈칸이 된다
  // (실측 2026-08-18 04시: D5 10% 는 00:19, C4 10% 는 01:35 값이 신선한 20% 보다 작아 폐기됐는데
  //  새벽엔 그 자리 앵커가 방송을 안 해 재측정도 안 됐다). 여기서 버리면 아래 순위표가 대신 채운다.
  for (const [p, v] of [...best]) {
    if (freshBest.get(p)?.cut === v.cut) continue;                 // 신선한 값은 그대로
    const conflict = [...freshBest].some(([q, f]) =>
      (q > p && f.cut > v.cut) || (q < p && f.cut < v.cut));
    if (!conflict) continue;
    best.delete(p);
    drops?.push({ percentile: p, cut: v.cut, reason: "낡은 값이 신선 실측과 모순" });
  }

  // 순위표는 실측이 없는 칸을 메우는 보조 수단이다 — 실측을 덮지 않는다.
  // 외부 대조로 확인: 그쪽 컷은 순위표 99명 안에 존재하지 않는다(B1 10%·20% 모두 목록 밖).
  // 즉 컷은 순위표에서 읽는 값이 아니라 안내 문구에서 나오는 독립 측정값이고,
  // 순위표 기반 값은 리그 인원 역산이 어긋나면 그대로 틀린다(실측: 최대 3.7배).
  if (ranks?.length) {
    let total = estimateLeagueSize(ct, ranks, freshBest.size ? freshBest : best);
    // 인원 역산은 "실측 컷이 순위표 안에 있어야" 성립한다. 상위권 리그는 신선 목록(최근 30분)이
    // 상위 100명뿐이라 20% 컷조차 목록 아래로 내려가 역산이 통째로 실패한다
    // (실측 2026-08-02 A1: 신선 103행 최저 102,211인데 20%컷은 78,956).
    // 그럴 때만 오늘 수집분 전체(같은 리그·같은 명단, 행이 더 많음)로 위치를 찾아 인원을 잡는다.
    // 값 자체는 여전히 신선 목록에서 읽는다 — 옛 점수를 컷으로 내보내지 않기 위해서다.
    let coarse = false;
    if (!total) {
      const wide = wideRankTable?.get(ct);
      if (wide?.length) {
        total = estimateLeagueSize(ct, wide, freshBest.size ? freshBest : best);
        coarse = total != null;
      }
    }
    // 그래도 못 잡으면 어제 인원을 이어받는다. 리그 인원은 하루 사이 거의 변하지 않는데,
    // 오늘 실측이 하나뿐이고 그마저 순위표 아래로 벗어나면(실측 2026-08-02 D4: 유일한 실측
    // 20%=51이 목록 최저 54보다 낮았다) 오늘 데이터만으로는 영영 못 잡는다.
    // 어제는 하루치가 쌓여 있어 목록 안에 드는 실측이 있을 확률이 높다.
    if (!total && yestRankTable?.get(ct)?.length) {
      const yRanks = yestRankTable.get(ct)!;
      const yMeasured = new Map<number, Best>();
      for (const r of yestRows) {
        if (r.class_type !== ct) continue;
        const pct = Number(r.percentile);
        const c = cutOf(r);
        if (!Number.isFinite(c) || c <= 0) continue;
        const cur = yMeasured.get(pct);
        if (!cur || c > cur.cut) yMeasured.set(pct, { cut: c });
      }
      total = estimateLeagueSize(ct, yRanks, yMeasured);
      coarse = total != null;
    }
    if (total) {
      // ── 묵은 앵커값을 신선한 순위표값으로 교체 (상위 컷) ────────────────
      //
      // 지금까지는 앵커 실측이 있으면 무조건 그것을 썼고 순위표는 빈칸만 채웠다.
      // 그런데 아침에는 상위권에 방송 켠 사람이 없어 앵커값이 몇 시간씩 멈춘다.
      // 순위표는 방송인이 적어도 5분마다 갱신되므로, 그때는 순위표 쪽이 더 지금에 가깝다
      // (실측 2026-08-27 10:15 — 우리 D5 10% 는 605분 전 값 20, 외부는 102).
      //
      // 나이로만 가른다. 배수로 걸렀다가 정상값을 더 많이 버린 적이 있다
      // (2026-08-27 새벽: A1·B1 의 1% 는 앵커값이 외부와 50 안팎으로 맞는데도 폐기됐다).
      // 그 셋을 나이로 다시 보면 A3(4시간)만 교체 대상이고 A1(50분)은 유지된다 — 결과가 맞는다.
      //
      // 하위 컷은 순위표 99명 밖이라 애초에 대상이 아니다. 인원 역산이 거칠면(coarse)
      // 위치가 밀리므로 건드리지 않는다. 순위표가 그 자리를 못 짚으면(대개 D 리그) 그대로 둔다.
      if (!coarse) {
        for (const p of canon) {
          if (p > 20) continue;
          const v = best.get(p);
          if (!v) continue;
          if (freshBest.get(p)?.cut === v.cut) continue;          // 방금 잰 값은 그대로
          const age = v.at ? Date.now() - new Date(v.at).getTime() : Infinity;
          if (age < STALE_ANCHOR_MS) continue;
          const fromRanks = cutFromRanks(ranks, p, total);
          if (fromRanks == null || fromRanks <= 0 || fromRanks === v.cut) continue;
          // **내려가는 교체만 한다.**
          //
          // 컷은 라운드 안에서 오르기만 하므로 묵은 값은 과소여야 한다. 묵은 값이 신선한
          // 순위표값보다 **높다면** 그 실측이 부풀려진 것이고(하루 최고값 보존이 그걸 붙잡고 있다),
          // 그때 교체가 실제로 맞았다. 반대 방향은 인원 역산 오차가 그대로 실린다 —
          // 순위표는 상위 100명뿐이라 A1 처럼 인원이 깊은 리그는 N 을 작게 잡아 값이 부푼다.
          //
          // 실측 2026-08-27 10:15 외부 대조(교체 11건):
          //   내려간 4건 — B1 1% 오차 87%→2%, A2 1% 41%→7%, B4 10% 8.9%→0%, C1 10% 0.2%→1%
          //   올라간 7건 — 전부 중립 아니면 악화. A1 10% 는 -6.3%→+31.0% 로 크게 나빠졌다.
          if (fromRanks > v.cut) continue;
          drops?.push({
            percentile: p, cut: v.cut,
            reason: `묵은 실측(${Math.round(age / 60000)}분) → 순위표값 ${fromRanks} 로 교체`,
          });
          best.set(p, { cut: fromRanks, at: lastRankTableAt ?? undefined });
        }
      }

      for (const p of canon) {
        if (best.has(p)) continue;
        // 넓은 목록으로 잡은 인원은 오차가 몇 %쯤 된다. 10%·20%는 그 정도를 견디지만
        // 1% 구간은 인원이 1%만 어긋나도 순위 한 칸이 밀려 값이 10% 넘게 튄다
        // (실측: N=600이면 536,250으로 외부와 1 차이, N=615면 481,882로 10% 어긋났다).
        // 정확한 인원을 못 잡은 상태에서 1%를 내보내느니 빈칸이 낫다.
        if (coarse && p < 10) continue;
        const v = cutFromRanks(ranks, p, total);
        // 앵커 팁이 없어 순위표로 만든 값이다. 그 순위표가 갱신된 시각을 측정 시각으로 쓴다 —
        // 시각을 안 붙이면 화면이 "언제 잰 값인지" 를 못 그린다(하위 컷에서 특히 중요하다).
        if (v != null) best.set(p, { cut: v, at: lastRankTableAt ?? undefined });
      }
    }
  }

  // 순위표 밖 구간(유지컷) 상한 검사 — 그 위치는 99위보다 아래이므로 컷이 99위 점수를 넘을 수 없다.
  // 넘는 값은 이전 회차 잔재다(B1 70%가 3,971로 남아 외부의 18배였다).
  //
  // 다만 **살짝** 넘는 것까지 지우면 안 된다. 인원 역산(total)은 실측들이 서로 다른 시각에
  // 찍힌 값이라 흔들리고(같은 리그에서 10%는 N≈950, 20%는 N≈575를 가리키는 식),
  // 그 흔들림 때문에 방금 들어온 정상 유지컷이 "목록 밖"으로 잘못 분류된다.
  // 2026-08-06 01시 실측: B5 70%=155(최하위 116, 1.3배)·D2 20%=53(최하위 32, 1.7배)이
  // 이렇게 지워져 세 리그의 유지컷이 빈칸이었다. 잔재는 배수가 자릿수 단위로 크다(위 18배).
  // 그래서 배수 기준을 둔다 — 잔재는 계속 잡고 정상값은 남긴다.
  if (ranks?.length) {
    // 기준선은 **판 바닥(99위 점수)** 이다. 배열 최소값을 쓰면 안 된다 —
    // 순위표 밖에서 수집된 희소한 깊은 행(그리고 과거 클램프 오염행)이 최소값을 끌어내려
    // 상한이 무너지고 정상 컷이 폐기된다. 99위는 TikTok 이 항상 주는 보장된 바닥이다.
    const lastScore = ranks[Math.min(98, ranks.length - 1)];
    const total = estimateLeagueSize(ct, ranks, best);
    for (const p of canon) {
      const v = best.get(p);
      if (!v) continue;
      const pos = total ? Math.ceil((total * p) / 100) : 0;
      // **방금 들어온 실측은 면제한다.** 잔재는 정의상 이전 회차 값이라 신선 목록에 있을 수 없다.
      // 우리 명단이 얕은 리그는 99위 점수가 낮게 잡혀 정상 컷도 몇 배로 보인다
      // (실측 2026-08-21 06시 D4 20%: 순위 207 앵커의 06:07 실측 67 이 "최하위 19 의 3.5배"로 폐기).
      if (freshBest.get(p)?.cut === v.cut) continue;
      if (pos > ranks.length && lastScore > 0 && v.cut > lastScore * OUT_OF_BOARD_X) {
        drops?.push({ percentile: p, cut: v.cut, reason: `목록 밖 상한 초과 (최하위 ${lastScore}의 ${(v.cut / lastScore).toFixed(1)}배)` });
        console.log(`[cutoffs] 목록 밖 상한 초과 폐기 ct=${ct} ${p}%=${v.cut} (최하위 ${lastScore}의 ${(v.cut / lastScore).toFixed(1)}배)`);
        best.delete(p);
      }
    }
  }

  const out: Entry[] = [];
  for (const p of canon) {
    const v = best.get(p);
    if (!v) continue;
    out.push({
      class_type: ct, percentile: p, cutoff_score: v.cut, league_tier_id: tier,
      fresh: freshBest.get(p)?.cut === v.cut,
      measured_at: v.at,
    });
  }
  return out.sort((a, b) => a.percentile - b.percentile);
}

// 어제 마감값 = intraday MAX + 단조.
// history_yn='Y' 스냅샷은 외부 미러 동기화 산물이고 2026-06-28에 끊겨(상류 키 만료) 이후 전부 0행 →
// 그 경로에 의존하면 "어제" 칸이 영구 공백이 된다. intraday 최대가 곧 마감값이므로 그걸 쓴다.
function yesterdayFinal(ct: number, yestRows: Row[], yestRanks?: Map<number, number[]>): Entry[] {
  const canon = canonOf(ct);
  // 자정 확정 저장분(source='final')이 있으면 그것만 쓴다 — 재계산으로 어제값이 흔들리지 않게 고정한다.
  // (persistFinalSnapshot 이 KST 23:55 이후 그날 today 산출물을 박아 둔 세트)
  const finalRows = yestRows.filter((r) => r.class_type === ct && r.source === "final");
  if (finalRows.length) {
    const tierF = TIER_BY_CLASS[ct] ?? finalRows.find((r) => r.league_tier_id)?.league_tier_id ?? "";
    const byP = new Map<number, number>();
    for (const r of finalRows) {
      const p = Number(r.percentile), c = cutOf(r);
      if (canon.includes(p) && Number.isFinite(c) && c > 0) byP.set(p, Math.max(byP.get(p) ?? 0, c));
    }
    if (byP.size) {
      return [...canon].sort((a, b) => a - b).filter((p) => byP.has(p))
        .map((p) => ({ class_type: ct, percentile: p, cutoff_score: byP.get(p) as number, league_tier_id: tierF }));
    }
  }
  const shape = yestShape(ct, yestRows);
  const tier = TIER_BY_CLASS[ct] ?? yestRows.find((r) => r.class_type === ct && r.league_tier_id)?.league_tier_id ?? "";
  const best = new Map<number, number>();
  if (shape) {
    for (const p of canon) {
      const v = shape[p];
      if (v != null) best.set(p, v);
    }
  }
  // 어제 순위표로 빈 구간 보강 — 오늘 화면에 보이던 값이 내일 "어제 기준"에서 사라지지 않게 한다.
  // 순위표 기반 값은 league_cutoffs에 저장되지 않고 조회 시점에 계산되므로, 어제분도 같은 방식으로
  // 다시 계산해 줘야 기준선이 오늘 보던 것과 어긋나지 않는다.
  const ranks = yestRanks?.get(ct);
  if (ranks?.length) {
    const measured = new Map([...best].map(([p, cut]) => [p, { cut }]));
    const total = estimateLeagueSize(ct, ranks, measured);
    if (total) {
      for (const p of canon) {
        if (best.has(p)) continue;
        const v = cutFromRanks(ranks, p, total);
        if (v != null) best.set(p, v);
      }
    }
  }
  if (!best.size) return [];
  return [...canon].sort((a, b) => a - b)
    .filter((p) => best.has(p))
    .map((p) => ({ class_type: ct, percentile: p, cutoff_score: best.get(p) as number, league_tier_id: tier }));
}

async function fetchFromSupabase(): Promise<string> {
  return JSON.stringify(await computeCutoffs());
}

// 서빙 산출물(리그별 today/yesterday/…)을 객체로 반환한다. fetchFromSupabase 는 이걸 문자열로 감싸고,
// persistFinalSnapshot 은 같은 산출물을 그대로 재사용해 어제 최종을 확정 저장한다(계산 일관성).
async function computeCutoffs(): Promise<Record<string, unknown>> {
  const now = Date.now();
  const today = kstDate(now);
  const yesterday = kstDate(now - 86400000);
  // 지난주 같은 요일 — tikdo 의 '저번주'/'저번주지금' 열. 보존이 15일로 늘면 채워진다(그 전엔 빈 배열).
  const lastWeek = kstDate(now - 7 * 86400000);

  const [todayRaw, yestRaw, lwRaw] = await Promise.all([fetchDay(today), fetchDay(yesterday), fetchDay(lastWeek)]);
  const nowMinEarly = Math.floor(((now + KST_OFFSET) % 86400000) / 60000);
  // 어제 같은 시각 값 — 순위 0 유지컷의 타당성 판단에 쓴다(아래 필터 주석 참고).
  // 곡선은 ext 를 빼고 만들므로 보정값이 기준을 밀어 올리지 않는다.
  const growthEarly = buildGrowth(yestRaw.filter((r) => !isRankTargetRow(r) && !isOffRoundRow(r)));
  const sameTimeRef = new Map<string, number>();
  for (const [k, arr] of growthEarly) {
    let v = 0;
    for (const pt of arr) { if (pt.min <= nowMinEarly) v = pt.cut; else break; }
    if (v > 0) sameTimeRef.set(k, v);
  }
  // 순위 목표 행 배제가 먼저다 — 이걸 남기면 어제 곡선과 진행률이 통째로 오염된다
  // 어제 최종값(cell -> cut) — 같은 시각 기준이 없을 때의 대안.
  const yestFinalRef = new Map<string, number>();
  for (const r of yestRaw) {
    const k = `${r.class_type}|${r.percentile}`;
    const c = cutOf(r);
    if (c > 0) yestFinalRef.set(k, Math.max(yestFinalRef.get(k) ?? 0, c));
  }
  const dropUnrankedToday = makeUnrankedMaintFilter(todayRaw, sameTimeRef, yestFinalRef, nowMinEarly);
  const todayRows = dropAnchorEchoes(
    todayRaw.filter((r) => !isRankTargetRow(r) && !isPastRoundRow(r, now) && !isOffRoundRow(r) && !dropUnrankedToday(r)),
  );
  const dropUnrankedYest = makeUnrankedMaintFilter(yestRaw);
  const yestRows = dropAnchorEchoes(yestRaw.filter((r) => !isRankTargetRow(r) && !isOffRoundRow(r) && !dropUnrankedYest(r)));
  const dropUnrankedLw = makeUnrankedMaintFilter(lwRaw);
  const lwRows = dropAnchorEchoes(lwRaw.filter((r) => !isRankTargetRow(r) && !isOffRoundRow(r) && !dropUnrankedLw(r)));

  // 순위표 — 오늘분은 최근 30분만, 어제·지난주분은 기준선 계산용이라 전체를 쓴다
  const [rankTable, wideRankTable, yestRankTable, lwRankTable] = await Promise.all([
    fetchRankTable(today),
    fetchRankTable(today, false),   // 인원 역산 전용 — 값 산출에는 쓰지 않는다
    fetchRankTable(yesterday, false),
    fetchRankTable(lastWeek, false),
  ]);
  const prior = buildPrior([...todayRows, ...yestRows]);
  const growth = buildGrowth(yestRows);
  const lwGrowth = buildGrowth(lwRows);   // 지난주 같은 요일 성장 곡선 — '저번주지금' 열용
  const nowMin = Math.floor(((now + KST_OFFSET) % 86400000) / 60000);

  // 어제 같은 시각 = 어제 곡선의 그 시각까지 누적 최대(컷은 하루 중 상승만 하므로 이게 곧 그 시점 값).
  // 예전엔 "현재 시각과 가장 가까운 created_at 하나"를 골라 그 값과 정확히 일치하는 행만 추렸는데,
  // 수집은 앵커마다 제각기 다른 순간에 한 건씩 쓰이므로 그 묶음에 사실상 한 행밖에 없었다.
  // 결과적으로 18리그 전부 0칸이 되어 화면에서 '전날 동시간' 줄이 통째로 사라졌다.
  const sameTimeOf = (ct: number): Entry[] => {
    const out: Entry[] = [];
    for (const p of canonOf(ct)) {
      const arr = growth.get(`${ct}|${p}`);
      if (!arr?.length) continue;
      let v: number | null = null;
      for (const pt of arr) { if (pt.min <= nowMin) v = pt.cut; else break; }
      if (v == null || v <= 0) continue;
      out.push({ class_type: ct, percentile: p, cutoff_score: v, league_tier_id: TIER_BY_CLASS[ct] ?? "" });
    }
    return out;
  };

  // 지난주 같은 요일의 그 시각 값 — sameTimeOf 와 동일 로직, 곡선만 지난주 것.
  const lwSameTimeOf = (ct: number): Entry[] => {
    const out: Entry[] = [];
    for (const p of canonOf(ct)) {
      const arr = lwGrowth.get(`${ct}|${p}`);
      if (!arr?.length) continue;
      let v: number | null = null;
      for (const pt of arr) { if (pt.min <= nowMin) v = pt.cut; else break; }
      if (v == null || v <= 0) continue;
      out.push({ class_type: ct, percentile: p, cutoff_score: v, league_tier_id: TIER_BY_CLASS[ct] ?? "" });
    }
    return out;
  };

  // 18리그를 항상 내보낸다 — 데이터가 없는 리그도 키와 tier를 주어야 소비자가
  // 라벨을 숫자로 폴백하지 않는다(D1이 "500"으로 표시된 원인).
  const classTypes = Object.keys(TIER_BY_CLASS).map(Number).sort((a, b) => b - a);

  const result: Record<string, unknown> = {};
  for (const ct of classTypes) {
    const canon = canonOf(ct);
    // 오늘 실측이 하나도 없으면 빈칸으로 둔다. 어제 값을 진행률로 깎아 채우면
    // 리셋 직후 어제 규모의 숫자가 '실시간'으로 표시된다(A1 1%에 463,709가 뜬 원인).
    const drops: Drop[] = [];
    const todayRaw = reconstruct(ct, todayRows, yestRows, growth, nowMin, prior, rankTable, wideRankTable, yestRankTable, drops) ?? [];
    // 어제 대비 터무니없이 작은 값은 버린다.
    //
    // 칸이 하나뿐인 리그는 단조성 검사에 걸릴 상대가 없어 쓰레기값이 그대로 나간다
    // (실측 2026-08-09: D3 는 오늘 10% 한 칸뿐이었고 값 9 가 그대로 서빙됐다 — 어제 330,
    //  같은 시각 정답 221). 컷은 하루 중 상승만 하므로 낮에 어제의 5% 아래면 관측 사고다.
    // 리셋 직후에는 진짜로 0 근처이므로 **자정 후 3시간이 지난 뒤에만** 적용한다.
    // 문턱은 **시간에 따라 자란다**. 컷은 하루 종일 오르므로 아침의 정상값은 어제 최종의 몇 %에 불과하다.
    // 5% 고정이면 아침에 정상값이 버려진다(실측 2026-08-13 07:04: C1 80%=108 이 어제 2,695 의 4% 라
    // 폐기됐다 — 그 시각엔 정상값이다. C3 80% 도 같이 폐기).
    // 저녁에는 5% 가까이 올라가 원래 목적(관측 사고 차단)을 유지한다.
    // 제곱근 곡선을 쓰는 이유: 선형이면 낮 시간대 문턱이 너무 낮아져 실제 사고를 놓친다
    // (2026-08-09 D3 10%=9, 어제 330 의 2.7% — 낮에 발생했고 이 곡선에서는 계속 걸린다).
    const yestByP = new Map(yesterdayFinal(ct, yestRows, yestRankTable).map((e) => [e.percentile, e.cutoff_score]));
    const sameByP = new Map(sameTimeOf(ct).map((e) => [e.percentile, e.cutoff_score]));
    const dayRatio = Math.max(0, Math.min(1, (nowMin - 180) / (1440 - 180)));
    const minFrac = 0.05 * Math.sqrt(dayRatio);
    const todayEntries = nowMin < 180 ? todayRaw : todayRaw.filter((e) => {
      // 어제 같은 시각 값이 있으면 그게 가장 정확한 잣대다(시간 보정이 저절로 된다).
      const same = sameByP.get(e.percentile);
      if (same && same > 0) {
        if (e.cutoff_score >= same * 0.25) return true;
        drops.push({ percentile: e.percentile, cut: e.cutoff_score, reason: `어제 같은 시각 대비 과소 (${same}의 25% 미만)` });
        return false;
      }
      const y = yestByP.get(e.percentile);
      if (!y || !(y > 0) || e.cutoff_score >= y * minFrac) return true;
      drops.push({ percentile: e.percentile, cut: e.cutoff_score, reason: `어제 대비 과소 (어제 ${y}의 ${(minFrac * 100).toFixed(1)}% 미만)` });
      return false;
    });
    result[String(ct)] = {
      tier: TIER_BY_CLASS[ct],
      // dropStaleConflicts 는 reconstruct (4-d) 로 옮겼다. 여기서 한 번 더 돌리면
      // 순위표로 보완해 채운 칸(fresh=false)까지 "낡은 값"으로 다시 버려 빈칸이 된다.
      // pickMaint 를 **단조 검사보다 먼저** 돌린다. 50·60 이 함께 온 날(08-27) 에 나중에 걸면
      // 버려질 60 이 단조 부분수열 계산에 끼어들어 50 의 생사를 좌우한다.
      today: dropInversionsTracked(pickMaint(ct, todayEntries), drops),
      yesterday: dropInversions(pickMaint(ct, yesterdayFinal(ct, yestRows, yestRankTable))),
      yesterdaySameTime: dropInversions(pickMaint(ct, sameTimeOf(ct))),
      // 지난주 같은 요일 — tikdo '저번주'(최종)/'저번주지금'(그 시각). 보존 15일 전엔 빈 배열.
      lastWeek: dropInversions(pickMaint(ct, yesterdayFinal(ct, lwRows, lwRankTable))),
      lastWeekSameTime: dropInversions(pickMaint(ct, lwSameTimeOf(ct))),
      // 왜 빈칸인지 — 캐논 구간 중 오늘 값이 있었는데 버려진 것만 담는다.
      // 소비자는 모르는 키를 무시하므로 기존 화면에는 영향이 없다.
      dropped: drops.filter((d) => canon.includes(d.percentile)),
      // 왜 그 값이 나왔는지 뒤에서 따질 근거. 순위표가 비면 상한 검사·인원 역산이
      // 통째로 안 도는데, 밖에서는 그 사실이 안 보여 원인을 못 짚는다
      // (실측 2026-08-27 A3 1%: 상한 검사가 왜 안 걸리는지 확인할 방법이 없었다).
      // 소비자는 모르는 키를 무시하므로 화면에는 영향이 없다.
      rankInfo: {
        rows: rankTable.get(ct)?.length ?? 0,
        wide: wideRankTable.get(ct)?.length ?? 0,
        top: (rankTable.get(ct) ?? []).slice(0, 3),
      },
    };
  }
  return result;
}

// 어제 최종 확정 저장 — 조회 때마다 재계산하면 어제값이 흔들린다(동일 시각 tikdo 대비 +32% 실측).
// KST 자정 직전 산출물을 source='final', history_yn='Y' 로 한 세트 박아 고정한다.
// 마감 cron(KST 23:45~59)이 여러 번 돌아도 KST 23:55 가드 + KV 하루 1회 가드로 1회만 쓴다.
export async function persistFinalSnapshot(env: Env, force = false): Promise<{ ran: boolean; saved?: number; error?: string }> {
  const now = Date.now();
  const today = kstDate(now);
  const nowMin = Math.floor(((now + KST_OFFSET) % 86400000) / 60000);
  if (!force && nowMin < 1435) return { ran: false, error: "before 23:55 KST" };  // 23:55 = 1435분
  const stamp = "cutoff:last_final";
  if (!force) {
    const last = await env.TIKKE_SETTINGS.get(stamp);
    if (last === today) return { ran: false };
  }
  try {
    const payload = await computeCutoffs();
    const nowIso = new Date(now).toISOString();
    const rows: Array<Record<string, unknown>> = [];
    for (const [ctStr, v] of Object.entries(payload)) {
      const todayEntries = (v as { today?: Entry[] }).today ?? [];
      const tier = TIER_BY_CLASS[Number(ctStr)] ?? "";
      for (const e of todayEntries) {
        if (!(e.cutoff_score > 0)) continue;
        rows.push({
          class_type: Number(ctStr), percentile: e.percentile, cutoff_score: e.cutoff_score,
          league_tier_id: e.league_tier_id || tier, league_date: today, source: "final",
          history_yn: "Y", created_at: nowIso,
        });
      }
    }
    if (!rows.length) return { ran: false, error: "no entries to persist" };
    // 유니크 (class_type,percentile,league_tier_id,league_date,source) — merge-duplicates 로 재실행 안전.
    const res = await fetch(`${SB_URL}/rest/v1/league_cutoffs?on_conflict=class_type,percentile,league_tier_id,league_date,source`, {
      method: "POST",
      headers: { ...SB_HEADERS, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify(rows),
    });
    if (!res.ok) return { ran: false, error: `supabase ${res.status}: ${(await res.text()).slice(0, 200)}` };
    await env.TIKKE_SETTINGS.put(stamp, today);
    console.log(`[cutoffs] 어제 최종 확정 저장 ${rows.length}행 (${today})`);
    return { ran: true, saved: rows.length };
  } catch (err) {
    return { ran: false, error: String(err) };
  }
}

// 지정 리그의 지정 날짜 캐논 컷 — tikdo single 대응. date 생략 시 오늘.
export async function handleCutoffSingle(url: URL): Promise<Response> {
  const ct = Number(url.searchParams.get("leagueType"));
  if (!Number.isFinite(ct) || !TIER_BY_CLASS[ct]) {
    return new Response(JSON.stringify({ error: "invalid leagueType" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
  const today = kstDate(Date.now());
  const date = url.searchParams.get("date") || today;
  let entries: Entry[];
  if (date === today) {
    // 오늘은 재구성 산출물(실시간)을 그대로 쓴다.
    const payload = await computeCutoffs();
    entries = (payload[String(ct)] as { today?: Entry[] } | undefined)?.today ?? [];
  } else {
    // 과거 날짜는 그날 확정분(source='final') 우선, 없으면 그날 intraday 최종.
    const rows = await fetchDay(date);
    const dropUnranked = makeUnrankedMaintFilter(rows);
    const filtered = dropAnchorEchoes(rows.filter((r) => !isRankTargetRow(r) && !isOffRoundRow(r) && !dropUnranked(r)));
    const ranks = await fetchRankTable(date, false);
    entries = dropInversions(pickMaint(ct, yesterdayFinal(ct, filtered, ranks)));
  }
  const body = JSON.stringify({ leagueType: ct, tier: TIER_BY_CLASS[ct], date, cutoffs: entries });
  return new Response(body, { headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "max-age=120" } });
}

async function fetchFinalRange(ct: number, from: string, to: string): Promise<Row[]> {
  const res = await fetch(
    `${SB_URL}/rest/v1/league_cutoffs?source=eq.final&class_type=eq.${ct}&league_date=gte.${from}&league_date=lte.${to}&order=league_date.asc,percentile.asc&limit=2000`,
    { headers: SB_HEADERS },
  );
  if (!res.ok) return [];
  const rows = await res.json();
  return Array.isArray(rows) ? rows as Row[] : [];
}

// 지정 리그의 최근 N일 확정 추이 — tikdo history 대응. source='final' 행 기반(자정 확정 저장 후 채워짐).
export async function handleCutoffHistory(url: URL): Promise<Response> {
  const ct = Number(url.searchParams.get("leagueType"));
  if (!Number.isFinite(ct) || !TIER_BY_CLASS[ct]) {
    return new Response(JSON.stringify({ error: "invalid leagueType" }), { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
  let days = Number(url.searchParams.get("days") || 7);
  if (!Number.isFinite(days) || days < 1) days = 7;
  if (days > 15) days = 15;   // 보존 상한(final 15일)
  const now = Date.now();
  const to = kstDate(now);
  const from = kstDate(now - (days - 1) * 86400000);
  const rows = await fetchFinalRange(ct, from, to);
  const byDate: Record<string, Entry[]> = {};
  for (const r of rows) {
    const d = String(r.league_date);
    const c = cutOf(r);
    if (!(c > 0)) continue;
    (byDate[d] ??= []).push({ class_type: ct, percentile: Number(r.percentile), cutoff_score: c, league_tier_id: r.league_tier_id || TIER_BY_CLASS[ct] });
  }
  for (const d of Object.keys(byDate)) {
    byDate[d] = dropInversions(pickMaint(ct, byDate[d].sort((a, b) => a.percentile - b.percentile)));
  }
  const body = JSON.stringify({ leagueType: ct, tier: TIER_BY_CLASS[ct], dateRange: [from, to], byDate });
  return new Response(body, { headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "max-age=300" } });
}

/** fresh=1 이면 캐시를 건너뛴다 — 정기 점검용(rankings 와 같은 이유). */
export async function handleLeagueCutoffs(fresh = false): Promise<Response> {
  const cache = caches.default;
  const cacheReq = new Request(CACHE_KEY);

  const cached = fresh ? null : await cache.match(cacheReq);
  if (cached) {
    const body = await cached.text();
    return new Response(body, { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }

  try {
    const body = await fetchFromSupabase();

    await Promise.all([
      cache.put(cacheReq, new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${CACHE_TTL}` } })),
      cache.put(new Request(CACHE_KEY + ":stale"), new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "max-age=86400" } })),
    ]);

    return new Response(body, { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  } catch (err) {
    const stale = await cache.match(new Request(CACHE_KEY + ":stale"));
    if (stale) {
      const body = await stale.text();
      return new Response(body, { headers: { ...CORS_HEADERS, "Content-Type": "application/json", "X-Cache": "stale" } });
    }
    return new Response(JSON.stringify({ error: String(err) }), { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
}
