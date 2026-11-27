// 일간 TikTok 랭킹 전수 수집 — Cloudflare Worker Cron용
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore — nodejs_compat 활성화 시 사용 가능
import { isStorablePct } from "../../../../packages/shared/src/league";
import { createHash } from "node:crypto";

// Supabase 응답은 gzip 이 훨씬 작다(실측: 순위표 1000행이 138KB → 32KB, 77% 감소).
// Workers 의 fetch 는 Accept-Encoding 을 알아서 붙여 주지 않으므로 **직접 요청해야** 한다.
// 무료 한도 5GB 대비 19.77GB 를 쓰던 원인의 큰 축이 이 압축 누락이었다.
function sbHeaders(key: string): Record<string, string> {
  return { apikey: key, Authorization: `Bearer ${key}`, "Accept-Encoding": "gzip" };
}

// ── 명단 조회 KV 캐시 ─────────────────────────────────────────────────────────
// 아래 명단 조회들은 5분 크론마다 최근 7일치(실측 35,921행, 페이지 상한 20,000행)를
// 처음부터 다시 읽는다. 모듈 전역 캐시가 있었지만 **Workers 아이솔레이트는 크론 사이에
// 살아남지 않아** 사실상 매번 미스였다. 그래서 전송량이 데이터 증가에 정비례로 늘었고
// 2026-08-25 무료 한도(5GB)를 넘겨 프로젝트가 exceed_egress_quota 로 차단됐다.
//
// 이 명단들은 하루 단위로만 바뀐다(한 사람당 하루 1행). 5분마다 다시 셀 이유가 없다.
// KV 로 옮겨 크론 간에 실제로 재사용되게 한다.
const KR_SET_CACHE_TTL = 3600; // 1초 단위. 1시간 = 크론 12회당 1회만 원본 조회.

async function cachedIdSet(
  env: Env | undefined,
  cacheKey: string,
  load: () => Promise<Set<string>>,
): Promise<Set<string>> {
  const kv = env?.TIKKE_SETTINGS;
  if (kv) {
    try {
      const raw = await kv.get(cacheKey);
      if (raw) {
        const arr = JSON.parse(raw) as string[];
        if (Array.isArray(arr) && arr.length) return new Set(arr);
      }
    } catch { /* 캐시 파손은 무시하고 원본 조회로 간다 */ }
  }
  const fresh = await load();
  // 빈 집합은 캐시하지 않는다 — 일시적 조회 실패를 1시간 동안 굳히면
  // 그 사이 수집 판정이 통째로 죽는다(과거 자격 소실로 리그가 멈춘 것과 같은 형태).
  if (kv && fresh.size) {
    try {
      await kv.put(cacheKey, JSON.stringify([...fresh]), { expirationTtl: KR_SET_CACHE_TTL });
    } catch { /* 캐시 저장 실패가 수집을 막지 않게 */ }
  }
  return fresh;
}
import type { Env } from "./auth";
import { adminKey } from "./auth";
import { resolveRoomId, upsertAnchorState, harvestRanksAsSeeds, resolveDisplayId,
         fetchCanonThresholds, fetchTargetedSeeds, canonPctsOf } from "./league-discovery";
import { sendDiscordAlert } from "./discord";
import { runLiveDiscovery } from "./live-discovery";
import { loadVerifiedAnchors, addVerifiedAnchors } from "./kr-anchors";
import { KR_LEAGUE_SEEDS } from "./kr-league-seeds";

const STUDIO_DEVICE_ID = "7554000689589044756";
const STUDIO_INSTALL_ID = "7554001404097169173";

interface RankEntry {
  broadcaster_unique_id: string;
  display_id: string;
  nickname: string;
  rank: number;
  score: number;
  snapshot_date: string;
  period_end: number;
  class_type?: number; // 리그 구분 — 없으면 여러 리그가 섞여 백분위를 계산할 수 없다
  updated_at?: string; // 갱신 시각 — 옛 라벨로 남은 행을 소비 단계에서 배제하는 기준
  room_id?: string;    // 이 방송인을 바로 폴링하기 위한 방 ID (방 찾기 호출이 불필요해진다)
  region?: string;     // 'kr'만 쓴다 — 아래 KR_ONLY 주석 참고
}

// ── 한국 리그만 수집 ────────────────────────────────────────────────────────
// TikTok 리그 순위표는 지역별로 갈린다. 해외 앵커를 프로브하면 그 지역 목록과 그 지역 컷이
// 한국 리그 것으로 저장되고, 저장된 목록이 다시 프로브 대상이 되어(순위표 → 대상 → 순위표)
// 리그 하나가 통째로 해외로 뒤집힌다.
// 실측 2026-08-02: A1 목록 1위가 Tyler River 2,197,445였으나 실제 한국 A1 1위는 585,100이었다.
// Tikke 사용자가 몰린 B·C·D는 한국으로 유지됐고, 한국 사용자가 없는 A리그만 넘어갔다.
//
// 신뢰 근거는 두 가지뿐이다: 이미 region='kr'로 확인된 앵커, 그리고 아래 부트스트랩 계정.
// 사용자 등록 방(src='user')과 데스크탑 연결 방을 무조건 신뢰하던 것은 폐기했다 —
// 검증 없이 통과하는 경로가 하나만 있어도 그리로 해외 순위표가 들어오고, 그것이 kr로 저장되는
// 순간 신뢰 집합에 편입돼 고리가 다시 이어진다(실측: 정리 12분 만에 A1·A3 재오염).
// 한국 앵커의 순위표에 등장한 99명은 같은 한국 리그이므로 kr로 저장되어 신뢰가 번진다.
// 한국 리그 신뢰의 명시적 시작점. 한국 앵커가 하나도 없는 리그(A리그)를 되살리는 용도라
// 고리그 위주로 둔다. K가 방송 중인 것을 직접 확인해 준 계정만 넣을 것 — 여기가 오염되면
// 아래 신뢰 전파가 통째로 오염된다.
// K가 방송 확인해 준 계정 + tiktok.com/live 한국 라이브 목록에서 확인한 계정.
// 리그 주석은 참고용이다 — 부트스트랩은 라이브 응답 class_extra.class_type에서 리그를 읽으므로
// 승급·강등이나 주석 오류와 무관하게 동작한다(user_league_data의 리그 값은 정체돼 믿을 수 없다).
// **여기가 오염되면 신뢰 전파 전체가 오염된다.** 한국 계정임이 확인된 것만 넣을 것.
const KR_BOOTSTRAP_HOSTS = [
  // K 확인
  "000819_", "hu0o0oh", "rjslr23", "koreano767",   // A1 연꿍·L엘·KEN
  "choi_wooon",                                     // A1 (2026-08-03 K 확인, 당일 순위표 88위 실재)
  "ryuperto",                                       // A2 Ryuperb
  "like_hajihyo", "bbois1004", "dbwjddlek_", "gkgkaos09", // A3 지효·유정·Soo
  "nineone2828",                                    // B2 GUWON
  // tiktok.com/live 한국 라이브에서 확인 (다수가 이미 kr 명단에 실재)
  "worldhera",                                      // A1 Hera
  "roosia._.ovo", "ee_jjj",                         // A2 루시아·유키
  "eon__ji",                                        // A3 언지
  ".joraeng",                                       // B1 잼잼이
  "taeri1122",                                      // B4 Taeri
  "ssony223", "lua43794",                           // B3 SSONY·ʟᴜᴀ
  "tttttttk__",                                     // B5 사랑 SaRang
  "zzangyoni", "bongsun__",                         // C2 YONI·봉순이
  "bug920725",                                      // C3 장춘식
  ".soo255", "chl8379",                             // C4 수soo·백샤벨
  "seohee_555",                                     // C5 서희신당
  "wonyyy233",                                      // D2 원희
  "rock.0902", "sori.ppp", "mooa_world",            // D5 sweet-voice·지유·Mooa
  // 외부 순위 대조로 우리 명단이 한국임을 확인한 리그의 상위권 (닉네임 일치 → display_id 역인덱스)
  "kazu_o99", "kongdury_sue", "myhomechuru", "yooxoexooe",   // C1 kazu·콩이댁·추르·당여원
  "moonzzi0808", "dalbi.ary", "tonypony97",                  // D1 문찌·달비·TONY
  "minyoohyun_", "daha127_",                                 // D2 민유현·다하
  "jinokim_tv", "ruibin_kr", "seolmin_0719",                 // D3 지노킴·ruibin·강설민
  "tak44792", "w_.woo._w", "tkdgus1001",                     // D4 Tak·우푸푸·어싱크루현이
  "kingjin.official", "98_0.0_", "katusamin77",              // D5 KINGJIN·이안·rokamin
];
// 리그별로 자동 후보를 몇 명까지 시도할지. 대부분 방송 중이 아니라 여러 명 필요하다.
const KR_SEED_TRIES_PER_LEAGUE = 10;
// 외부 부트스트랩 목록에서 리그당 시도할 수. 우리 시드 뒤에 오는 보충분이라 작게 잡는다.
const KR_EXT_SEED_TRIES = 4;
// 리그별로 후보를 이만큼 받아 두고 실행마다 8명씩 돌려 쓴다. 상위 몇 명은 고정으로 남긴다.
const KR_SEED_POOL = 150;
// 시드 폴백 최대 소급 일수 — 스냅샷 보존 기간과 맞춘다
const SEED_LOOKBACK_DAYS = 7;
const KR_SEED_KEEP_TOP = 2;
// 부트스트랩 전체 시도 상한 — 1명당 방찾기+순위조회 2콜이라 크론 예산을 지킨다.
// 앵커 확보가 전체 정확도의 병목이다. 브라우저 라이브 목록 경로가 막혀(데이터센터 IP)
// 이 훑기가 유일한 공급원이 됐다. resolveRoomId는 무서명 api-live 한 번이라 싸다 —
// 120회 × 350ms ≈ 42초로 5분 크론 안에 충분히 들어간다.
// 간격을 1.3s 로 늘렸으므로 예산도 줄인다 — 40 × 1.3s ≈ 52s. 시드는 5분 슬롯마다
// 회전하므로 실행당 적게 봐도 하루 단위로는 풀 전체를 훑는다.
const KR_BOOTSTRAP_BUDGET = 40;
// 공개 라이브 목록에서 발견한 방을 처리할 별도 예산 — 시드 예산을 잠식하지 않게 분리한다.
const LIVE_LIST_BUDGET = 20;
// 부트스트랩은 "순위표가 낡은 리그"를 대상으로 한다. 처음엔 A리그만 봤는데, 서빙은 30분 이내
// 순위표만 쓰므로 어느 리그든 갱신이 끊기면 그 리그의 빈 구간을 못 채운다
// (실측 2026-08-02: C4·C5·D3·D4가 09:45 이후 갱신이 끊겨 10% 칸이 통째로 비었다).
const ALL_CLASSES = [2000, 1900, 1800, 1500, 1400, 1300, 1200, 1100, 1000, 900, 800, 700, 600, 500, 400, 300, 200, 100];
// 이 시간 안에 갱신된 순위표가 있으면 그 리그는 건너뛴다(서빙의 신선도 기준과 같게 맞춘다).
const RANK_STALE_MS = 30 * 60 * 1000;

// DB 상태 확인. 한 번의 크론 실행은 Supabase 를 수십 번 부르는데, DB 가 이미 느리거나 죽어 있으면
// 그 호출들이 전부 타임아웃까지 붙잡고 있으면서 회복을 늦춘다(2026-11-27 장애 중에도 5분마다 계속 호출).
// 가벼운 조회 하나로 먼저 확인하고, 5xx·429·5초 초과면 이번 실행을 통째로 건너뛴다. 5분 뒤 실행이 다시 잰다.
async function supabaseHealthy(supabaseUrl: string, supabaseKey: string, tag: string): Promise<boolean> {
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/league_cutoffs?select=class_type&limit=1`, {
      headers: sbHeaders(supabaseKey),
      signal: AbortSignal.timeout(5_000),
    });
    if (res.status >= 500 || res.status === 429) {
      console.error(`[${tag}] Supabase ${res.status} — DB 보호를 위해 이번 실행 건너뜀`);
      return false;
    }
    return true;
  } catch (e) {
    console.error(`[${tag}] Supabase 응답 없음(${String(e).slice(0, 80)}) — 이번 실행 건너뜀`);
    return false;
  }
}

// 최근 갱신된 순위표가 있는 리그 목록 — 나머지가 부트스트랩 대상이다.
async function fetchFreshRankClasses(supabaseUrl: string, supabaseKey: string): Promise<Set<number>> {
  const out = new Set<number>();
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const since = new Date(Date.now() - RANK_STALE_MS).toISOString();
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${today}&region=eq.kr` +
      `&updated_at=gte.${since}&select=class_type&limit=5000`,
      { headers: sbHeaders(supabaseKey) },
    );
    if (!res.ok) return out;
    const rows = (await res.json()) as Array<{ class_type: number }>;
    for (const r of rows) if (Number.isFinite(Number(r.class_type))) out.add(Number(r.class_type));
  } catch (e) {
    console.error("[cutoff-cron] 신선 순위표 리그 조회 실패:", String(e).slice(0, 120));
  }
  return out;
}

// 리그별 한국 앵커 후보 — 이미 region='kr'로 확인된 사람들 중 상위권 순으로 뽑는다.
// 하드코딩 목록만으로는 그들이 방송을 쉬면 리그가 통째로 비므로, 검증된 목록에서 후보를 넓힌다.
// **반드시 region='kr'만 본다** — 오염된 목록에서 뽑으면 오염을 스스로 퍼뜨리게 된다.
// display_id로 방을 찾으므로 room_id가 없는 옛 행(신선도 밖이라 일반 프로브 경로가 건너뛰는 행)도 쓸 수 있다.
// 리그마다 따로 조회한다. 예전엔 class_type=in.(...) 한 방에 limit=600 이었는데, 그 쿼터를
// class_type 오름차순으로 앞 리그가 먼저 먹어 뒤 리그가 잘릴 수 있었다.
//
// 오늘 행이 없으면 **어제** 명단에서 시드를 가져온다. 이게 없으면 구조가 물린다 —
// 시드가 있어야 순위표가 생기고 순위표가 있어야 시드가 생기는데, 자정에 오늘 명단이 비면
// 그 리그는 하루 종일 스스로 복구할 수 없다(2026-08-03 실측: A2·B1·B4·C5·D4·D5가 시드 0개).
// 어제 kr로 확인된 사람은 오늘도 같은 사람이므로 신뢰는 신원으로 이어진다. 그들의 순위표가
// 한 번 저장되면 그 명단이 오늘의 기준선이 되어 이후는 평소 경로로 돈다.
async function fetchKrSeedsByLeague(
  supabaseUrl: string, supabaseKey: string, classTypes: number[],
): Promise<{ seeds: Map<number, string[]>; emptyToday: Set<number> }> {
  const seeds = new Map<number, string[]>();
  const emptyToday = new Set<number>();
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() + 9 * 3600 * 1000 - 86400000).toISOString().slice(0, 10);
  const headers = sbHeaders(supabaseKey);
  const pick = async (ct: number, day: string): Promise<string[]> => {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${day}&region=eq.kr` +
      `&class_type=eq.${ct}&display_id=neq.&select=display_id&order=rank.asc&limit=${KR_SEED_POOL}`,
      { headers },
    );
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{ display_id: string }>;
    return rows.map((r) => r.display_id).filter(Boolean);
  };
  // 후보를 실행마다 돌려 쓴다. 예전엔 순위 상위 8명 고정이라, 그 8명이 자는 시간대엔
  // 리그에 검증된 한국인이 100명 넘게 있어도 찌를 대상이 없어 하루 종일 멈췄다
  // (2026-08-03 18:30 실측: A1 시드 8명 전원 오프라인).
  //
  // **회전분이 목록 앞에 온다.** 순회는 라운드로빈 × 예산 45라 낡은 리그가 14개면 리그당
  // 앞 2~3명만 실제로 시도된다. 처음엔 상위 2명을 앞에 고정했더니 그 2명이 라운드 0·1을
  // 전부 차지해 회전분이 사실상 한 번도 안 불렸고, 수집은 그대로 죽어 있었다
  // (2026-08-03 21:00 실측: 배포 후 7크론 동안 변화 없음. A1 고정 2명은 계속 오프라인).
  // 고정 상위는 뒤로 보낸다 — 예산이 남는 실행에서만 시도되는 보너스로 강등.
  const slot = Math.floor(Date.now() / (5 * 60 * 1000)); // 5분 크론 슬롯
  // 회전분은 목록의 **연속 구간**이 아니라 전 구간에 흩뿌려 고른다.
  // 연속 구간이면 한 실행이 비슷한 순위대만 보는데, 순위대별로 방송 시간대가 몰려 있다 —
  // 상위권은 밤에 방송하고 오전엔 통째로 쉰다(2026-08-04 09:40 실측: C1·C3·D1 상위 20명
  // 전원 오프라인, 전 구간 흩뿌려 40명 보니 리그당 1~3명 라이브). 흩뿌리면 어느 시간대든
  // 방송 중인 순위대에 걸린다.
  const rotate = (list: string[]): string[] => {
    if (list.length <= KR_SEED_TRIES_PER_LEAGUE) return list;
    const top = list.slice(0, KR_SEED_KEEP_TOP);
    const rest = list.slice(KR_SEED_KEEP_TOP);
    const take = KR_SEED_TRIES_PER_LEAGUE - KR_SEED_KEEP_TOP;
    const out: string[] = [];
    const stride = rest.length / take;           // 구간 폭
    const jitter = slot % Math.max(1, Math.floor(stride)); // 실행마다 구간 안에서 한 칸씩 이동
    for (let i = 0; i < take; i++) {
      const idx = (Math.floor(i * stride) + jitter) % rest.length;
      out.push(rest[idx]);
    }
    out.push(...top);
    return [...new Set(out)];
  };
  for (const ct of classTypes) {
    try {
      let list = await pick(ct, today);
      if (!list.length) {
        emptyToday.add(ct);
        // 어제 하루만 보면 물림이 매일 깊어진다. 하루 놓치면 다음 날 "어제"도 비고,
        // 그 리그는 영영 후보가 0명이 된다(2026-08-04 실측: A2·B4·C5·D4·D5 후보 0명).
        // 보존 기간(7일)까지 거슬러 가장 최근에 명단이 있던 날을 쓴다.
        for (let back = 1; back <= SEED_LOOKBACK_DAYS && !list.length; back++) {
          const day = new Date(Date.now() + 9 * 3600 * 1000 - back * 86400000).toISOString().slice(0, 10);
          list = await pick(ct, day);
        }
      }
      if (list.length) seeds.set(ct, rotate(list));
    } catch (e) {
      console.error(`[cutoff-cron] 한국 시드 조회 실패 ct=${ct}:`, String(e).slice(0, 120));
    }
  }
  return { seeds, emptyToday };
}

// 새 순위표가 그 리그의 기존 한국 명단과 얼마나 겹치는지 본다.
// 같은 리그의 순위표는 시각이 달라도 명단이 크게 겹치지만, 다른 지역 목록은 거의 안 겹친다.
// 앵커 신뢰만으로는 부족했다 — 과거에 잘못 kr로 표시된 앵커가 남아 있으면 그 사람을 통해
// 해외 목록이 다시 들어온다(실측 2026-08-02 D5: 게이트 배포 후에도 해외 99명이 저장됐다).
// 리그에 아직 한국 명단이 없으면(첫 부트스트랩) 비교 대상이 없으므로 통과시킨다.
const MIN_LEADERBOARD_OVERLAP = 15;

// 그 리그 한국 순위표의 최고 점수. 지역이 다르면 점수 규모 자체가 다르므로
// 명단 비교와 독립적인 판별 근거가 된다(실측 2026-08-02 A3: 한국 89,094 vs 해외 581,981 = 6.5배).
// 명단 비교만으로는 샜다 — 해외 앵커를 프로브할 때마다 자기 행이 하나씩 kr로 쌓여
// 나중에 그 해외 목록이 자기들끼리 겹쳐 통과해 버린다.
const LEADERBOARD_TOP_RATIO = 3;

// establish 윈도우(오늘 kr 기준선이 아직 없는 KST 새 날 시작)에서 쓰는 절대 상한 배수.
// 오늘 max 가 없어 LEADERBOARD_TOP_RATIO 가드가 죽는 구멍을 막는다 — 어제 kr 중앙값 기준.
// 중앙값은 소수 오염(상위 클러스터)에 강건하고, 해외 보드는 스케일 10배+ 라 걸린다
// (실측: A1 어제 중앙값 149K × 12 = 1.79M < 해외 2.48M; 정상 한국 top 585K 는 통과).
const ESTABLISH_MEDIAN_RATIO = 12;

// 어제 그 리그 한국 순위표의 중앙 점수. establish 윈도우에서 오늘 max 대신 쓰는 절대 기준.
async function fetchLeagueKrMedianScore(
  supabaseUrl: string, supabaseKey: string, classType: number,
): Promise<number | null> {
  // 어제가 비어 있으면(수집이 끊겼던 리그) 보존 기간까지 거슬러 명단이 있던 날을 쓴다.
  // 어제 하루만 보면 중앙값이 null → 점수 가드가 통째로 죽어 무검증이 된다.
  for (let back = 1; back <= KR_MEMBER_LOOKBACK_DAYS; back++) {
    const day = new Date(Date.now() + 9 * 3600 * 1000 - back * 86400 * 1000).toISOString().slice(0, 10);
    try {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${day}&region=eq.kr` +
        `&class_type=eq.${classType}&select=score&order=score.desc&limit=500`,
        { headers: sbHeaders(supabaseKey) },
      );
      if (!res.ok) continue;
      const rows = (await res.json()) as Array<{ score: number }>;
      const scores = rows.map((r) => Number(r.score)).filter((n) => Number.isFinite(n) && n > 0);
      if (scores.length < MIN_LEADERBOARD_OVERLAP) continue;
      return scores[Math.floor(scores.length / 2)]; // desc 정렬이므로 중앙 인덱스 = 중앙값
    } catch { /* 다음 날짜 */ }
  }
  return null;
}

// 어제(또는 보존 기간 내 마지막으로 명단이 있던 날) 그 리그 한국 순위표의 **최고** 점수.
// 오늘 기준선이 만료됐을 때 쓰는 폴백이다. 중앙값이 아니라 최고점을 쓰는 이유는
// 비교 대상이 유입 보드의 **최고점**이기 때문이다 — 성격이 다른 두 값을 배수로 재면 안 된다.
// 실측(2026-08-07): 어제 D1 최고 86,639 / 중앙 1,813 = 48배, D3 는 503배.
// 즉 정상 보드조차 "중앙값 × 12" 를 항상 넘는다.
async function fetchLeagueKrPrevTopScore(
  supabaseUrl: string, supabaseKey: string, classType: number,
): Promise<number | null> {
  // **어제 하루가 아니라 보존 창 전체의 최대**를 쓴다. 어제 수집이 끊겼으면 어제 최고점이
  // 실제보다 훨씬 낮게 남고, 그걸 천장으로 삼으면 오늘 정상 보드가 초과로 걸린다
  // (2026-08-07 실측: D2 어제 50,451 vs 오늘 실제 255,100 → 5.1배로 오탐. 창 최대는 215,463 = 1.2배).
  // 리그의 "하루 최고점이 대략 어디까지 가는가"는 며칠에 걸쳐 봐야 제대로 잡힌다.
  const from = new Date(Date.now() + 9 * 3600 * 1000 - KR_MEMBER_LOOKBACK_DAYS * 86400 * 1000).toISOString().slice(0, 10);
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=gte.${from}&snapshot_date=lt.${today}` +
      `&region=eq.kr&class_type=eq.${classType}&select=score&order=score.desc&limit=1`,
      { headers: sbHeaders(supabaseKey) },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ score: number }>;
    const v = Number(rows?.[0]?.score);
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
}

// 어제 최고점 대비 허용 배수.
//
// 처음엔 3배로 뒀다가 6배로 올렸다(2026-08-07 16시). 3배로는 **정상 한국 보드가 막혔다** —
// 외부 대조로 확인: 우리가 거부한 D2 유입최고 255,110 은 실제 D2 최고 255,100,
// D5 96,998 은 실제 97,000 이었다. 둘 다 진짜 보드다.
// 원인은 기준값 쪽이다. 어제 저장된 D2 최고가 50,451 인데 오늘 실제는 255,100 —
// **어제 데이터가 하루를 다 담지 못한 미완성 값**이라 천장으로 쓰면 정상 성장이 5배로 보인다.
//
// 기준을 "어제 하루"에서 "보존 창 전체의 최대"로 바꾼 뒤(fetchLeagueKrPrevTopScore 주석 참고)
// 정상 보드의 배수가 크게 내려가, 6배에서 **4배로 조였다**. 양쪽이 동시에 좋아진다.
// 실측(2026-08-07, 창 최대 기준): 정상 D2 1.2배·D5 2.2배·D1 1.2배·D3 0.3배
//   / 막아야 하는 해외 2026-08-02 A3 한국 89,094 vs 해외 581,981 = 6.5배.
// 정상 최대 2.2배와 해외 6.5배 사이라 여유가 충분하다.
// 그래도 상한이 하나뿐인 방어라는 점은 그대로다 — D 리그에서는 명단 가드가 사실상 작동하지 않아
// (겹침 13~30%가 정상) 이 가드가 마지막 방어선이다. 올릴 때는 반드시 실측을 먼저 볼 것.
const PREV_TOP_RATIO = 4;

// ── 정지 탈출 조건 ──────────────────────────────────────────────────────────
// 점수 규모 가드는 기준값이 틀리면 스스로 못 빠져나온다(버림 → 데이터 안 쌓임 → 기준 그대로 → 또 버림).
// 임계값을 잘 잡아도 기준이 깨지는 날은 또 온다. 그래서 구조로 푼다 —
// 연속으로 걸리는 리그는 "한국인이 섞여 있다"는 조건 하에 한 번 통과시켜 기준을 다시 세운다.
// 5분 cron 기준 12회 = 약 1시간. 이보다 짧으면 일시적 이상값에도 문이 열린다.
const STALL_ESCAPE_TRIES = 12;
// 해외 보드는 우리 한국 명단과 겹침이 0에 가깝다(실측). 반대로 정상 D 리그 보드는
// 겹침이 13~30% 다(우리 명단 커버리지가 그 정도라 낮게 나오는 것이지 오염이 아니다).
// 두 분포 사이에 문턱을 둔다 — 인원 수와 비율을 함께 요구해 작은 보드의 우연 일치를 막는다.
const STALL_ESCAPE_MIN_MEMBERS = 5;
const STALL_ESCAPE_MIN_PCT = 0.10;

// 관측된 겨냥 자리를 재사용할 유효 기간. 이보다 낡으면 그 자리를 믿지 않고 다시 훑는다.
const AIM_RANK_FRESH_MS = 45 * 60 * 1000;

// 기준선으로 쓸 최고 점수는 **신선한 관측**에서만 뽑는다.
// 점수는 KST 자정에 0으로 리셋되고 하루 종안 자라므로, 자정 직후 관측을 기준선으로 쓰면
// 낮의 진짜 보드가 수십 배로 보여 무조건 "다른 지역"으로 폐기된다
// (2026-08-04 실측: C1 기준선이 자정값 15,385 에 9시간 고정돼 낮 보드가 계속 거부됐다).
// 신선한 관측이 없으면 null 을 돌려 establish 경로(어제 중앙값 × 12)로 넘긴다.
const TOP_SCORE_FRESH_MS = 3 * 3600 * 1000;

async function fetchLeagueKrTopScore(
  supabaseUrl: string, supabaseKey: string, classType: number,
): Promise<number | null> {
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const since = new Date(Date.now() - TOP_SCORE_FRESH_MS).toISOString();
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${today}&region=eq.kr` +
      `&class_type=eq.${classType}&updated_at=gte.${since}&select=score&order=score.desc&limit=1`,
      { headers: sbHeaders(supabaseKey) },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ score: number }>;
    const v = Number(rows?.[0]?.score);
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
}

// 대조 명단을 거슬러 볼 기간(일). 시드 폴백과 같은 창을 쓴다.
const KR_MEMBER_LOOKBACK_DAYS = 7;

// 최근 그 리그의 한국 명단. 오늘 기준선이 없는 리그를 수립할 때 대조용으로 쓴다 —
// 오늘 비교 대상이 없다고 무검증으로 통과시키면 먼저 도착한 목록이 그날 진실이 된다.
//
// 예전엔 **어제 하루치**만 봤다. 그게 리그가 매일 하나씩 죽는 래칫이었다.
// KST 자정에 전 리그가 0으로 리셋되는데, 어제 비었던 리그는 대조할 명단이 없어
// roster 등급 수립이 거부되고(:801) → 오늘도 비고 → 내일은 "어제"가 비어 또 거부된다.
// 한 번 놓치면 부트스트랩 계정이 있는 리그 말고는 영원히 못 돌아온다
// (2026-08-04 실측: 08-02 18개 전부 → 08-03 12개 → 08-04 6개로 감소).
//
// 보존 기간까지 거슬러 가장 최근 명단을 쓴다. 겹침 임계(15명 또는 유입의 60%)는 그대로라
// 해외 목록은 여전히 겹침 0으로 걸린다 — 느슨해지는 건 "언제 것과 대조하냐"뿐이다.
async function fetchLeagueKrMembersRecent(
  supabaseUrl: string, supabaseKey: string, classType: number,
): Promise<Set<string>> {
  const out = new Set<string>();
  const kstNow = Date.now() + 9 * 3600 * 1000;
  const today = new Date(kstNow).toISOString().slice(0, 10);
  const from = new Date(kstNow - KR_MEMBER_LOOKBACK_DAYS * 86400000).toISOString().slice(0, 10);
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=gte.${from}&snapshot_date=lt.${today}` +
      `&region=eq.kr&class_type=eq.${classType}&select=broadcaster_unique_id` +
      `&order=snapshot_date.desc&limit=1000`,
      { headers: sbHeaders(supabaseKey) },
    );
    if (!res.ok) return out;
    const rows = (await res.json()) as Array<{ broadcaster_unique_id: string }>;
    for (const r of rows) if (r.broadcaster_unique_id) out.add(String(r.broadcaster_unique_id));
  } catch { /* 없으면 빈 집합 — 호출부가 대조 명단 없음으로 처리한다 */ }
  return out;
}

/**
 * **리그 무관** 최근 한국 방송인 명단. 겹침 대조의 기준을 여기로 넓힌다.
 *
 * 왜: 우리가 판별하려는 건 "이 순위표가 한국 것이냐"이지 "이 사람이 그 리그냐"가 아니다.
 * 그런데 리그별 명단으로 대조하면 **자정 승급·강등으로 명단이 통째로 바뀔 때 무너진다** —
 * 2026-08-05 실측: 어제 D2 상위(iinuuuj·babe_25922·lu_deng2)가 오늘 전부 D1 로 올라가면서
 * 진짜 D2 순위표가 겹침 2/99 로 거부됐고, D2·D4·D5 가 20시간 동안 한 건도 수집되지 않았다.
 * 그동안 서빙은 어제 데이터로 메워져 겉으로는 "빈 리그 0"으로 보였다.
 *
 * 리그를 풀면 해외 판별력은 그대로다 — 해외 아이디는 어느 한국 리그 명단과도 겹치지 않는다.
 * 한 run 안에서 18리그가 같은 결과를 쓰므로 짧게 캐시한다.
 */
let krAnyCache: { at: number; ids: Set<string> } | null = null;
const KR_ANY_TTL_MS = 10 * 60 * 1000;

async function fetchKrMembersAnyLeague(
  supabaseUrl: string, supabaseKey: string, env?: Env,
): Promise<Set<string>> {
  return cachedIdSet(env, "kr:any", () => fetchKrMembersAnyLeagueUncached(supabaseUrl, supabaseKey));
}

async function fetchKrMembersAnyLeagueUncached(
  supabaseUrl: string, supabaseKey: string,
): Promise<Set<string>> {
  if (krAnyCache && Date.now() - krAnyCache.at < KR_ANY_TTL_MS) return krAnyCache.ids;
  const out = new Set<string>();
  const kstNow = Date.now() + 9 * 3600 * 1000;
  const today = new Date(kstNow).toISOString().slice(0, 10);
  const from = new Date(kstNow - KR_MEMBER_LOOKBACK_DAYS * 86400000).toISOString().slice(0, 10);
  try {
    for (let offset = 0; offset < 6000; offset += 1000) {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=gte.${from}&snapshot_date=lte.${today}` +
        `&region=eq.kr&class_type=not.is.null&select=broadcaster_unique_id` +
        `&order=snapshot_date.desc&limit=1000&offset=${offset}`,
        { headers: sbHeaders(supabaseKey) },
      );
      if (!res.ok) break;
      const rows = (await res.json()) as Array<{ broadcaster_unique_id: string }>;
      if (!Array.isArray(rows) || !rows.length) break;
      for (const r of rows) if (r.broadcaster_unique_id) out.add(String(r.broadcaster_unique_id));
      if (rows.length < 1000) break;
    }
  } catch { /* 없으면 빈 집합 — 기존 리그별 명단으로만 판정한다 */ }
  if (out.size) krAnyCache = { at: Date.now(), ids: out };
  return out;
}

/**
 * **지역 확인된 한국 방송인** — 최근 7일 안에 한국 보드에 `KR_STICKY_MIN_DAYS`일 이상 등장한 사람.
 *
 * 왜 리그가 아니라 지역인가: 승급·강등으로 **리그는 매일 바뀌지만 지역은 안 바뀐다.**
 * 기존 판별은 "이 사람이 어제 그 리그에 있었나"를 물어서 자정마다 무너졌다
 * (2026-08-05 실측: 어제 D2 상위가 통째로 D1 로 올라가자 D2·D4·D5 가 20시간 정지).
 * 물어야 할 것은 "이 사람이 한국 방송인인가"이고, 그건 리그가 갈려도 유지된다.
 *
 * 순환 주의: 이 집합은 우리가 찍은 region='kr' 도장을 되읽는다. 과거 A3 가 이 경로로
 * 해외 보드에 오염됐다. 그래서 **서로 다른 날 2일 이상** 등장을 요구하고, 이 자격으로도
 * 점수 규모 가드는 면제하지 않는다. 한 번 잘못 들어온 보드가 곧바로 기준이 되지 못하게 한다.
 */
const KR_STICKY_MIN_DAYS = 2;
let krStickyCache: { at: number; ids: Set<string> } | null = null;
const KR_STICKY_TTL_MS = 10 * 60 * 1000;

async function fetchKrStickyBroadcasters(
  supabaseUrl: string, supabaseKey: string, env?: Env,
): Promise<Set<string>> {
  if (krStickyCache && Date.now() - krStickyCache.at < KR_STICKY_TTL_MS) return krStickyCache.ids;
  return cachedIdSet(env, "kr:sticky", () => fetchKrStickyBroadcastersUncached(supabaseUrl, supabaseKey));
}

async function fetchKrStickyBroadcastersUncached(
  supabaseUrl: string, supabaseKey: string,
): Promise<Set<string>> {
  const days = new Map<string, Set<string>>();
  const kstNow = Date.now() + 9 * 3600 * 1000;
  const today = new Date(kstNow).toISOString().slice(0, 10);
  const from = new Date(kstNow - KR_MEMBER_LOOKBACK_DAYS * 86400000).toISOString().slice(0, 10);
  try {
    // 한 사람당 하루 1행 구조다(upsert 키 = broadcaster_unique_id + snapshot_date).
    // 7일이면 실측 13,190행이라 상한을 넉넉히 잡는다 — 모자라면 최근 하루만 보게 되고
    // 그러면 "2일 이상" 조건을 아무도 못 채워 이 자격이 통째로 죽는다.
    // 정렬에 2차 키를 둔다. 날짜만으로 정렬하면 같은 날짜 안 순서가 요청마다 달라져
    // 페이지 경계에서 행이 새거나 겹친다.
    for (let offset = 0; offset < 20000; offset += 1000) {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=gte.${from}&snapshot_date=lte.${today}` +
        `&region=eq.kr&class_type=not.is.null&select=broadcaster_unique_id,snapshot_date` +
        `&order=snapshot_date.desc,broadcaster_unique_id.asc&limit=1000&offset=${offset}`,
        { headers: sbHeaders(supabaseKey) },
      );
      if (!res.ok) break;
      const rows = (await res.json()) as Array<{ broadcaster_unique_id: string; snapshot_date: string }>;
      if (!Array.isArray(rows) || !rows.length) break;
      for (const r of rows) {
        const id = String(r.broadcaster_unique_id ?? "");
        if (!id) continue;
        let d = days.get(id);
        if (!d) { d = new Set(); days.set(id, d); }
        d.add(String(r.snapshot_date));
      }
      if (rows.length < 1000) break;
    }
  } catch { /* 없으면 빈 집합 — 기존 판정 경로가 그대로 동작한다 */ }
  const out = new Set<string>();
  for (const [id, d] of days) if (d.size >= KR_STICKY_MIN_DAYS) out.add(id);
  console.log(`[cutoff-cron] 지역 확인 방송인 ${out.size}명 (관측 ${days.size}명 중 ${KR_STICKY_MIN_DAYS}일 이상)`);
  if (out.size) krStickyCache = { at: Date.now(), ids: out };
  return out;
}

async function fetchLeagueKrMembers(
  supabaseUrl: string, supabaseKey: string, classType: number,
): Promise<Set<string>> {
  const out = new Set<string>();
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${today}&region=eq.kr` +
      `&class_type=eq.${classType}&select=broadcaster_unique_id&limit=1000`,
      { headers: sbHeaders(supabaseKey) },
    );
    if (!res.ok) return out;
    const rows = (await res.json()) as Array<{ broadcaster_unique_id: string }>;
    for (const r of rows) if (r.broadcaster_unique_id) out.add(String(r.broadcaster_unique_id));
  } catch { /* 조회 실패 시 비교 없이 진행 */ }
  return out;
}

async function fetchKrAnchors(supabaseUrl: string, supabaseKey: string, env?: Env): Promise<Set<string>> {
  return cachedIdSet(env, "kr:anchors", () => fetchKrAnchorsUncached(supabaseUrl, supabaseKey));
}

async function fetchKrAnchorsUncached(supabaseUrl: string, supabaseKey: string): Promise<Set<string>> {
  const out = new Set<string>();
  // 당일만 본다. 과거 날짜까지 넓히면 그 시절 오염 행이 신뢰 집합에 섞여 게이트가 무력화된다 —
  // 실제로 2일 조회일 때 어제의 해외 앵커가 kr로 잡혀 A1·A3가 다시 해외로 뒤집혔다.
  // 날짜가 바뀌어 당일 kr이 비면 신뢰는 KR_BOOTSTRAP_HOSTS에서 다시 시작한다.
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    for (let offset = 0; offset < 20000; offset += 1000) {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${today}&region=eq.kr&select=broadcaster_unique_id&limit=1000&offset=${offset}`,
        { headers: sbHeaders(supabaseKey) },
      );
      if (!res.ok) break;
      const rows = (await res.json()) as Array<{ broadcaster_unique_id: string }>;
      if (!Array.isArray(rows) || !rows.length) break;
      for (const r of rows) if (r.broadcaster_unique_id) out.add(String(r.broadcaster_unique_id));
      if (rows.length < 1000) break;
    }
  } catch (e) {
    console.error("[cutoff-cron] 한국 앵커 집합 조회 실패:", String(e).slice(0, 120));
  }
  return out;
}

function md5Hex(text: string): string {
  return createHash("md5").update(text).digest("hex");
}

async function fetchRankList(
  sessionId: string,
  roomId: string,
  anchorId: string,
  gapInterval = -1,
): Promise<RankEntry[]> {
  const body = new URLSearchParams({
    room_id: roomId,
    rank_type: "8", // TypeDailyRank
    anchor_id: anchorId,
    gap_interval: String(gapInterval), // -1 = 전일 최종 데이터
  }).toString();

  const ssStub = md5Hex(body);
  const khronos = Math.floor(Date.now() / 1000).toString();

  const urlParams = new URLSearchParams({
    aid: "8311",
    app_name: "tiktok_live_studio",
    device_id: STUDIO_DEVICE_ID,
    install_id: STUDIO_INSTALL_ID,
    channel: "studio",
    version_code: "1.27.0",
    device_platform: "windows",
    timezone_name: "Asia/Seoul",
    language: "ko-KR",
    app_language: "ko-KR",
    webcast_language: "ko-KR",
    priority_region: "kr",
    webcast_sdk_version: "1270",
    live_mode: "6",
  }).toString();

  const url = `https://webcast22-normal-c-alisg.tiktokv.com/webcast/ranklist/list/v2/?${urlParams}`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json, text/plain, */*",
      Cookie: `sessionid=${sessionId}; sessionid_ss=${sessionId}; sid_tt=${sessionId}; store-idc=alisg; store-country-code=kr; tt-target-idc=alisg`,
      "x-ss-stub": ssStub,
      "x-khronos": khronos,
      "x-tt-store-region": "kr",
      "Sec-Fetch-Site": "cross-site",
    },
    body,
  });

  if (!res.ok) {
    console.error(`[rank-cron] ranklist API ${res.status}`);
    return [];
  }

  const json = (await res.json()) as Record<string, unknown>;
  const data = json?.data as Record<string, unknown>;
  const rankView = data?.rank_view as Record<string, unknown> | undefined;
  if (!rankView) {
    console.error("[rank-cron] rank_view missing", JSON.stringify(json).slice(0, 200));
    return [];
  }

  const today = new Date().toISOString().slice(0, 10);
  const periodEnd = (rankView.next_period_time_stamp as number) ?? 0;
  const ranks = (rankView.ranks as Record<string, unknown>[]) ?? [];
  const ownerRank = rankView.owner_rank as Record<string, unknown> | undefined;

  const entries: RankEntry[] = [];

  // 전체 랭킹 목록
  for (const r of ranks) {
    const u = r.user as Record<string, unknown> | undefined;
    if (!u?.id_str) continue;
    entries.push({
      broadcaster_unique_id: String(u.id_str),
      display_id: String(u.display_id ?? ""),
      nickname: String(u.nickname ?? ""),
      rank: Number(r.rank ?? 0),
      score: Number(r.score ?? 0),
      snapshot_date: today,
      period_end: periodEnd,
    });
  }

  // owner_rank (기준 방송의 앵커 — 랭킹 밖이어도 포함)
  if (ownerRank) {
    const u = ownerRank.user as Record<string, unknown> | undefined;
    const uid = String(u?.id_str ?? "");
    if (uid && !entries.find((e) => e.broadcaster_unique_id === uid)) {
      entries.push({
        broadcaster_unique_id: uid,
        display_id: String(u?.display_id ?? ""),
        nickname: String(u?.nickname ?? ""),
        rank: Number(ownerRank.rank ?? 0),
        score: Number(ownerRank.score ?? 0),
        snapshot_date: today,
        period_end: periodEnd,
      });
    }
  }

  return entries;
}

// 리그 순위표 저장 — 컷오프 수집이 이미 받아온 응답에서 뽑으므로 TikTok 추가 호출이 없다.
// 이 목록이 있으면 컷오프를 "안내 문구 역산"이 아니라 백분위 위치의 점수로 직접 구할 수 있다.
async function saveLeagueRanks(
  rankView: Record<string, unknown>,
  classType: number,
  supabaseUrl: string,
  supabaseKey: string,
): Promise<number> {
  const ranks = (rankView?.ranks as Record<string, unknown>[]) ?? [];
  if (!Array.isArray(ranks) || !ranks.length) return 0;
  const snapshotDate = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const periodEnd = Number(rankView?.next_period_time_stamp ?? 0) || 0;
  const entries: RankEntry[] = [];
  for (const r of ranks) {
    const u = r?.user as Record<string, unknown> | undefined;
    const id = String(u?.id_str ?? "");
    const rank = Number(r?.rank ?? 0);
    const score = Number(r?.score ?? 0);
    if (!id || rank <= 0) continue; // rank=0/빈 유저 행은 순위표가 아니다
    entries.push({
      broadcaster_unique_id: id,
      display_id: String(u?.display_id ?? ""),
      nickname: String(u?.nickname ?? ""),
      rank, score,
      snapshot_date: snapshotDate,
      period_end: periodEnd,
      class_type: classType,
      updated_at: new Date().toISOString(),
      room_id: String(r?.room_id_str ?? r?.room_id ?? ""),
      // 신뢰된 한국 앵커의 응답에서만 저장하므로(호출부에서 게이트) 목록 전원이 한국 리그다
      region: "kr",
    });
  }
  // 찌른 앵커 본인(owner_rank)도 저장한다. 예전엔 버렸다.
  //
  // ranks 는 **항상 상위 1~99위**다(실측: 명단 99위 앵커를 찔러도 1~99 가 왔고 owner_rank 는 100).
  // 즉 한 번의 조회에서 99위 아래 정보는 owner_rank 한 줄뿐이고, 그걸 버리면 명단이
  // 영원히 99위에서 멈춘다. 유지컷은 60~80% 지점(A3 243위·C4 1,048위)이라 겨냥할 후보가
  // 생기지 않았다 — 2026-08-09 자정 A3 유지컷 -35% 의 직접 원인이다.
  // 교차 조회로 아무나 찌를 수 있으므로, 이 한 줄씩 쌓으면 명단이 아래로 자란다.
  const owner = rankView?.owner_rank as Record<string, unknown> | undefined;
  if (owner) {
    const ou = owner.user as Record<string, unknown> | undefined;
    const oid = String(ou?.id_str ?? "");
    const orank = Number(owner.rank ?? 0);
    const oscore = Number(owner.score ?? 0);
    // **판 밖일 때만** 저장한다. TikTok 은 순위표 밖 사람의 owner_rank.rank 를 99(=마지막 표시 순위)로
    // 뭉개서 준다. 그대로 저장했더니 99위 자리에 점수 2·12·31 짜리가 수십 개 쌓여
    // 순위-점수 단조성이 깨졌고, 서빙의 "목록 밖 상한" 가드가 최하위를 2로 읽어
    // 정상 유지컷을 폐기했다(B5 70%·C4 80%·D2·D3·D5 20% 빈칸, 2026-08-10 실측).
    // ranks 길이보다 깊은 순위만 진짜 새 정보다(실측 100·111·181위는 정상 저장됨).
    const beyondBoard = orank > ranks.length;
    if (oid && orank > 0 && beyondBoard && !entries.some((e) => e.broadcaster_unique_id === oid)) {
      entries.push({
        broadcaster_unique_id: oid,
        display_id: String(ou?.display_id ?? ""),
        nickname: String(ou?.nickname ?? ""),
        rank: orank, score: oscore,
        snapshot_date: snapshotDate,
        period_end: periodEnd,
        class_type: classType,
        updated_at: new Date().toISOString(),
        room_id: "",
        region: "kr",
      });
    }
  }
  if (!entries.length) return 0;
  await upsertToSupabase(entries, supabaseUrl, supabaseKey);
  return entries.length;
}

async function upsertToSupabase(
  entries: RankEntry[],
  supabaseUrl: string,
  supabaseKey: string,
): Promise<void> {
  const BATCH = 500;
  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = entries.slice(i, i + BATCH);
    const res = await fetch(`${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?on_conflict=broadcaster_unique_id,snapshot_date`, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify(batch),
    });
    if (!res.ok) {
      const text = await res.text();
      console.error(`[rank-cron] upsert batch ${i} failed ${res.status}: ${text.slice(0, 200)}`);
    } else {
      console.log(`[rank-cron] upserted batch ${i}~${i + batch.length - 1}`);
    }
  }
}

export async function updateActiveRoom(env: Env, roomId: string, anchorId: string): Promise<void> {
  await env.TIKKE_SETTINGS.put("rank:active_room", JSON.stringify({ roomId, anchorId }));
}

// rank_type=16(ClassRank) 원본 JSON 반환 (export — 테스트 엔드포인트용)
//
// 한 번의 호출은 **항상 99명**이다. count/page_size/limit 을 얹어 봤지만 전부 무시됐다
// (2026-08-04 실측: wide ranks=99 로 변화 없음). 목록을 늘리는 길은 여러 앵커의 관측을
// 하루 단위로 합치는 것뿐이고, 그건 이미 하고 있다(리그당 139~309행 누적).
// 조회 시작 시각을 응답에 새겨 둔다(__requested_at). 컷의 league_date 를 이 시각으로 찍기 위해서다.
// 파싱 시각으로 찍으면 23:59:5x 에 시작한 조회의 응답이 자정을 넘겨 도착했을 때 새 날짜로 들어가
// 어제 최종에서 빠진다. 측정 대상은 조회를 건 순간의 판이므로 시작 시각이 옳다.
export async function fetchClassRankRaw(sessionId: string, roomId: string, anchorId: string): Promise<Record<string, unknown> | null> {
  const requestedAt = Date.now();
  const body = new URLSearchParams({
    room_id: roomId,
    rank_type: "16",
    anchor_id: anchorId,
    gap_interval: "0",
  }).toString();

  const ssStub = md5Hex(body);
  const khronos = Math.floor(Date.now() / 1000).toString();

  const urlParams = new URLSearchParams({
    aid: "8311", app_name: "tiktok_live_studio",
    device_id: STUDIO_DEVICE_ID, install_id: STUDIO_INSTALL_ID,
    channel: "studio", version_code: "1.27.0",
    device_platform: "windows", timezone_name: "Asia/Seoul",
    language: "ko-KR", app_language: "ko-KR", webcast_language: "ko-KR",
    priority_region: "kr", webcast_sdk_version: "1270", live_mode: "6",
  }).toString();

  const url = `https://webcast22-normal-c-alisg.tiktokv.com/webcast/ranklist/list/v2/?${urlParams}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TikTokLIVEStudio/1.27.0 Chrome/136.0.7103.59 Electron/36.4.0-alpha.17 TTElectron/36.4.0-alpha.17 Safari/537.36",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json, text/plain, */*",
      Cookie: `sessionid=${sessionId}; sessionid_ss=${sessionId}; sid_tt=${sessionId}; store-idc=alisg; store-country-code=kr; tt-target-idc=alisg`,
      "x-ss-stub": ssStub,
      "x-khronos": khronos,
      "x-tt-store-region": "kr",
    },
    body,
  });
  if (!res.ok) { console.error(`[cutoff-cron] rank_type=16 HTTP ${res.status}`); return null; }
  const json = await res.json() as Record<string, unknown>;
  const rankView = (json?.data as Record<string, unknown>)?.rank_view as Record<string, unknown> | undefined;
  if (!rankView) {
    // 세션 만료의 정체 — 서버는 rank_view 없이 status_code 20003("User doesn't login")을 준다.
    // 예전엔 그냥 "no rank_view" 로 묻혀, 세션이 죽어도 수집이 조용히 0건이 될 뿐 아무도 몰랐다.
    const code = Number((json as { status_code?: unknown })?.status_code ?? 0);
    if (code === 20003) { sessionAuthFailed = true; console.error("[cutoff-cron] 세션 만료(20003) — 갱신 필요"); }
    else console.error("[cutoff-cron] no rank_view", JSON.stringify(json).slice(0, 200));
    return null;
  }

  rankView.__requested_at = requestedAt;     // 날짜 도장용(위 주석)
  return rankView;
}

function parseCutoffFromRankView(rankView: Record<string, unknown>): {
  class_type: number; percentile: number; cutoff_score: number; league_tier_id: string;
  league_date: string; created_at: string; source: string;
  owner_score: number; gap_amount: number; gap_variant: string | null;
  anchor_rank: number | null; snapshot_at: string; round_end_at: string | null;
} | null {
  const classExtra = ((rankView?.rank_extra_info as Record<string, unknown>)?.class_extra as Record<string, unknown> | undefined);
  const classType = classExtra?.class_type as number | undefined;
  if (typeof classType !== "number") return null;

  const ownerRank = rankView?.owner_rank as Record<string, unknown> | undefined;
  const gap = ownerRank?.gap as Record<string, unknown> | undefined;
  if (!gap) { console.log(`[cutoff-cron] no gap (owner already at top?) ct=${classType}`); return null; }

  // beNumberX = "몇 위가 되려면" — 두 번째 숫자가 목표 '순위'다(항상 앵커순위-1).
  // 퍼센타일로 저장하면 상위 앵커의 자기 점수가 컷으로 둔갑한다(실측: 수집분의 89%가 이 변종).
  const variantKey = ((gap.gap_description as Record<string, unknown>)?.key as string | undefined) ?? null;
  if (variantKey && /beNumberX/i.test(variantKey)) return null;

  const pieces = ((gap.gap_description as Record<string, unknown>)?.pieces as Array<{ string_value?: string }>) ?? [];
  // TikTok 표시 숫자 — "66.2K"/"1.2M" 축약, "49,365" 콤마 모두 처리 (parseInt만 쓰면 49/66으로 오염)
  const nums = pieces.map((p) => {
    const t = String(p?.string_value ?? "").replace(/[,\s]/g, "").toUpperCase();
    const m = t.match(/^(\d+(?:\.\d+)?)([KM]?)$/);
    if (!m) return NaN;
    return Math.round(parseFloat(m[1]) * (m[2] === "M" ? 1e6 : m[2] === "K" ? 1e3 : 1));
  });
  const diamondsNeeded = nums[0];
  const targetPercentile = nums[1];
  if (!Number.isFinite(diamondsNeeded) || !Number.isFinite(targetPercentile)) return null;
  if (targetPercentile < 1 || targetPercentile > 99) return null;
  // 캐논 밖 퍼센타일은 서빙이 어차피 버린다(routes/cutoffs.ts). 그런데도 적재는 돼서
  // B3 에 p3=724303·p92~94=39975 같은 행이 쌓였다(2026-09-07 외부 대조에서 발견).
  // 저장 단계에서 막는다 — 쓰레기를 안 쌓는 게 나중에 지우는 것보다 싸다.
  if (!isStorablePct(classType, targetPercentile)) {
    console.log(`[cutoff-cron] 캐논 밖 퍼센타일 폐기 ct=${classType} p=${targetPercentile}`);
    return null;
  }

  const ownerScore = Number(ownerRank?.score ?? 0) || 0;
  const cutoffScore = ownerScore + diamondsNeeded;

  // 순위표에 없는 앵커(rank 0)의 유지컷도 **저장한다**. 예전엔 여기서 버렸는데 그건 틀렸다.
  //
  // D 리그처럼 인원이 많은 곳은 유지선(20%)이 순위 표시 범위 밖이라, 그 선을 아는 사람은
  // 순위 0 으로만 나온다(실측 2026-08-13: D2 20% 를 순위 0 앵커 3명이 153 으로 일치 보고,
  // 순위 있는 앵커는 900위대까지 전부 10% 안내만 줬다).
  // 반대로 B·C 리그에서는 순위 있는 앵커가 유지선을 알고, 그때 순위 0 값은 1/8~1/26 로 작다.
  // 그래서 판단은 서빙에서 한다 — 같은 칸에 순위 있는 값이 있으면 그걸 쓰고, 없을 때만 순위 0 값을 쓴다.


  const tierTip = ((((gap.gap_extra as Record<string, unknown>)?.class_rank_extra as Record<string, unknown>)?.class_title as Record<string, unknown>)?.class_label as Record<string, unknown>)?.tip_text as string | undefined;

  // 원본 입력 동반 기록 — 과대값(A1에서 14%가 1%보다 큰 등)의 정체를 사후 특정하기 위한 진단 필드.
  // gap_variant는 gap_description의 i18n key. 어떤 변종에서 이상값이 나오는지 식별하는 핵심 단서.
  const gapVariant = variantKey;
  const anchorRank = Number(ownerRank?.rank);

  const now = new Date().toISOString();
  // 조회를 건 시각 기준(위 fetchClassRankRaw 주석 참고). 없으면 지금 시각.
  const measuredAt = Number(rankView?.__requested_at) || Date.now();
  const leagueDate = new Date(measuredAt + 9 * 3600 * 1000).toISOString().slice(0, 10);
  return {
    class_type: classType, percentile: targetPercentile, cutoff_score: cutoffScore,
    league_tier_id: tierTip ?? "", league_date: leagueDate, created_at: now, source: "tikke",
    owner_score: ownerScore,
    gap_amount: diamondsNeeded,
    gap_variant: gapVariant,
    anchor_rank: Number.isFinite(anchorRank) ? anchorRank : null,
    snapshot_at: now,
    // 라운드 종료 시각 — 지난 회차 행을 걸러내는 기준
    round_end_at: (() => {
      const np = Number((rankView as Record<string, unknown>)?.next_period_time_stamp);
      return Number.isFinite(np) && np > 0 ? new Date(np * 1000).toISOString() : null;
    })(),
  };
}

// 수집이 실제로 살아 있는지 — 마지막 수집 경과 분 + 최근 갱신된 리그 수.
//
// 워커 자신의 upsert 성공 수(ok)로만 판단하면, 앱 하베스터가 주 수집 경로가 된 뒤로는
// 워커가 막혀 있는 게 정상 상태라 매 6시간 오탐이 뜬다(2026-09-07 TikTok 이 클라우드플레어 IP 거부).
//
// **리그 수를 같이 세는 이유**: 최신 1행만 보면, 사용자가 방송 연결만 해도 자기 리그 한 칸이
// 3분마다 갱신돼 18리그 하베스터가 통째로 죽어도 "신선함"으로 보인다. 두 경로 모두 source='user' 라
// source 로는 구분되지 않는다. 그래서 다양성(몇 개 리그가 갱신되는가)을 함께 본다.
//
// coverage.ts 의 신선도와 창(30분)은 같지만 대상은 더 좁다 — 거긴 ext(백필)까지 포함하고
// 여기는 실제 수집 경로(tikke/user)만 본다. 백필이 신선하다고 수집이 도는 건 아니기 때문이다.
async function fetchCollectionHealth(supabaseUrl: string, supabaseKey: string): Promise<{ ageMin: number; classes30: number } | null> {
  try {
    const since = new Date(Date.now() - 95 * 60000).toISOString();
    const res = await fetch(`${supabaseUrl}/rest/v1/league_cutoffs?select=class_type,created_at&source=in.(tikke,user)&created_at=gte.${since}&order=created_at.desc&limit=500`, {
      headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` },
    });
    if (!res.ok) return null;
    const rows = await res.json() as { class_type?: number; created_at?: string }[];
    if (!rows.length) return { ageMin: 9999, classes30: 0 }; // 95분 창에 한 행도 없음 = 확실한 정지
    const newest = new Date(rows[0].created_at ?? 0).getTime();
    const cut30 = Date.now() - 30 * 60000;
    const classes = new Set(rows.filter((r) => new Date(r.created_at ?? 0).getTime() >= cut30).map((r) => r.class_type));
    return { ageMin: Math.round((Date.now() - newest) / 60000), classes30: classes.size };
  } catch { return null; }
}

async function upsertCutoff(rec: ReturnType<typeof parseCutoffFromRankView>, supabaseUrl: string, supabaseKey: string): Promise<boolean> {
  if (!rec) return false;
  // on_conflict 필수 — merge-duplicates는 기본 PK(id, 대리키)만 봐서 UNIQUE 키 충돌 시 409 → 하루 첫 수집 후 갱신 전부 실패했음
  const res = await fetch(`${supabaseUrl}/rest/v1/league_cutoffs?on_conflict=class_type,percentile,league_tier_id,league_date,source`, {
    method: "POST",
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify([rec]),
  });
  if (!res.ok) console.error(`[cutoff-cron] upsert failed ${res.status}: ${(await res.text()).slice(0, 200)}`);
  else console.log(`[cutoff-cron] upserted ct=${rec.class_type} p=${rec.percentile} cut=${rec.cutoff_score} tier=${rec.league_tier_id}`);
  return res.ok;
}

// miss = 살아 있지만 쓸 수 있는 컷을 못 준 연속 횟수.
// 상위권 앵커는 "몇 위가 되려면" 안내만 받아 컷 계산에 못 쓰는데, 예전엔 살아 있기만 하면
// 풀에 영원히 남아 5분마다 계속 폴링됐다(실측: 수집 422건 중 342건이 이 쓸모없는 응답).
// user = 앱이 직접 등록한 사용자 본인 방. 이 방은 컷을 못 주더라도 절대 퇴출하지 않는다 —
// 앵커 리그 배지가 이 폴링으로 user_league_data를 갱신받기 때문에, 퇴출하면 앱을 꺼둔 사이
// 그 사람 배지가 멈춘다. 퇴출은 자동 발견된 수집용 방(auto)에만 적용한다.
type RoomEntry = { room_id: string; anchor_id: string; miss?: number; src?: "user" | "auto" };
type RoomPool = Record<string, RoomEntry[]>; // class_type → rooms

export async function registerRoom(env: Env, classType: number, roomId: string, anchorId: string): Promise<void> {
  const key = "cutoff:rooms";
  const pool = (await env.TIKKE_SETTINGS.get(key, "json") as RoomPool | null) ?? {};
  const ct = String(classType);
  const rooms = pool[ct] ?? [];
  if (!rooms.find(r => r.room_id === roomId)) {
    rooms.unshift({ room_id: roomId, anchor_id: anchorId, src: "user" });
    if (rooms.length > 8) rooms.pop();
    pool[ct] = rooms;
    await env.TIKKE_SETTINGS.put(key, JSON.stringify(pool));
  }
}

// 오늘 이미 실측된 캐논 퍼센타일 — 빈 구간만 노리기 위한 목록.
// sinceMs를 주면 "그 시각 이후에 측정된 구간"만 돌려준다.
// 컷은 하루 종일 오르므로 새벽 값은 지금 기준으로 이미 틀렸다. 그런데 예전엔 "오늘 측정됨"이면
// 무조건 커버된 것으로 보고 재관측 대상에서 빼, 낡은 값이 하루 종일 그대로 남았다
// (A2 10%가 새벽 3,313인 채 외부의 1/10로 유지됐다).
async function fetchTodayMeasured(
  supabaseUrl: string, supabaseKey: string, sinceMs?: number,
): Promise<Map<number, Set<number>>> {
  const KST = 9 * 3600 * 1000;
  const today = new Date(Date.now() + KST).toISOString().slice(0, 10);
  const out = new Map<number, Set<number>>();
  try {
    const freshFilter = sinceMs ? `&created_at=gte.${new Date(sinceMs).toISOString()}` : "";
    const res = await fetch(
      `${supabaseUrl}/rest/v1/league_cutoffs?league_date=eq.${today}&source=neq.canary${freshFilter}&select=class_type,percentile&limit=2000`,
      { headers: sbHeaders(supabaseKey) },
    );
    if (!res.ok) return out;
    for (const r of (await res.json()) as Array<{ class_type: number; percentile: number }>) {
      let s = out.get(r.class_type);
      if (!s) { s = new Set(); out.set(r.class_type, s); }
      s.add(Number(r.percentile));
    }
  } catch { /* 실패 시 전 구간 미측정으로 간주 */ }
  return out;
}

// 리그당 유지 목표 라이브 앵커 수 (다른 순위 = 다른 퍼센타일). 자체 발견/폴링 공용.
const TARGET_ANCHORS_PER_CLASS = 4;
const SEEDS_PER_CLASS = 12;          // 시드 후보(분산 샘플)
const DISCOVERY_BUDGET = 20;         // run당 resolveRoomId 호출 상한 (간격 1.3s 와 함께 하향 — IP 차단 방지)
const MAX_MISS = 3;                  // 쓸 수 있는 컷을 연속 이만큼 못 주면 풀에서 퇴출
// 18리그가 각자 낡은 구간을 갱신하려면 리그당 2회는 돌아야 한다. 방 찾기 호출이 없어져
// 그만큼 여유가 생긴 자리를 여기에 쓴다(발견 단계는 대상이 줄어 예산을 다 쓰지 않는다).
// run당 순위표 직접 관측 상한. 40 은 18리그 × 3자리 = 54 보다 작아 뒤쪽 리그가 매번 굶었다.
// 겨냥이 좋아져도 자리가 없으면 소용이 없어 상시 예산을 올린다(2026-08-09).
// 2026-08-26 상향(80→140): 저녁 신선도 창을 30분에서 10분으로 좁히면 "다시 재야 할 칸"이
// 세 배로 늘어난다. 예산을 그대로 두면 앞쪽 리그가 자리를 다 먹고 뒤쪽이 굶는다.
// 호출 간격(1.3s)은 그대로라 초당 요청수는 안 변한다 — 늘어나는 건 실행 시간뿐이고,
// 그건 아래 RUN_SOFT_LIMIT_MS 로 자른다.
const RANK_PROBE_BUDGET = 140;

// 한 실행이 이 시간을 넘기면 겨냥을 멈춘다. 5분 크론과 겹쳐 두 실행이 동시에
// 틱톡을 두드리면 차단 위험이 커진다(2026-08-04 api-live 차단 이력).
const RUN_SOFT_LIMIT_MS = 250_000;
// 23시 이후 마감 모드 예산. 18리그 × 3자리 = 54 라 40으로는 뒤쪽 리그가 굶는다.
// 하루 마지막 12회 실행(5분 cron)에만 쓰므로 총 호출량 증가는 크지 않다.
const RANK_PROBE_BUDGET_CLOSING = 120;
// 마감 모드에서 리그당 관측할 위치 수. 평소 3 이면 유지컷을 채우고 나면 남는 자리가 거의 없어
// 나머지 캐논 칸이 마지막 두 시간 동안 방치된다.
const RANK_PROBE_PER_CLASS_CLOSING = 5;
// 회차당 리그별 깊이 탐색 횟수. 명단이 유지컷 위치보다 얕을 때만 쓴다.
const DEPTH_PROBES_PER_CLASS = 4;
const RANK_PROBE_PER_CLASS = 4;      // 리그당 관측할 위치 수
// 이보다 오래된 캐논 구간은 "다시 재야 할 구간"으로 본다. 컷은 하루 내내 오르기만 해서
// 오래된 값은 낮은 쪽으로 틀린다. 3시간이면 외부 대비 ±10% 안에 들어온다(실측 기준).
const CUTOFF_STALE_MS = 3 * 3600 * 1000;

// room_id 는 선택이다. 2026-08-09 실측으로 **남의 라이브 방 ID + 임의 앵커 ID** 조합이
// 정상 응답(status 0, ranks 99, owner_rank+gap)을 주는 것을 확인했다. 리그도 교차된다
// (A1 방으로 B3·C1·D1 조회 시 응답 class_type 이 각각 1300·1000·500 로 정확히 옴).
// 따라서 목표가 방송 중이 아니어도 조회할 수 있고, 원하는 순위를 직접 겨냥할 수 있다.
interface ProbeTarget { broadcaster_unique_id: string; display_id: string; room_id?: string; rank: number; score: number }

// 깊이 탐색 후보 — 그 리그에서 최근 7일 본 적 있으나 **오늘 순위가 없는** 사람들.
//
// 왜 필요한가: 순위표 응답은 항상 상위 1~99위만 준다. 99위 아래는 찌른 사람 본인
// (owner_rank) 한 줄로만 알 수 있다. 그런데 유지컷은 60~80% 지점이라
// A3 243위·C4 1,048위다 — 그 깊이에 누가 있는지 모르면 겨냥할 수가 없다.
// 오늘 순위가 없는 사람은 대개 99위 밖에 있다. 교차 조회로 찔러 owner_rank 를 받으면
// 그 사람이 몇 위인지 알게 되고, 명단이 그 깊이까지 넓어진다.
async function fetchDepthCandidates(
  supabaseUrl: string, supabaseKey: string, classType: number, excludeIds: Set<string>,
): Promise<string[]> {
  const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const from = new Date(Date.now() + 9 * 3600 * 1000 - 6 * 86400000).toISOString().slice(0, 10);
  const out: string[] = [];
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=gte.${from}&snapshot_date=lt.${day}` +
      `&region=eq.kr&class_type=eq.${classType}&select=broadcaster_unique_id&order=rank.desc&limit=300`,
      { headers: sbHeaders(supabaseKey) },
    );
    if (res.ok) {
      for (const r of (await res.json()) as Array<{ broadcaster_unique_id: string }>) {
        const id = String(r.broadcaster_unique_id ?? "");
        if (id && !excludeIds.has(id) && !out.includes(id)) out.push(id);
      }
    }
  } catch { /* 깊이 탐색은 부가 기능 — 실패해도 본 수집은 계속 */ }
  return out;
}

// 퍼센타일별 **마지막으로 알려진 컷**. 신선도를 따지지 않는다 — 겨냥은 "선이 대충 어디인가"만
// 알면 되고, 낡은 값도 그 역할은 한다.
//
// 왜 점수로 겨냥하나(2026-08-09 실측): "상위 N% 까지 얼마 남음" 안내는 **아직 그 선에 못 미친**
// 사람에게만 온다. B2 에서 10% 컷 24,287 기준으로
//   컷의 95% 지점(23,031) → 목표 10% 안내 수신 ✓
//   컷의 85%·70%·55% 지점 → 안내 자체가 없음
// 띠가 컷 바로 아래로 좁다. 순위로 겨냥하면 이 지점을 못 맞춘다 —
// 우리가 저장한 순위와 TikTok 의 실제 순위가 어긋나는 경우가 있고(보드 25위가 응답 175위),
// 인원 역산 오차까지 겹치기 때문이다. 점수는 응답에서 온 값과 같은 축이라 어긋나지 않는다.
async function fetchCutHints(
  supabaseUrl: string, supabaseKey: string,
): Promise<Map<number, Map<number, number>>> {
  const out = new Map<number, Map<number, number>>();
  const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/league_cutoffs?league_date=eq.${day}&select=class_type,percentile,cutoff_score,owner_score,gap_amount&limit=1000`,
      { headers: sbHeaders(supabaseKey) },
    );
    if (res.ok) {
      for (const r of (await res.json()) as Array<Record<string, number>>) {
        const ct = Number(r.class_type), p = Number(r.percentile);
        const own = Number(r.owner_score), gap = Number(r.gap_amount);
        const cut = Number.isFinite(own) && Number.isFinite(gap) && own >= 0 && gap >= 0 ? own + gap : Number(r.cutoff_score);
        if (!Number.isFinite(ct) || !(p > 0) || !(cut > 0)) continue;
        // 겨냥 힌트도 캐논만 — 임의 % 힌트로 겨냥하면 엉뚱한 자리를 찌른다.
        if (!canonPctsOf(ct).includes(p)) continue;
        const m = out.get(ct) ?? new Map<number, number>();
        m.set(p, cut);
        out.set(ct, m);
      }
    }
  } catch (e) {
    console.warn("[cutoff-cron] 겨냥 힌트 조회 실패:", String(e).slice(0, 120));
  }
  return out;
}

// 퍼센타일별로 **실제로 그 값을 받아냈던 앵커 순위**. 오늘 저장된 컷에서 그대로 읽는다.
//
// 인원 역산으로 겨냥 위치를 계산하면 추정 오차가 그대로 위치 오차가 된다. 반면 이 값은
// "그 자리를 찔렀더니 그 퍼센타일이 왔다"는 관측 사실이라 추정이 필요 없다.
// 실측 매핑 예(B2): 5·10위→1%, 20위→10%, 30~60위→20%. 자리마다 주는 안내가 다르므로
// 한 번 맞은 자리를 다시 쓰는 편이 매 회차 위치를 흔드는 것보다 훨씬 잘 맞는다.
async function fetchAimRanks(
  supabaseUrl: string, supabaseKey: string,
): Promise<Map<number, Map<number, number>>> {
  const out = new Map<number, Map<number, number>>();
  const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    // **신선한 관측만** 쓴다. 낡은 자리를 계속 재사용하면 그 자리가 더 이상 그 퍼센타일을
    // 안 줄 때 영영 못 빠져나온다 — 갱신이 안 되니 저장된 자리도 안 바뀌고, 그래서 또 같은
    // 자리를 찌른다(2026-08-09 실측: D3 10% 가 앵커순위 6 에 묶여 624분 정지, 30분 초과 칸이
    // 11→18 로 늘었다). 낡은 칸은 넓은 훑기로 되돌려 스스로 자리를 다시 찾게 한다.
    const since = new Date(Date.now() - AIM_RANK_FRESH_MS).toISOString();
    const res = await fetch(
      `${supabaseUrl}/rest/v1/league_cutoffs?league_date=eq.${day}&anchor_rank=gt.0&snapshot_at=gte.${since}&select=class_type,percentile,anchor_rank&limit=1000`,
      { headers: sbHeaders(supabaseKey) },
    );
    if (res.ok) {
      for (const r of (await res.json()) as Array<{ class_type: number; percentile: number; anchor_rank: number }>) {
        const ct = Number(r.class_type), p = Number(r.percentile), rank = Number(r.anchor_rank);
        if (!Number.isFinite(ct) || !(p > 0) || !(rank > 0)) continue;
        const m = out.get(ct) ?? new Map<number, number>();
        m.set(p, rank);
        out.set(ct, m);
      }
    }
  } catch (e) {
    console.warn("[cutoff-cron] 겨냥 순위 조회 실패:", String(e).slice(0, 120));
  }
  return out;
}

// 리그 인원 추정. 저장된 컷의 (앵커 순위, 퍼센타일)로 N ≈ rank / (p/100) 을 역산해 중앙값을 쓴다.
//
// 왜 필요한가: 겨냥은 "N × p/100" 위치를 찌르는데, 예전엔 신선한 캐논 컷이 없으면 N 을
// **순위표 크기(99)** 로 대체했다. A1 은 실제 900명대라 10% 위치가 90위인데 7위를 찔렀고,
// 그 자리는 "상위 1%까지" 안내를 주므로 10% 칸이 영영 안 채워졌다
// (2026-08-09 실측: A1·B2·C1·D3·D4·D5 의 10% 가 1~4시간씩 밀림).
// 앵커 순위는 응답에서 그대로 온 값이라 순위표 99행 밖도 담긴다 — 큰 리그에 특히 강하다.
async function fetchLeagueSizeEstimates(
  supabaseUrl: string, supabaseKey: string,
): Promise<Map<number, number>> {
  const out = new Map<number, number[]>();
  const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/league_cutoffs?league_date=eq.${day}&anchor_rank=gt.0&select=class_type,percentile,anchor_rank&limit=1000`,
      { headers: sbHeaders(supabaseKey) },
    );
    if (res.ok) {
      for (const r of (await res.json()) as Array<{ class_type: number; percentile: number; anchor_rank: number }>) {
        const p = Number(r.percentile), rank = Number(r.anchor_rank), ct = Number(r.class_type);
        if (!(p >= 10) || !(rank > 0) || !Number.isFinite(ct)) continue;  // 1% 는 위치가 1~2위라 역산이 튄다
        // **캐논 퍼센타일만** 재료로 쓴다. gap 의 목표%는 앵커마다 달라 22·67·85% 같은 행이 정상적으로
        // 쌓이는데, 그게 인원 역산에 섞이면 N 이 무너지고 겨냥 위치가 통째로 틀어진다
        // (서빙 쪽에서 같은 오염으로 A2 정상값 4개가 폐기된 사례가 있다).
        if (!canonPctsOf(ct).includes(p)) continue;
        const arr = out.get(ct) ?? [];
        arr.push(rank / (p / 100));
        out.set(ct, arr);
      }
    }
  } catch (e) {
    console.warn("[cutoff-cron] 리그 인원 추정 실패:", String(e).slice(0, 120));
  }
  const med = new Map<number, number>();
  for (const [ct, arr] of out) {
    arr.sort((a, b) => a - b);
    med.set(ct, arr[Math.floor(arr.length / 2)]);
  }
  return med;
}

// 최근 순위표에서 리그별 관측 후보를 가져온다 (방 ID 포함 = 방 찾기 불필요)
async function fetchRankProbeTargets(
  supabaseUrl: string, supabaseKey: string,
): Promise<Map<number, ProbeTarget[]>> {
  const out = new Map<number, ProbeTarget[]>();
  const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    for (let offset = 0; offset < 8000; offset += 1000) {
      const res = await fetch(
        // region=kr만 — 해외 방송인이 프로브 대상이 되면 그 지역 컷과 목록이 다시 들어와 고리가 이어진다
        // 예전엔 room_id 가 있고 30분 내 갱신된 사람(=최근 라이브)만 후보로 썼다. 그러면 겨냥하고
        // 싶은 순위에 사람이 없을 때 그 칸을 못 채웠다. 이제 순위표 전체를 후보로 두고,
        // 조회는 살아 있는 방 하나에 태워 보낸다(교차 조회).
        `${supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${day}&region=eq.kr&select=class_type,rank,score,room_id,display_id,broadcaster_unique_id&order=class_type.asc,rank.asc&limit=1000&offset=${offset}`,
        { headers: sbHeaders(supabaseKey) },
      );
      if (!res.ok) break;
      const rows = (await res.json()) as Array<ProbeTarget & { class_type: number }>;
      if (!Array.isArray(rows) || !rows.length) break;
      for (const r of rows) {
        const ct = Number(r.class_type);
        if (!Number.isFinite(ct) || !r.broadcaster_unique_id) continue;
        const arr = out.get(ct) ?? [];
        arr.push({ broadcaster_unique_id: r.broadcaster_unique_id, display_id: r.display_id, room_id: r.room_id, rank: Number(r.rank), score: Number((r as unknown as { score?: number }).score ?? 0) });
        out.set(ct, arr);
      }
      if (rows.length < 1000) break;
    }
  } catch (e) {
    console.error("[cutoff-cron] 순위표 관측 후보 조회 실패:", String(e).slice(0, 120));
  }
  for (const arr of out.values()) arr.sort((a, b) => a.rank - b.rank);
  return out;
}

// 목록 전체에 고르게 흩뿌려 n개 고른다 — 서로 다른 순위대 = 서로 다른 퍼센타일 안내
function spreadPick<T>(arr: T[], n: number): T[] {
  if (arr.length <= n) return arr;
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(arr[Math.round((i / Math.max(1, n - 1)) * (arr.length - 1))]);
  return [...new Set(out)];
}
/**
 * 빠진 퍼센타일을 **겨냥해서** 관측 대상을 고른다.
 *
 * 컷은 앵커가 받는 "다음 목표" 안내에서 나오고, 그 목표는 **앵커의 위치**로 정해진다.
 * 그래서 10% 컷을 받으려면 10% 선 **바로 아래**에 있는 사람을 찔러야 한다.
 * 예전에는 순위표에 고르게 흩뿌리기만 해서(spreadPick) 특정 칸이 몇 시간씩 안 채워졌다
 * (2026-08-06 실측: C1 10% 450분, C2 10% 391분, C3 80% 357분 방치 → 외부 대비 -25~-70%).
 *
 * 리그 인원(N)은 순위표에 안 나온다(상위 99명만 온다). 신선한 컷 하나로 역산한다 —
 * "상위 q% 컷이 C" 라면 순위표에서 C 이상인 인원이 곧 q% 위치이므로 N ≈ 위치 ÷ (q/100).
 * 역산이 안 되면 예전처럼 흩뿌린다(빈손보다 낫다).
 */
function pickForPercentiles(
  rows: ProbeTarget[], missing: number[], th: Map<number, number> | undefined, limit: number,
  sizeHint?: number,
  aimRanks?: Map<number, number>,
  cutHints?: Map<number, number>,
  maintPct?: number,          // 이 리그의 유지컷 퍼센타일(그룹 최대 %). 겨냥 방식이 다르다 — 아래 참고.
  canonPcts: number[] = [],   // 이 리그의 캐논 %. 조각컷 겨냥 하한(한 단계 쉬운 %의 컷)에 쓴다.
): ProbeTarget[] {
  if (rows.length <= limit) return rows;
  // **순위(rank)로 판단한다.** rows 는 "방 ID 가 있는 사람"만 걸러진 목록이라 배열 인덱스가
  // 곧 순위가 아니다. 인덱스로 20번째를 집으면 실제로는 40위·60위일 수 있다
  // (2026-08-06 실측: 그래서 C1 10% 가 계속 안 찍히고 20%·80% 만 반복 수집됐다).
  const sorted = [...rows].filter((r) => r.rank > 0).sort((a, b) => a.rank - b.rank);
  if (sorted.length <= 1) return spreadPick(rows, limit);

  // 컷 C 가 "상위 q%" 라면 C 이상인 사람의 마지막 순위가 곧 q% 위치다 → N ≈ 그 순위 ÷ (q/100)
  // **개수로 센다.** 예전엔 순위 오름차순으로 훑다가 점수가 한 번이라도 역전되면 break 했는데,
  // 명단은 여러 시점 스냅샷이 섞여 있어 역전이 흔하다. 그래서 위치가 앞에서 잘리고 N 이 과소로 나왔다
  // (실측 2026-08-17 D5: 28 이상이 251명인데 역산 N≈530, 실제 ≈1,255 → 10% 를 126위 대신
  //  44·53위로 겨냥해 하루 종일 유지컷 안내만 받았다).
  const rankOfCut = (cut: number): number => {
    let n = 0;
    for (const r of sorted) if (r.score >= cut) n++;
    return n;
  };
  const sizes: number[] = [];
  for (const [q, c] of th ?? []) {
    if (q < 10 || !(c > 0)) continue;             // 1% 는 위치가 1~2위라 역산이 튄다
    const pos = rankOfCut(c);
    if (pos <= 0) continue;
    sizes.push(pos / (q / 100));
  }
  sizes.sort((a, b) => a - b);
  const maxRank = sorted[sorted.length - 1].rank;
  // 순위표 크기(maxRank=99)는 리그 인원이 아니다. 그걸 N 으로 쓰면 낮은 퍼센타일 겨냥이
  // 통째로 위로 쏠려 그 칸을 영영 못 채운다. 앵커 순위 역산값을 우선한다.
  const total = sizes.length ? sizes[Math.floor(sizes.length / 2)] : (sizeHint && sizeHint > 0 ? sizeHint : maxRank);

  /** 목표 순위 바로 아래(같거나 큰 순위) 중 가장 가까운 사람 */
  const nearestBelow = (targetRank: number, used: Set<string>): ProbeTarget | null => {
    let best: ProbeTarget | null = null;
    for (const r of sorted) {
      // room_id 를 요구하지 않는다. 교차 조회로 목표가 방송 중이 아니어도 찌를 수 있는데,
      // 여기서 거르면 겨냥 위치에 마침 라이브인 사람이 없을 때 그 칸이 영영 안 채워진다
      // (2026-08-09 실측: 10% 칸만 D3 254분·D4 177분·B2 98분 등으로 계속 밀렸다).
      if (r.rank < targetRank || used.has(r.broadcaster_unique_id)) continue;
      if (!best || r.rank < best.rank) best = r;
    }
    return best;
  };

  // 실행마다 겨냥 지점을 조금씩 옮긴다.
  //
  // 인원 역산(total)은 정확하지 않다. 그래서 계산한 자리를 찍어도 TikTok 이 다른 구간을
  // 안내하는 일이 생긴다. 문제는 **매번 같은 자리를 찍으면 영영 같은 답만 온다**는 것이다
  // (2026-08-06 로그 실측: C2 10% 를 노려 25·26위를 계속 찍었는데 돌아온 건 20%·80% 뿐,
  //  폐기는 0건이었다 — 값이 막힌 게 아니라 안내 자체가 안 온 것).
  // 회차마다 선 주변을 훑으면 몇 바퀴 안에 맞는 자리를 지나간다.
  const spin = Math.floor(Date.now() / (5 * 60 * 1000)) % 6;
  const used = new Set<string>();
  const picked: ProbeTarget[] = [];
  // 점수로 고르는 경로 — 컷 바로 아래 두 명. 순위 겨냥보다 훨씬 정확하다(위 주석 근거).
  const byScoreDesc = [...rows].filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
  // needRanked: 순위표 안(rank>0) 앵커만 고른다. 유지컷 겨냥에 쓴다.
  // 순위 없는 앵커는 유지선이 아니라 자기 기준의 다른 문턱을 안내받아 값이 1/8~1/26 로 나온다.
  // 저장 단계에서 버리긴 하지만, 애초에 그런 사람을 찌르면 그 회차 예산만 날리고 칸은 계속 빈다
  // (실측 2026-08-13 아침: 유지컷 값이 전부 순위 없는 앵커에서 와 가드 적용 후 7칸이 빈칸이 됐다).
  // floor: 이 점수 **이하**인 사람은 고르지 않는다. TikTok 은 앵커에게 "다음으로 가까운 목표" 하나만
  // 안내하므로, 10% 를 겨냥하면서 20% 선조차 못 넘은 사람을 찌르면 20% 안내만 돌아온다
  // (실측 2026-08-17 D5: 순위 44·45 를 매 회차 찔러 p=20 만 반복 upsert, 10% 는 하루 종일 0건).
  // 그래서 조각컷 겨냥에는 "한 단계 쉬운 %의 컷"을 하한으로 준다.
  const pickJustBelow = (cut: number, used: Set<string>, needRanked = false, floor = 0): ProbeTarget[] => {
    const pick = (lo: number): ProbeTarget[] => {
      const out: ProbeTarget[] = [];
      for (const r of byScoreDesc) {
        if (r.score > cut || r.score <= lo || used.has(r.broadcaster_unique_id)) continue;
        if (needRanked && !(r.rank > 0)) continue;
        out.push(r);
        if (out.length >= 2) break;
      }
      return out;
    };
    const got = pick(floor);
    return got.length ? got : (floor > 0 ? pick(0) : got);   // 밴드가 비면 하한 없이 다시 — 빈손보다 낫다
  };

  for (const p of missing) {
    // 힌트 우선순위: **순위표에서 지금 계산한 선** > 저장된 컷.
    //
    // 저장된 컷은 그 칸이 낡았을수록 낡은 값이라, 컷이 오른 만큼 겨냥이 아래로 처진다
    // (실측 2026-08-09: 5시간 전 10% 를 주던 점수 23,031 이 지금은 아무 안내도 안 준다).
    // 순위표는 5분마다 갱신되므로 선의 현재 위치를 훨씬 잘 반영한다.
    // N×p/100 위치의 점수가 곧 그 퍼센타일의 컷이다.
    const posForP = total > 0 ? Math.ceil((total * p) / 100) : 0;
    const boardCut = posForP > 0
      ? sorted.find((r) => r.rank >= posForP)?.score ?? 0
      : 0;
    // 유지컷(각 그룹 최대 %)은 **직전 컷값을 먼저 쓴다**.
    // boardCut 은 "리그 인원 × p%" 위치의 점수인데, 유지컷 위치는 60~80% 지점이라
    // (A3 243위·C4 1,048위) 우리 명단 밖인 경우가 많고 그러면 명단 맨 끝 점수가 잡혀
    // 엉뚱하게 얕은 사람을 겨냥한다. 직전 컷 바로 아래를 노리면 유지선 아래 사람이 잡히고,
    // 그 사람에게는 TikTok 이 avoidLosingFragments("조각을 잃지 않으려면 X") 안내를 준다
    // — 유지컷은 이 문구로만 나온다(2026-08-10 실측: B5 70%=1,396 을 5명이 동일 확인).
    const hint = p === maintPct
      ? (cutHints?.get(p) ?? (boardCut > 0 ? boardCut : undefined))
      : (boardCut > 0 ? boardCut : cutHints?.get(p));
    if (hint && hint > 0) {
      // 한 단계 쉬운 캐논 %(=더 큰 %)의 컷이 겨냥 하한이다. 그 선도 못 넘은 사람은 그쪽 안내를 받는다.
      const easier = canonPcts.filter((q) => q > p).sort((a, b) => a - b)[0];
      const floor = easier
        ? (() => {
            const posE = total > 0 ? Math.ceil((total * easier) / 100) : 0;
            const boardE = posE > 0 ? sorted.find((r) => r.rank >= posE)?.score ?? 0 : 0;
            return Math.max(boardE, cutHints?.get(easier) ?? 0);
          })()
        : 0;
      const got = pickJustBelow(hint, used, p === maintPct, p === maintPct ? 0 : floor);
      // 유지컷은 **더 아래로도 함께 찌른다**. 힌트(직전 컷)가 실제 유지선보다 높으면
      // 바로 아래 사람이 아직 선 위라 20% 안내가 오고 유지컷은 계속 빈다
      // (실측 2026-08-10 23:59: B1 anchor_rank 179 → p=20, B3 147 → p=20. 둘 다 유지컷 못 채움).
      // 컷의 절반·1/4 지점도 후보로 넣어 그중 하나가 선 아래에 떨어지게 한다.
      // 선 아래 사람에게만 avoidLosingFragments("조각을 잃지 않으려면 X")가 온다.
      // 유지컷 보조 후보(0.5·0.25배)는 예산을 3배로 먹는다. 빠진 칸이 유지컷뿐일 때만 쓴다.
      // 안 그러면 마감 시간에 유지컷이 예산을 독점해 1% 가 밀린다
      // (실측 2026-08-14 A1: 10·20·60% 는 23:57~23:58 에 잡혔는데 1% 만 23:10 에 멈춰
      //  어제 최종이 외부 대비 -17% 였다. B3 1% 도 같은 이유로 22:24).
      if (p === maintPct && missing.length === 1) {
        for (const frac of [0.5, 0.25]) {
          const deeper = pickJustBelow(Math.round(hint * frac), used, true);
          if (deeper.length) { const g = deeper[0]; used.add(g.broadcaster_unique_id); got.push(g); }
        }
      }
      // 조각컷은 점수 픽 **한 명만** 쓰고 나머지 한 자리는 순위 겨냥에 넘긴다.
      // 점수 힌트는 어제 최종값일 때가 많아 오늘 선과 어긋나고, 그러면 같은 사람을 매 회차
      // 다시 찔러 같은 답만 받는다(실측 2026-08-17 D5 10%: 44·45위를 종일 찔러 p=20 만 반복,
      // 10% 는 0건. 08-15·08-16 도 23:59 에야 첫 측정). 두 방식을 한 회차에 같이 던지면
      // 둘 중 하나가 선 아래에 떨어진다 — 예산은 그대로다.
      const scorePicks = p === maintPct ? got : got.slice(0, 1);
      if (scorePicks.length) {
        for (const g of scorePicks) { used.add(g.broadcaster_unique_id); picked.push(g); }
        if (picked.length >= limit) break;
        if (p === maintPct) continue;             // 유지컷은 점수 겨냥이 정답이라 그대로 둔다
      }
    }
    // 그 퍼센타일을 실제로 받아냈던 자리가 있으면 **그 자리를 다시 쓴다**.
    // 추정 대신 관측이라 훨씬 잘 맞는다. 다만 점수가 오르면 자리도 조금씩 밀리므로
    // 회차마다 ±10% 안에서만 흔든다(고정하면 그 자리가 밀렸을 때 영영 못 따라간다).
    const known = aimRanks?.get(p);
    const base = known && known > 0
      ? Math.max(1, Math.round(known * (0.9 + spin * 0.04)))
      : Math.max(1, Math.ceil((total * p) / 100));
    // 관측 자리가 없을 때만 넓게 훑는다 — 선의 -40% ~ +60% 를 6단계로.
    const at = known && known > 0
      ? base
      : Math.max(1, Math.round(base * (0.6 + spin * 0.2)));
    // 겨냥 위치가 명단 밖이면 **가장 깊은 사람을 찌른다**. 그 사람 주변 99명이 딸려 오므로
    // 명단이 그만큼 아래로 늘고, 다음 회차엔 진짜 목표 자리를 겨냥할 수 있다.
    // 예전엔 여기서 그냥 포기해서 유지컷 자리에 후보가 영영 안 생겼다
    // (실측: C4 80% 위치 1,048위 vs 명단 최대 ~200위 → 매 회차 건너뜀).
    if (at > maxRank) {
      const deepest = sorted[sorted.length - 1];
      if (deepest && !used.has(deepest.broadcaster_unique_id)) {
        used.add(deepest.broadcaster_unique_id);
        picked.push(deepest);
        if (picked.length >= limit) break;
      }
      continue;
    }
    // 선 **바로 아래** 두 명 — 선 위 사람은 이미 그 구간을 넘겨 더 높은 목표를 안내받는다
    for (let k = 0; k < 2; k++) {
      const t = nearestBelow(at + k, used);
      if (!t) break;
      used.add(t.broadcaster_unique_id);
      picked.push(t);
      if (picked.length >= limit) break;
    }
    if (picked.length >= limit) break;
  }
  if (!picked.length) return spreadPick(rows, limit);   // 하나도 못 겨냥했으면 예전 방식
  return picked;
}

// api-live 호출 간격. 350ms 로 5분마다 200회씩 연사했더니 TikTok 이 워커 IP 를 차단해
// 부트스트랩이 10/205 에서 전멸했다(2026-08-04 tail 실측: 첫 호출부터 전부 HTML 챌린지).
// 로컬 실측 통과값(2.5s)에 가깝게 늦추고, 대신 예산을 줄여 실행 시간을 지킨다.
// 발견은 원래 run 분산 설계라 느려져도 하루 단위 커버리지는 유지된다.
const CALL_SPACING_MS = 1300;
const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// 이번 실행에서 세션 만료를 만났는지. fetchClassRankRaw 가 세우고 runCutoffCron 이 처리한다.
let sessionAuthFailed = false;

// 수집용 틱톡 세션 — **KV 가 우선이고 시크릿은 폴백**이다.
// 시크릿(TIKTOK_SESSION_ID)은 정적이라 만료되면 재배포 전까지 수집이 통째로 멈춘다.
// K 의 데스크탑 앱이 살아 있는 쿠키를 /admin/rank/session 으로 올려 KV 를 갱신하므로,
// 앱을 가끔 켜기만 하면 서버 세션이 알아서 최신으로 유지된다.
export async function resolveCronSession(env: Env): Promise<string> {
  const stripBom = (s: string) => s.replace(/^﻿/, "");
  const secret = stripBom(env.TIKTOK_SESSION_ID ?? "").trim();
  try {
    const fromKv = stripBom(String((await env.TIKKE_SETTINGS.get("rank:session")) ?? "")).trim();
    if (fromKv) {
      // KV 세션이 만료로 표시돼 있으면 시크릿으로 되돌아간다.
      //
      // KV 우선만 두면 새로운 단일 급소가 생긴다 — 앱이 올린 세션이 만료됐는데 PC 가 꺼져 있으면
      // 갱신할 사람이 없어 수집이 통째로 멈춘다. 시크릿은 살아 있을 수 있으므로 그쪽으로 넘긴다.
      // (앱이 새 세션을 올리면 rank:session-bad 가 지워져 다시 KV 를 쓴다)
      const bad = await env.TIKKE_SETTINGS.get("rank:session-bad");
      if (bad && secret) { console.warn("[cutoff-cron] KV 세션 만료 표시 — 시크릿으로 대체"); return secret; }
      return fromKv;
    }
  } catch { /* KV 실패 시 시크릿으로 */ }
  return secret;
}

export async function runCutoffCron(env: Env): Promise<void> {
  // 실행 시작 시각. 겹침 방지 마감(RUN_SOFT_LIMIT_MS)의 기준이다 —
  // 겨냥 단계에서 재면 그 앞의 부트스트랩·발견·폴링에 쓴 시간이 빠져 한도가 무의미해진다.
  const runStart = Date.now();
  const stripBom = (s: string) => s.replace(/^﻿/, "");
  sessionAuthFailed = false;
  const sessionId = await resolveCronSession(env);
  const supabaseUrl = stripBom(env.SUPABASE_URL || "https://ihdubmvdpggiecnmhpsu.supabase.co");
  const supabaseKey = stripBom(env.SUPABASE_ANON_KEY ?? "");

  if (!sessionId) { console.error("[cutoff-cron] TIKTOK_SESSION_ID missing"); return; }
  if (!(await supabaseHealthy(supabaseUrl, supabaseKey, "cutoff-cron"))) return;

  // room pool + active room 합산
  const pool = (await env.TIKKE_SETTINGS.get("cutoff:rooms", "json") as RoomPool | null) ?? {};
  const stored = await env.TIKKE_SETTINGS.get("rank:active_room");
  let activeRoom: { roomId?: string; anchorId?: string } | null = null;
  try { if (stored) activeRoom = JSON.parse(stored); } catch { activeRoom = null; }
  const activeRoomId = activeRoom?.roomId || env.TIKTOK_ROOM_ID;
  const activeAnchorId = activeRoom?.anchorId || env.TIKTOK_ANCHOR_ID;

  // ── 1) 기존 풀 폴링 + 죽은 방 퇴출 ──────────────────────────
  // class별 살아있는 방 수를 세어 자체 발견 필요 여부 판단. fetchClassRankRaw==null = 방 사망 → 풀에서 제거.
  const liveByClass = new Map<number, number>();
  let ok = 0, polled = 0;
  // 리그당 한 실행에 한 번만 순위표를 저장한다 — 같은 리그의 방을 여러 개 폴링해도 내용이 같다
  const ranksSaved = new Set<number>();
  let rankRows = 0;
  // 한국 앵커 집합 — 이 집합 밖의 앵커에서 온 컷·순위표는 다른 지역 것이라 버린다
  const krAnchors = await fetchKrAnchors(supabaseUrl, supabaseKey, env);
  // src='user'(사용자 등록 방)와 activeRoom을 무조건 신뢰하던 것을 없앴다.
  // 검증 없이 통과하는 경로가 하나라도 있으면 그리로 해외 순위표가 들어오고, 그게 region='kr'로
  // 저장되는 순간 신뢰 집합에 편입돼 고리가 다시 이어진다(실측: 정리 12분 만에 A1·A3 재오염).
  // 신뢰 근거는 두 가지뿐 — 이미 kr로 확인된 앵커, 그리고 K가 확인해 준 부트스트랩 계정.
  const isKr = (anchorId: string): boolean => krAnchors.has(String(anchorId));
  // 수립(기준선 생성) 자격은 별도 인증 집합에서만 나온다. krAnchors는 우리가 찍은
  // region='kr' 도장을 되읽은 값이라 순환이고, 그 순환으로 A1이 해외 보드에 넘어갔다.
  // 갱신 판정에는 계속 krAnchors를 쓴다 — 여기까지 인증으로 조이면 인증이 쌓이기 전에
  // 잘 도는 리그가 통째로 멈춘다.
  const verified = await loadVerifiedAnchors(env);
  // 지역 확인 집합 — 리그가 갈려도 유지되는 자격. 자세한 근거는 fetchKrStickyBroadcasters 주석.
  const krSticky = await fetchKrStickyBroadcasters(supabaseUrl, supabaseKey, env);
  const isVerifiedKr = (anchorId: string): boolean =>
    Object.prototype.hasOwnProperty.call(verified.ids, String(anchorId)) || krSticky.has(String(anchorId));
  let skippedForeign = 0;
  // 리그별 마지막 판정 사유 — 워커 로그를 볼 수단이 없어(wrangler tail 이 3회 연속 빈 응답)
  // 결과를 KV 에 남겨 /league/_rank-state 로 읽는다. 비밀값 없음(리그·사유·수치뿐).
  // 2026-08-07: D3·D1 408분, D2 358분 정지인데 컷은 1~4분마다 정상 수집돼
  // "앵커는 살아 있는데 순위표만 버려진다"까지는 확인했으나 어느 가드인지 특정 못 함.
  const skipLog = new Map<number, string>();
  // 교차 조회용 살아 있는 방. 리그와 무관하게 어느 방이든 운반책이 된다(실측 확인).
  const vehicleRooms: Array<{ roomId: string; anchorId: string }> = [];
  const aimLog = new Map<number, string>();

  // canEstablish = 그 리그에 아직 한국 기준선이 없을 때 최초 목록을 세울 자격.
  // 기준선이 없으면 명단·점수 가드가 비교할 대상이 없어 먼저 도착한 목록이 그대로 진실이 된다.
  //
  // 처음엔 사용자 등록 방(src='user')과 데스크탑 연결 방에도 수립 자격을 줬는데, A3가 세 번 연속
  // 서로 다른 해외 목록에 선점당했다(Zainab 계열 → Jin Gates 계열 → Maria 계열).
  // 그 경로들은 매 크론마다 폴링되는 반면 부트스트랩 계정은 방송을 쉬는 때가 많아 경주에서 진다.
  // 그래서 최초 수립은 **K가 확인해 준 부트스트랩 계정만** 할 수 있다.
  // 나머지 경로는 이미 있는 기준선을 명단·점수 대조로 통과할 때만 갱신한다.
  // 대가: 부트스트랩 계정이 없는 리그는 계정이 확보될 때까지 빈칸으로 남는다. 틀린 값보다 낫다.
  // establish 등급:
  //  - "trusted": 부트스트랩 계정·오늘 kr로 확인된 앵커. 어제 명단이 없어도(진짜 첫 수립) 점수 가드만으로 수립 가능.
  //  - "roster": src='user'(사용자 등록·데스크탑 harvester가 등록한 방). **어제 명단 대조를 통과할 때만** 수립.
  //    과거 A3 3회 선점 오염이 이 경로였으므로 무조건 수립은 절대 금지 — 대조 가능할 때만 연다.
  //  - false: 수립 불가.
  const saveRanksOnce = async (rv: Record<string, unknown>, fallbackCt: number, canEstablish: false | "trusted" | "roster" = false): Promise<void> => {
    // 리그는 반드시 응답에서 읽는다. 풀의 키를 쓰면 방송인이 승급·강등했을 때 옛 리그로 저장돼
    // 서로 다른 리그 점수가 한 리그에 섞인다(실측: B3에 1.34M이 들어와 B2의 18배가 됐다).
    const fromView = ((rv?.rank_extra_info as Record<string, unknown>)?.class_extra as { class_type?: number } | undefined)?.class_type;
    const ct = Number.isFinite(fromView) ? Number(fromView) : fallbackCt;
    if (!Number.isFinite(ct) || ranksSaved.has(ct)) return;
    // 기존 한국 명단과 겹치는지 확인 — 겹치지 않으면 다른 지역 목록이다
    const incoming = ((rv?.ranks as Array<Record<string, unknown>>) ?? [])
      .map((r) => String(((r?.user as Record<string, unknown>)?.id_str) ?? ""))
      .filter(Boolean);
    // 순위표가 비어 있으면 판정할 것도 저장할 것도 없다. 여기서 끊어야 뒤의 조회들을 헛돌리지 않는다.
    if (!incoming.length) { skipLog.set(ct, "빈 순위표(ranks 0행)"); return; }
    // 외부 확정 명단(KR_LEAGUE_SEEDS)과의 겹침 — 우리 DB와 독립인 "바깥 근거"다.
    // 이게 필요한 이유(2026-08-04 로그 실측 둘 다):
    //  (a) 점수 규모 가드의 기준값이 자정 관측(점수 수백)이라 낮의 진짜 보드(10만대)를
    //      "규모가 다르니 해외"로 폐기했다 — ct=900 최고 102,204 vs 기준 3.
    //  (b) C4 는 기존 명단 자체가 오염돼 진짜 한국 보드가 겹침 12/99 로 3명 차이 탈락.
    // 시드 목록과 15명(또는 유입의 60%) 이상 겹치면 한국 보드가 확실하므로
    // 내부 명단·점수 가드를 우회한다. 해외 보드는 이 목록과 겹침이 0이라 못 탄다.
    const incomingDisplays = ((rv?.ranks as Array<Record<string, unknown>>) ?? [])
      .map((r) => String(((r?.user as Record<string, unknown>)?.display_id) ?? ""))
      .filter(Boolean);
    const seedPool = new Set(KR_LEAGUE_SEEDS[ct] ?? []);
    const seedOverlap = incomingDisplays.filter((d) => seedPool.has(d)).length;
    const seedNeed = Math.min(MIN_LEADERBOARD_OVERLAP, Math.ceil(incomingDisplays.length * 0.6));
    const seedVerifiedKr = seedPool.size > 0 && incomingDisplays.length > 0 && seedOverlap >= seedNeed;
    if (seedVerifiedKr) console.log(`[cutoff-cron] 외부 명단 일치 ct=${ct} 겹침=${seedOverlap}/${incomingDisplays.length} — 내부 가드 우회`);

    // 리그 무관 한국 명단과의 겹침 — 이 리그에 오늘 데이터가 없어도 "한국 보드"임은 증명된다.
    // 이게 없으면 아래 가드가 교착에 빠진다: 오늘 데이터가 없어서 기준선을 못 세우고,
    // 기준선을 못 세워서 오늘 데이터가 안 쌓인다.
    // 실측 2026-08-05: 자정 승급으로 D2·D4·D5 의 어제 명단이 통째로 D1 등으로 올라가자
    // 세 리그가 20시간 동안 한 건도 저장되지 않았다(서빙은 어제 값으로 메워져 안 보였다).
    const krAnyEarly = await fetchKrMembersAnyLeague(supabaseUrl, supabaseKey, env);
    const anyOverlap = incoming.filter((id) => krAnyEarly.has(id)).length;
    const anyNeed = Math.min(MIN_LEADERBOARD_OVERLAP, Math.ceil(incoming.length * 0.6));
    const anyVerifiedKr = krAnyEarly.size >= MIN_LEADERBOARD_OVERLAP && incoming.length > 0 && anyOverlap >= anyNeed;

    const knownToday = await fetchLeagueKrMembers(supabaseUrl, supabaseKey, ct);
    if (knownToday.size < MIN_LEADERBOARD_OVERLAP && !canEstablish && !seedVerifiedKr && !anyVerifiedKr) {
      skippedForeign++;
      skipLog.set(ct, `수립불가(기준선 없음) 한국명단겹침 ${anyOverlap}/${incoming.length}, 오늘명단 ${knownToday.size}`);
      console.log(`[cutoff-cron] 기준선 없는 리그는 신뢰 출처만 수립 가능 — 폐기 ct=${ct} (한국명단 겹침 ${anyOverlap}/${incoming.length})`);
      return;
    }
    if (anyVerifiedKr && knownToday.size < MIN_LEADERBOARD_OVERLAP) {
      console.log(`[cutoff-cron] 한국 명단(리그무관) 확인 ct=${ct} 겹침=${anyOverlap}/${incoming.length} — 기준선 신규 수립`);
    }
    const recentKnown = await fetchLeagueKrMembersRecent(supabaseUrl, supabaseKey, ct);
    // 겹침 대조는 **오늘 ∪ 최근 7일** 명단으로 한다. 오늘 명단만 쓰면 래칫에 잠긴다 —
    // 수집이 아침에 한 번 멈추면 명단이 새벽 방송인들로 얼어붙고, 저녁 순위표는 그날 처음
    // 올라온 딴 사람들이라 겹침 미달로 "다른 지역" 오판 → 영구 거부된다
    // (2026-08-03 실측: 04:40에 멈춘 A1이 저녁 내내 안 살아남. 하루 종일 수집이 돌던
    //  A3·B3·C1·C3만 명단이 같이 자라 통과). 과거 명단은 하루 전체 누적이라 저녁 인원도 안다.
    // 해외 목록은 어느 쪽과도 겹침이 0이라 판별력은 그대로다.
    // 리그 무관 명단을 함께 쓴다 — 자정 승급으로 리그 명단이 갈려도 지역 판별은 유지된다.
    const known = new Set([...knownToday, ...recentKnown, ...krAnyEarly]);
    if (seedVerifiedKr) {
      // 외부 명단으로 이미 한국 확정 — 내부 명단·점수 가드 건너뜀
    } else if (canEstablish === "trusted") {
      // 한국으로 인증된 앵커가 받은 순위표다. 그 사람의 리그 순위표가 곧 한국 순위표이므로
      // 명단 겹침을 따로 요구하지 않는다(점수 규모 가드는 아래에서 그대로 지난다).
      //
      // 이걸 안 풀면 하위 리그가 자정마다 죽는다. 명단 대조는 "어제 그 리그에 있던 사람"을
      // 기준으로 하는데, D리그는 승급·강등 폭이 커서 하루 만에 명단이 통째로 갈린다 —
      // 2026-08-05 실측: 오늘 D2 상위 25명 중 우리 7일 데이터에 있는 사람은 2명뿐이었고,
      // 그 결과 D2·D4·D5 가 20시간 동안 한 건도 저장되지 않았다.
      // roster 등급은 여기 해당 없다(krAnchors 는 우리가 찍은 도장을 되읽는 순환이라
      // 과거 A3 오염 경로였다). 인증 집합에서 온 trusted 만 통과시킨다.
      console.log(`[cutoff-cron] 인증 앵커 순위표 — 명단 가드 생략 ct=${ct} (겹침 ${incoming.filter((id) => known.has(id)).length}/${incoming.length})`);
    } else if (known.size >= MIN_LEADERBOARD_OVERLAP) {
      const overlap = incoming.filter((id) => known.has(id)).length;
      // 임계를 절대값 15로 두면 15명보다 작은 관측은 내용이 옳아도 절대 통과 못 한다.
      // 앵커가 주는 ranks는 자기 주변 구간이라 하위권 앵커일수록 1~5행짜리가 흔하다.
      // 작은 관측에는 "대부분이 아는 사람"을 요구한다 — 해외 목록은 겹침 0이라 그대로 걸린다.
      const need = Math.min(MIN_LEADERBOARD_OVERLAP, Math.ceil(incoming.length * 0.6));
      if (overlap < need) {
        skippedForeign++;
        skipLog.set(ct, `명단 불일치 겹침 ${overlap}/${incoming.length} (필요 ${need})`);
        console.log(`[cutoff-cron] 다른 지역 순위표(명단 불일치) 폐기 ct=${ct} 겹침=${overlap}/${incoming.length} 필요=${need}`);
        return;
      }
    } else if (canEstablish === "roster") {
      // 대조할 명단 자체가 없는 리그는 roster 등급으로는 수립 불가 — 무검증 수립이
      // 과거 A3 3회 선점 오염의 경로였다. trusted(부트스트랩·kr 확인 앵커)만 점수 가드로 진행.
      skippedForeign++;
      skipLog.set(ct, `수립거부(대조 명단 없음, roster 등급) 오늘명단 ${knownToday.size}`);
      console.log(`[cutoff-cron] 수립 거부(대조 명단 없음, roster 등급) ct=${ct}`);
      return;
    }
    // 점수 규모 비교 — 명단 검사를 통과해도 규모가 어긋나면 다른 지역이다.
    // 오늘 기준선(max)이 있으면 그 대비 3배, 없으면(establish 윈도우 = KST 새 날 시작)
    // 어제 중앙값 대비 12배를 절대 상한으로 쓴다. 이 폴백이 없으면 establish 시 knownTop 이
    // null 이라 점수 가드가 통째로 죽어, 검증 0으로 해외 보드가 그날 기준선이 된다(실측 오염 원인).
    // 점수 규모 가드는 외부 명단 확정 시 건너뛴다 — 기준값이 자정 관측이면 낮의 진짜 보드가
    // 수십 배로 보여 무조건 걸린다(점수는 하루 동안 0에서 수십만까지 자란다. 규모 비교는
    // 기준선이 신선할 때만 의미가 있다).
    if (!seedVerifiedKr) {
      let knownTop = await fetchLeagueKrTopScore(supabaseUrl, supabaseKey, ct);
      let scaleRatio = LEADERBOARD_TOP_RATIO;
      // 오늘 기준선이 만료(3시간)됐을 때의 폴백. 예전엔 "어제 중앙값 × 12" 였는데,
      // 유입 보드의 **최고점**을 어제 **중앙값**과 재는 구조라 정상 보드가 늘 걸렸다
      // (어제 D1 최고/중앙 = 48배, D3 = 503배). 그 결과 3시간 이상 멈춘 리그는
      // 모든 정상 보드가 거부되고 → 기준선이 못 살아나고 → 영구 정지하는 자물쇠가 됐다
      // (2026-08-07 실측: D1·D3 588분, D2 538분. 계측으로 사유 확인).
      // 이제 성격이 같은 값끼리 잰다 — 어제 최고점 × 3.
      let upperOnly = false;
      if (knownTop == null) {
        knownTop = await fetchLeagueKrPrevTopScore(supabaseUrl, supabaseKey, ct);
        scaleRatio = PREV_TOP_RATIO;
        // 폴백에서는 **위쪽만** 막는다. 아침 보드가 어제 종일 최고점보다 낮은 건 정상인데
        // 아래쪽까지 막으면 하루의 이른 시간대가 통째로 거부된다.
        upperOnly = true;
      }
      if (knownTop == null) {
        // 어제 기록도 없는 진짜 첫 수립 — 무검증이 되지 않게 어제 중앙값 폴백을 유지한다.
        knownTop = await fetchLeagueKrMedianScore(supabaseUrl, supabaseKey, ct);
        scaleRatio = ESTABLISH_MEDIAN_RATIO;
        upperOnly = true;
      }
      const incomingTop = Math.max(0, ...((rv?.ranks as Array<Record<string, unknown>>) ?? [])
        .map((r) => Number(r?.score ?? 0)).filter((n) => Number.isFinite(n)));
      if (knownTop && incomingTop > 0) {
        const ratio = incomingTop > knownTop ? incomingTop / knownTop
          : (upperOnly ? 0 : knownTop / incomingTop);
        if (ratio > scaleRatio) {
          // 명단 겹침을 함께 남긴다. 점수 단계에 도달했다는 건 명단 검사를 통과했다는 뜻이라
          // "해외 보드인데 명단이 뚫린 것"과 "한국 보드인데 기준값이 틀린 것"을 갈라야 한다.
          const ov = incoming.filter((id) => known.has(id)).length;
          const ovPct = incoming.length ? ov / incoming.length : 0;

          // ── 정지 탈출 ────────────────────────────────────────────────────
          // 이 가드는 기준값이 틀리면 스스로 못 빠져나온다: 버리니 오늘 데이터가 안 쌓이고,
          // 안 쌓이니 기준이 그대로라 또 버린다. 실측으로 D1·D3 588분, D2 898분이 이렇게 묶였고
          // 그때 버려진 보드는 **전부 진짜 한국 보드**였다(외부 대조: D2 255,110 = 실제 255,100).
          // 임계값을 아무리 잘 잡아도 기준값이 깨지는 날은 또 온다. 그래서 임계값이 아니라
          // **구조**로 푼다 — 같은 리그가 STALL_ESCAPE_TRIES 회 연속 이 가드에 걸리면,
          // 한국인이 실질적으로 섞여 있는 보드에 한해 한 번 통과시켜 기준을 다시 세운다.
          // 해외 보드는 우리 명단과 겹침이 0에 가까워(실측) 이 문을 못 탄다.
          const stallKey = `rank:scale-stall:${ct}`;
          const tries = (Number(await env.TIKKE_SETTINGS.get(stallKey)) || 0) + 1;
          const canEscape = tries >= STALL_ESCAPE_TRIES && ov >= STALL_ESCAPE_MIN_MEMBERS && ovPct >= STALL_ESCAPE_MIN_PCT;
          if (!canEscape) {
            skippedForeign++;
            await env.TIKKE_SETTINGS.put(stallKey, String(tries), { expirationTtl: 6 * 3600 });
            skipLog.set(ct, `점수 규모 이탈 유입최고 ${incomingTop} vs 기준 ${knownTop} (허용 ${scaleRatio}배)` +
              ` | 명단겹침 ${ov}/${incoming.length}, 연속거부 ${tries}회, 수립등급 ${canEstablish || "없음"}`);
            console.log(`[cutoff-cron] 다른 지역 순위표(점수 규모) 폐기 ct=${ct} 최고 ${incomingTop} vs 기준 ${knownTop} (배수 ${scaleRatio}, 연속 ${tries})`);
            return;
          }
          await env.TIKKE_SETTINGS.delete(stallKey);
          skipLog.set(ct, `정지 탈출 — ${tries}회 연속 거부 후 수용 (겹침 ${ov}/${incoming.length}, 유입최고 ${incomingTop} vs 기준 ${knownTop})`);
          console.log(`[cutoff-cron] 정지 탈출 ct=${ct} — ${tries}회 연속 점수 규모 거부 후 수용 (겹침 ${ov}/${incoming.length})`);
        } else {
          await env.TIKKE_SETTINGS.delete(`rank:scale-stall:${ct}`);
        }
      }
    }
    // "이 실행에서 처리 완료" 표시는 **실제로 행이 써졌을 때만** 한다.
    // 예전엔 저장 시도 직전에 무조건 표시해서, 첫 프로브가 빈 순위표를 주면(방금 방송을 시작한
    // 하위권 앵커는 ranks가 비어 있다) 0행을 쓰고도 그 리그가 처리됨으로 잠겨 같은 실행의
    // 나머지 프로브가 전부 건너뛰어졌다. 매 실행 같은 앵커가 먼저 걸리면 그 리그는 영원히
    // 순위표가 안 쌓인다(2026-08-03 A1: 부트스트랩 호스트 000819_ 점수 20이 매번 선점).
    try {
      const saved = await saveLeagueRanks(rv, ct, supabaseUrl, supabaseKey);
      rankRows += saved;
      skipLog.set(ct, saved > 0 ? `저장 ${saved}행` : `저장 0행(saveLeagueRanks 가 아무것도 안 씀, 유입 ${incoming.length}행)`);
      if (saved > 0) ranksSaved.add(ct);
    } catch (e) { console.error(`[cutoff-cron] 순위표 저장 실패 ct=${ct}:`, String(e).slice(0, 120)); }
  };
  // ── 1-a2) 한국 부트스트랩 — 신뢰 집합이 빈 리그를 되살린다.
  // 신뢰는 "이미 한국으로 확인된 앵커"에서만 번지므로, 한 리그에 한국 앵커가 하나도 없으면
  // 그 리그는 영원히 비어 있게 된다. 실제로 A리그가 그렇게 해외로 넘어갔다(B·C·D는 Tikke
  // 사용자가 있어 유지됐다). 그래서 K가 확인해 준 한국 호스트를 명시적 시작점으로 둔다.
  // 한 번이라도 이들의 순위표가 저장되면 그 목록 99명이 전부 한국 앵커가 되어 이후는 자동이다.
  // 하드코딩 목록이 먼저(가장 확실한 시작점), 그 다음 이미 kr로 확인된 앵커를 리그별로 자동 보충한다.
  // 이번 실행에서 이미 순위표를 저장한 리그는 saveRanksOnce가 걸러내므로 남는 시도는 낭비되지 않는다.
  const freshClasses = await fetchFreshRankClasses(supabaseUrl, supabaseKey);
  const staleClasses = ALL_CLASSES.filter((ct) => !freshClasses.has(ct));
  const { seeds: krSeeds, emptyToday } = await fetchKrSeedsByLeague(supabaseUrl, supabaseKey, staleClasses);
  // 시드는 리그별로 몰아서가 아니라 **라운드로빈**으로 돈다.
  // 예전엔 부트스트랩 계정 전부 → 리그1 시드 8개 → 리그2 시드 8개 … 순이라, 예산(45)이
  // 앞쪽 리그에서 동나 뒤쪽 리그는 매 실행 한 번도 시도되지 않았다. 그래서 하루 종일
  // 같은 리그만 살아 있고 나머지는 자정 이후 통째로 멈췄다
  // (2026-08-03 실측: 18리그 중 4개만 갱신, 6개는 하루 종일 0행).
  // 라운드로빈이면 모든 리그가 2회차 전에 1회씩은 시도된다.
  //
  // 오늘 한 행도 없는 리그를 앞에 세운다 — 낡은 리그는 값이라도 있지만 빈 리그는 아무것도 없다.
  const seedOrderClasses = [...staleClasses.filter((ct) => emptyToday.has(ct)),
    ...staleClasses.filter((ct) => !emptyToday.has(ct))];
  const bootstrapTargets: string[] = [];
  const seen = new Set<string>();
  // 외부 출처 시드는 인증(trusted) 대상이 아니다. 어느 아이디가 외부에서 왔는지 기억해 둔다.
  const externalSeeds = new Set<string>();
  const push = (s: string): void => { if (s && !seen.has(s)) { seen.add(s); bootstrapTargets.push(s); } };
  // 외부 부트스트랩 목록 — 우리 시드가 전부 오프라인일 때를 위한 보충.
  // 우리 스냅샷 시드는 그 리그가 한 번은 수집돼 있어야 생기고, 낡으면 후보 전원이 자고 있다.
  //
  // **뒤에 몰아 붙이면 안 된다.** 예산(120)은 우리 시드 라운드로빈(리그 18개 × 10회 = 180)에서
  // 이미 동나므로, 목록 끝에 두면 한 번도 시도되지 않는다. 같은 라운드 안에 끼워 넣는다.
  const extSlot = Math.floor(Date.now() / (5 * 60 * 1000)); // 5분 크론 슬롯 — 실행마다 다른 사람을 본다
  const extPick = (ct: number, i: number): string => {
    const pool = KR_LEAGUE_SEEDS[ct];
    if (!pool?.length) return "";
    return pool[(extSlot * KR_EXT_SEED_TRIES + i) % pool.length];
  };
  for (let i = 0; i < KR_SEED_TRIES_PER_LEAGUE; i++) {
    for (const ct of seedOrderClasses) {
      push((krSeeds.get(ct) ?? [])[i] ?? "");
      if (i >= KR_EXT_SEED_TRIES) continue;
      const id = extPick(ct, i);
      if (id && !seen.has(id)) externalSeeds.add(id);
      push(id);
    }
  }
  // 부트스트랩 계정은 맨 끝 — 수립이 일반 kr 앵커로도 가능해진 뒤(v1.8.249)로는 최후 보루다.
  // 1라운드 뒤에 넣었더니 예산 45 중 10을 매 실행 선점해 리그별 회전분이 라운드 2에서 잘렸다.
  for (const s of KR_BOOTSTRAP_HOSTS) push(s);
  if (staleClasses.length) console.log(`[cutoff-cron] 순위표 낡은 리그 ${staleClasses.join(",")}`);
  let bootstrapTried = 0;
  // api-live 는 연사하면 HTML 챌린지로 차단된다(로컬 실측: 350ms 간격에서 8번째부터 전멸).
  // 차단은 "오프라인"과 똑같이 보여서 조용히 예산만 태우고, 순번 앞쪽 리그(A2·B4)만
  // 뚫리고 하위 리그는 영영 못 닿는다 — 2026-08-04 실측과 일치. 차단이 이어지면
  // 간격을 늘리고, 그래도 이어지면 이번 실행은 접는다(다음 크론에서 새 순번으로 재시도).
  let blockedStreak = 0;
  let spacingMs = CALL_SPACING_MS;
  // 간격이 2.5s 로 늘면 예산 120은 5분을 넘겨 다음 크론과 겹친다. 시간으로도 자른다.
  const bootstrapDeadline = Date.now() + 150_000;
  for (const seed of bootstrapTargets) {
    if (bootstrapTried >= KR_BOOTSTRAP_BUDGET || Date.now() > bootstrapDeadline) break;
    // 낡았던 리그가 이번 실행에서 전부 채워졌으면 더 볼 필요가 없다
    if (staleClasses.length && staleClasses.every((ct) => ranksSaved.has(ct))) break;
    bootstrapTried++;
    try {
      const resolved = await resolveRoomId(seed);
      if (resolved.blocked) {
        blockedStreak++;
        if (blockedStreak === 3) {
          spacingMs = 2500; // 차단 신호 — 안전 간격(로컬 실측 통과값)으로 전환
          console.log("[cutoff-cron] api-live 차단 감지 — 간격 2.5s 로 전환");
        } else if (blockedStreak >= 10) {
          console.log(`[cutoff-cron] api-live 차단 지속 — 부트스트랩 중단 (${bootstrapTried}번째)`);
          break;
        }
      } else {
        blockedStreak = 0;
      }
      await sleepMs(spacingMs);
      if (!resolved.isLive || !resolved.roomId || !resolved.anchorId) continue;
      const rv = await fetchClassRankRaw(sessionId, resolved.roomId, resolved.anchorId);
      if (!rv) continue;
      const ctInfo = ((rv?.rank_extra_info as Record<string, unknown>)?.class_extra as { class_type?: number } | undefined)?.class_type;
      const rec = parseCutoffFromRankView(rv);
      if (rec && await upsertCutoff(rec, supabaseUrl, supabaseKey)) ok++;
      await upsertAnchorState(supabaseUrl, supabaseKey, seed, rv);
      if (typeof ctInfo === "number") {
        // 외부 목록에서 온 아이디는 인증하지 않고 roster 등급으로만 쓴다 —
        // 명단 대조·점수 규모 가드를 통과해야 저장된다. 무검증 수립 권한을 주면
        // 과거 A3 3회 선점 오염(해외 목록이 그날 기준선이 됨)이 그대로 재현된다.
        const external = externalSeeds.has(seed);
        if (!external) {
          // 인증 경로 (a) — K가 확인한 계정. 이 앵커 자신만 인증하고 목록 99명은 인증하지 않는다.
          await addVerifiedAnchors(env, [resolved.anchorId]);
          verified.ids[String(resolved.anchorId)] = Date.now();
        }
        await harvestRanksAsSeeds(supabaseUrl, supabaseKey, rv, ctInfo);
        await saveRanksOnce(rv, ctInfo, external ? "roster" : "trusted");
        console.log(`[cutoff-cron] 한국 부트스트랩 ${seed} ct=${ctInfo}${external ? " (외부시드/roster)" : ""}`);
      }
    } catch (e) {
      console.error(`[cutoff-cron] 부트스트랩 실패 ${seed}:`, String(e).slice(0, 120));
    }
  }

  // ── 1-a3) 공개 라이브 목록 발견 — 우리 사용자·시드와 무관한 앵커 공급원.
  // 기존 두 공급원(사용자 등록 방, 과거 순위표 시드)은 전부 우리 사용자 수에 묶여 있어
  // 그 사람들이 방송을 쉬면 리그가 통째로 멈춘다. 공개 목록은 그와 독립이다.
  // 내부에 30분 주기·월 예산 가드가 있어 매 실행 호출해도 브라우저를 낭비하지 않는다.
  //
  // 발견된 앵커는 kr 확인 전이므로 순위표 수립은 "roster" 등급 — 어제 명단 대조를 통과할
  // 때만 세운다. 무검증 수립은 과거 A3 3회 선점 오염의 경로였다.
  try {
    const discovered = await runLiveDiscovery(env);
    // 인증 경로 (b) — TikTok이 한국 지역으로 골라 준 방이므로 그 앵커는 한국인이다.
    // 같은 목록에 실린 다른 사람은 인증하지 않는다(그게 순환의 고리였다).
    if (discovered.length) {
      const n = await addVerifiedAnchors(env, discovered.map((x) => x.anchorId));
      for (const x of discovered) verified.ids[String(x.anchorId)] = Date.now();
      console.log(`[cutoff-cron] 라이브 발견 인증 +${n} (인증 총 ${Object.keys(verified.ids).length})`);
    }
    for (const d of discovered) {
      if (bootstrapTried >= KR_BOOTSTRAP_BUDGET + LIVE_LIST_BUDGET) break;
      bootstrapTried++;
      try {
        const rv = await fetchClassRankRaw(sessionId, d.roomId, d.anchorId);
        await sleepMs(CALL_SPACING_MS);
        if (!rv) continue;
        const ctInfo = ((rv?.rank_extra_info as Record<string, unknown>)?.class_extra as { class_type?: number } | undefined)?.class_type;
        const rec = parseCutoffFromRankView(rv);
        if (rec && await upsertCutoff(rec, supabaseUrl, supabaseKey)) ok++;
        await upsertAnchorState(supabaseUrl, supabaseKey, d.uniqueId, rv);
        if (typeof ctInfo === "number") {
          await harvestRanksAsSeeds(supabaseUrl, supabaseKey, rv, ctInfo);
          await saveRanksOnce(rv, ctInfo, isVerifiedKr(d.anchorId) ? "trusted" : "roster");
          // 살아 있는 방이므로 풀에 넣어 이후 5분 폴링이 이어받게 한다(브라우저 재사용 없음).
          await registerRoom(env, ctInfo, d.roomId, d.anchorId);
        }
      } catch (e) {
        console.error(`[cutoff-cron] 발견 방 처리 실패 ${d.uniqueId}:`, String(e).slice(0, 120));
      }
    }
  } catch (e) {
    console.error("[cutoff-cron] 라이브 발견 실패:", String(e).slice(0, 160));
  }

  for (const [ctStr, rooms] of Object.entries(pool)) {
    const ct = Number(ctStr);
    const survivors: RoomEntry[] = [];
    for (const r of rooms.slice(0, 8)) {
      // 세션이 거부된(20003) 회차에는 나머지 방을 부르지 않고 그대로 둔다 — 모든 호출이 같은 이유로 실패한다
      if (sessionAuthFailed) { survivors.push(r); continue; }
      polled++;
      const rankView = await fetchClassRankRaw(sessionId, r.room_id, r.anchor_id);
      if (!rankView) {
        // 세션 거부는 방이 죽은 게 아니다. 예전엔 이것도 "방 사망"으로 퇴출해, 거부가 한 번 지나가면
        // 사용자 등록 방까지 풀이 통째로 비었다 → 순위표 스냅샷이 끊기고 → 앱 하베스터가 시드를 잃어
        // 수집이 무너졌다(2026-09-29~, polled=0 vehicles=0). 진짜 사망(응답 없음)만 퇴출한다.
        if (sessionAuthFailed) survivors.push(r);
        continue;
      }
      // 응답이 온 방 = 살아 있는 방. 교차 조회의 운반책으로 쓴다.
      // 목표 앵커가 방송 중이 아니어도 이 방 ID 로 그 사람 리그 순위·갭을 받을 수 있다.
      // 운반책 상한 3 → 8 (2026-08-26). 겨냥 조회는 이 방들을 돌려 쓰는데, 셋 다 방송을
      // 끝내면 그 회차의 겨냥이 통째로 없던 일이 된다(via 가 없어 continue).
      // 늘려도 호출은 안 늘고 분산만 된다 — 방 하나에 몰리는 것도 차단 신호다.
      if (vehicleRooms.length < 8) vehicleRooms.push({ roomId: r.room_id, anchorId: r.anchor_id });
      // 권한을 둘로 나눈다. 오염을 퍼뜨리는 건 99명짜리 순위표이지 앵커 한 명의 컷 1건이 아니다.
      //  - 순위표 저장·시드 수확: kr로 확인된 앵커만. 이게 되먹임 고리의 입구다.
      //  - 자기 컷 기록: 사용자가 직접 등록한 방(src='user')도 허용. Tikke 사용자는 한국 방송인이고,
      //    리그 100위 밖이면 순위표에 안 잡혀 kr 인증을 영영 못 받는다. 그들을 막으면
      //    정작 우리 사용자 데이터를 버리게 된다(실측: 커버리지 51칸 → 46칸).
      // 오염은 전부 src='auto'(해외 순위표에서 수확된 방)에서 들어왔다. 사용자가 앱에서 직접 등록한
      // src='user' 방은 출처가 다르므로 순위표 저장까지 허용한다 — 막아 두면 그 리그에 순위표가
      // 아예 안 쌓여 빈 구간을 못 채운다(실측: C4·C5·D3·D4의 10%가 통째로 비었다).
      const trusted = isKr(r.anchor_id) || r.src === "user";
      if (!trusted) { skippedForeign++; survivors.push(r); continue; }
      const rec = parseCutoffFromRankView(rankView);
      // 살아 있어도 쓸 수 있는 컷을 못 주면 miss 누적 → MAX_MISS 연속이면 퇴출.
      // 이 자리를 비워야 발견 단계가 퍼센타일 안내를 주는 앵커로 채울 수 있다.
      const miss = rec ? 0 : (r.miss ?? 0) + 1;
      // 사용자 등록 방은 배지 갱신원이라 퇴출 대상에서 제외 (src 없는 옛 항목도 보수적으로 유지)
      const evictable = r.src === "auto";
      if (!evictable || miss < MAX_MISS) survivors.push({ ...r, miss });
      else console.log(`[cutoff-cron] 저수확 방 퇴출 ct=${ct} anchor=${r.anchor_id}`);
      // 쓸 수 있는 컷을 준 앵커만 "확보"로 센다. 살아 있다는 이유로 세면
      // 순위 안내만 주는 앵커가 자리를 차지해 발견 단계가 영영 안 돈다.
      if (rec) liveByClass.set(ct, (liveByClass.get(ct) ?? 0) + 1);
      if (rec && await upsertCutoff(rec, supabaseUrl, supabaseKey)) ok++;
      // 앵커 상태(배지)도 서버사이드 상시 갱신 + 시드 자가치유 (같은 rankView, 추가 호출 없음)
      const did = resolveDisplayId(rankView, r.anchor_id);
      if (did) await upsertAnchorState(supabaseUrl, supabaseKey, did, rankView);
      // 순위표·시드는 신뢰된 방에서만 — 미확인 방의 목록이 들어오면 그 99명이 신뢰 집합에 편입돼
      // 고리가 다시 이어진다(실측: 정리 12분 만에 A1·A3 재오염, 두 번 반복).
      if (trusted) {
        await harvestRanksAsSeeds(supabaseUrl, supabaseKey, rankView, ct);
        // 오늘 기준선이 없는 리그는 수립 자격이 부트스트랩 루프에만 있었다. 그런데 그 리그의 방이
        // 풀에 있으면 매 실행 여기서 먼저 폴링돼 컷은 들어오는데 순위표만 계속 폐기된다
        // (2026-08-03 실측: A2·B1·B4는 컷이 3분 전인데 순위표는 하루 종일 0행).
        // **오늘 kr로 확인된 앵커**에 한해 수립을 허용한다 — 부트스트랩 계정과 신뢰 근거가 같다.
        // src='user'는 제외한다. 과거 오염은 전부 그 경로로 들어왔다(A3가 세 번 선점당했다).
        // 점수 규모 가드(어제 중앙값 대비 12배)는 그대로 걸리므로 두 겹으로 막힌다.
        await saveRanksOnce(rankView, ct, isVerifiedKr(r.anchor_id) ? "trusted" : ((isKr(r.anchor_id) || r.src === "user") ? "roster" : false));
      }
    }
    if (survivors.length) pool[ctStr] = survivors; else delete pool[ctStr];
  }
  // active room(데스크탑 연결) 단발 처리
  if (activeRoomId && activeAnchorId && isKr(activeAnchorId)) {
    const rv = await fetchClassRankRaw(sessionId, activeRoomId, activeAnchorId);
    if (rv) {
      const rec = parseCutoffFromRankView(rv);
      if (rec) { if (await upsertCutoff(rec, supabaseUrl, supabaseKey)) ok++; liveByClass.set(rec.class_type, (liveByClass.get(rec.class_type) ?? 0) + 1); }
      const did = resolveDisplayId(rv, activeAnchorId);
      if (did) await upsertAnchorState(supabaseUrl, supabaseKey, did, rv);
      const ctInfo = ((rv?.rank_extra_info as Record<string, unknown>)?.class_extra as { class_type?: number } | undefined)?.class_type;
      if (typeof ctInfo === "number") {
        await harvestRanksAsSeeds(supabaseUrl, supabaseKey, rv, ctInfo);
        await saveRanksOnce(rv, ctInfo, isVerifiedKr(activeAnchorId) ? "trusted" : "roster");
      }
    }
  }

  // ── 1-b) 순위표 직접 관측 — 방 ID가 순위표에 함께 오므로 방 찾기 호출 없이 바로 폴링한다.
  // 앵커는 자기 위치에 맞는 목표(상위 N%)를 안내받으므로, 순위표를 위에서 아래로 흩어 관측하면
  // 한 리그의 여러 구간이 한 번에 채워진다. 예전엔 시드에서 방을 찾느라(resolveRoomId) 예산을
  // 다 썼고 그마저 대부분 이미 방송이 끝난 사람이었다.
  // 최근 30분 내 측정된 구간만 "커버됨"으로 본다 — 낡은 값이 재관측을 막지 못하게 한다
  //
  // 단 자정 30분 전부터는 **10분**으로 조인다. 어제 최종은 23:59:59 값이어야 하는데
  // 30분 창이면 23:24 에 잰 값이 그대로 최종이 된다(실측 2026-08-09: B5 70% 가 23:24 값 4,590 으로
  // 굳어 실제 6,100 과 25% 벌어졌다). 마지막 30분은 모든 칸을 한 번 더 재고 끝낸다.
  //
  // 마지막 10분(23:50~)은 다시 **4분**으로 조인다. 10분 창이면 23:50 에 잰 칸이 신선으로 잡혀
  // 23:56/58/59 마감 회차가 통째로 건너뛴다(실측 2026-08-16: C3 80%·B3 70%·B4 70% 가
  // 하루 단 한 번 23:50~23:54 에만 잡혀 각각 -17%·-9%·-8% 로 굳었다).
  //
  // 저녁(18:00~)도 **10분**으로 조인다. 예전에는 23:30 까지 30분 창이었는데, 그 시간대에
  // 컷은 분당 1% 넘게 오른다(실측 2026-08-26 23:35~23:45 — B2 70% 5분에 +8.1%,
  // B3 70% 8분에 +7.9%, B4 70% 5분에 +6.6%). 30분 창이면 20분 전 값이 "신선"으로 잡혀
  // 그 리그가 겨냥에서 통째로 빠지고, 화면에는 20% 낮은 숫자가 그대로 남는다.
  // 같은 날 틱두와 대조했을 때 하위 컷만 5~13% 낮게 보인 것이 이것이었다.
  const kstMinForWindow = Math.floor(((Date.now() + 9 * 3600 * 1000) % 86400000) / 60000);
  const measureWindowMs =
    (kstMinForWindow >= 23 * 60 + 50 ? 4
      : kstMinForWindow >= 23 * 60 + 30 ? 10
      : kstMinForWindow >= 18 * 60 ? 10
      : 30) * 60 * 1000;
  const measuredNow = await fetchTodayMeasured(supabaseUrl, supabaseKey, Date.now() - measureWindowMs);
  // 창 없이 오늘 전체 — 기아(하루 종일 0건) 판정용. 위 measuredNow 는 "최근에 쟀나"라 이걸 못 본다.
  const everToday = await fetchTodayMeasured(supabaseUrl, supabaseKey);
  // 인원 역산에 쓸 신선한 컷. 낡은 값으로 역산하면 겨냥 위치가 통째로 어긋난다.
  const probeThresholds = await fetchCanonThresholds(supabaseUrl, supabaseKey, Date.now() - CUTOFF_STALE_MS);
  const leagueSizes = await fetchLeagueSizeEstimates(supabaseUrl, supabaseKey);
  const aimRanks = await fetchAimRanks(supabaseUrl, supabaseKey);
  const cutHints = await fetchCutHints(supabaseUrl, supabaseKey);
  let rankProbed = 0;
  // 자정 마감 모드 — "어제 최종"은 23:59 값이어야 한다.
  // 유지컷(그룹 최대 %)은 순위표 한참 아래(200위대) 앵커에서만 관측되는데 그 사람들이 밤에 먼저
  // 방송을 끝낸다. 게다가 예산 40 < 18리그×3 이라 뒤쪽 리그가 굶는다.
  // 실측(2026-08-07): 18개 중 14개는 23:36~23:59 에 잡혔지만 B5 21:04·C4 21:07·C3 21:17·B3 23:16
  // 에서 끊겼고, 그 4개가 정확히 어제최종 오차 -82%~-22% 인 4개였다.
  // → 23시 이후에는 예산을 늘리고, 유지컷이 빈 리그를 앞에 세우고, 겨냥도 유지컷 하나로 좁힌다.
  // 22시부터 마감 모드. 23시로 두면 늦다 — 하위 순위대 방송인은 22시 전후로 빠지기 시작한다
  // (2026-08-08 실측: C3 10% 22:25, C4 10% 22:55 에 끊겨 각각 -9%·-8% 로 남았다).
  const kstMinNow = Math.floor((Date.now() + 9 * 3600 * 1000) / 60000) % 1440;
  const closingTime = kstMinNow >= 22 * 60;
  // 자정 넘김 방지 — 측정의 league_date 는 파싱 시각으로 정해진다. 마감 스윕이 자정을 넘기면
  // 그 뒤 측정은 새 날짜로 찍혀 **어제 최종에서 빠진다**(그 칸은 23:50 값에 멈춘다).
  // KST 자정 15초 전부터는 새 조회를 멈추고 이번 회차를 끝낸다.
  const kstMidnightMs = Date.now() + (86400000 - ((Date.now() + 9 * 3600 * 1000) % 86400000));
  // 날짜 도장이 조회 시작 시각이므로 자정 직전까지 재도 어제에 남는다. 1초만 남긴다.
  const probeDeadline = kstMidnightMs - 1000;
  // 마감 모드는 크론이 1~3분 간격이라 예전 그대로 둔다. 평소 실행만 벽시계로 자른다.
  const runDeadline = closingTime ? probeDeadline : Math.min(probeDeadline, runStart + RUN_SOFT_LIMIT_MS);
  const probeBudget = closingTime ? RANK_PROBE_BUDGET_CLOSING : RANK_PROBE_BUDGET;
  const maintPctOf = (ct: number): number => Math.max(...canonPctsOf(ct));
  // 유지컷이 빈 리그를 **항상** 앞에 세운다. 마감 시간에만 하면 낮 동안 비어 있던 유지컷이
  // 22시까지 방치되고, 그 사이 벌어진 차이는 마감 두 시간으로 못 따라잡는다.
  const probeTargets = [...(await fetchRankProbeTargets(supabaseUrl, supabaseKey))];
  {
    const maintMissing = (ct: number): number =>
      measuredNow.get(ct)?.has(maintPctOf(ct)) ? 0 : 1;
    // **오늘 한 번도 못 잰 칸**이 있는 리그를 그 무엇보다 앞에 세운다.
    // 예전엔 유지컷 기준만 봤는데, 유지컷을 채운 리그는 뒤로 밀리고 앞쪽 리그가 예산을 다 써서
    // 그 리그의 나머지 칸이 하루 종일 0건으로 남았다 — 순회 순서가 class_type 오름차순이라
    // 늘 같은 리그가 굶는다(실측 2026-08-17 D5 10%: 22시까지 0건, 08-15·08-16 도 23:59 에야 첫 측정).
    // 창 안의 신선도(measuredNow)와 달리 이건 "오늘 존재 자체"라 기아를 정확히 짚는다.
    const neverToday = (ct: number): number =>
      canonPctsOf(ct).filter((p) => !everToday.get(ct)?.has(p)).length;
    probeTargets.sort((a, b) =>
      (neverToday(b[0]) - neverToday(a[0])) || (maintMissing(b[0]) - maintMissing(a[0])));
  }
  for (const [ct, rows] of probeTargets) {
    let missing = canonPctsOf(ct).filter((p) => !(measuredNow.get(ct)?.has(p)));
    // 마감 모드에서는 유지컷을 **앞에 세우되 다른 칸을 버리지 않는다**.
    // 처음엔 유지컷 하나로 좁혔는데, 그러면 그 리그의 나머지 칸이 마감 한 시간 동안
    // 한 번도 안 찔린다(2026-08-08 실측: B1 10% 가 23:38 이후 방치돼 -10%).
    // 겨냥 순서만 바꾸면 pickForPercentiles 가 유지컷 자리를 우선 잡고, 남는 자리로 나머지를 본다.
    {
      const mp = maintPctOf(ct);
      if (missing.includes(mp)) missing = [mp, ...missing.filter((p) => p !== mp)];
      // 마감 시간에는 1% 를 유지컷 바로 다음에 둔다. 1% 는 상위 몇 자리라 후보가 적어
      // 뒤로 밀리면 그 회차에 아예 못 잡고, 그대로 어제 최종으로 굳는다.
      if (closingTime && missing.includes(1)) {
        const rest = missing.filter((p) => p !== 1 && p !== mp);
        missing = missing.includes(mp) ? [mp, 1, ...rest] : [1, ...rest];
      }
    }
    if (!missing.length) continue;              // 그 리그는 오늘 캐논 구간이 이미 다 찼다
    if (rankProbed >= probeBudget) break;
    // 빠진 구간의 선 바로 아래를 겨냥한다 — 흩뿌리기만 하면 특정 칸이 몇 시간씩 안 채워진다
    const perClass = closingTime ? RANK_PROBE_PER_CLASS_CLOSING : RANK_PROBE_PER_CLASS;
    const picks = pickForPercentiles(rows, missing, probeThresholds.get(ct), Math.min(perClass, missing.length + 1), leagueSizes.get(ct), aimRanks.get(ct), cutHints.get(ct), maintPctOf(ct), canonPctsOf(ct));
    // 겨냥이 맞는 자리를 집는지 눈으로 확인할 수단. 안 맞으면 순위만 보면 바로 안다.
    console.log(`[cutoff-cron] 겨냥 ct=${ct} 빠진=${missing.join(",")} 후보=${rows.length}명 선택순위=${picks.map((t) => t.rank).join(",")}`);
    // 겨냥 진단을 KV 로도 남긴다 — 워커 로그를 볼 수단이 없어(wrangler tail 무응답)
    // "어느 칸이 비었는지"와 "몇 위를 골랐는지"를 대조해야 겨냥 오류를 특정할 수 있다.
    aimLog.set(ct, `빠진 ${missing.join(",")} → 순위 ${picks.map((t) => t.rank).join(",") || "없음"} (후보 ${rows.length})`);
    for (const t of picks) {
      if (rankProbed >= probeBudget) break;
      if (Date.now() >= runDeadline) break;     // 자정 직전 / 다음 크론과 겹치기 전
      if (!t.broadcaster_unique_id) continue;
      // 목표 자신의 방이 있으면 그걸 쓰고, 없으면 살아 있는 아무 방에 태워 보낸다.
      const via = t.room_id ?? vehicleRooms[rankProbed % Math.max(1, vehicleRooms.length)]?.roomId;
      if (!via) continue;                       // 이번 실행에 살아 있는 방이 하나도 없다
      rankProbed++;
      const rv = await fetchClassRankRaw(sessionId, via, t.broadcaster_unique_id);
      await sleepMs(CALL_SPACING_MS);
      if (!rv) continue;                        // 방송 종료 — 다음 대상으로
      const rec = parseCutoffFromRankView(rv);
      if (rec && await upsertCutoff(rec, supabaseUrl, supabaseKey)) ok++;
      // 딸려 온 순위표(앵커 주변 99명)도 저장한다. 예전엔 컷만 챙기고 버렸다.
      //
      // 이게 명단 깊이를 결정한다. 우리는 리그당 200명 안팎만 갖고 있는데 유지컷은 60~80%
      // 지점이라 C4 기준 1,000위대다 — 그 자리를 찌르고 싶어도 **찌를 사람을 모른다**.
      // 깊은 앵커를 찌르면 그 주변 99명이 오므로, 저장해 두면 다음 회차엔 더 아래를 겨냥할 수 있다.
      // 실측 근거(2026-08-09 자정): A3 유지컷이 22:04 에 끊겨 -35%, C4 는 20:33 에 끊겼다.
      // 둘 다 겨냥 위치(243위·1048위)에 후보가 없어서였다.
      //
      // 가드는 그대로 탄다 — saveRanksOnce 가 명단·점수 대조를 하고 리그도 응답에서 읽는다.
      // 등급은 roster: 우리 kr 명단에서 고른 대상이지만 무검증 수립은 계속 막는다.
      await saveRanksOnce(rv, ct, "roster");
      if (t.display_id) await upsertAnchorState(supabaseUrl, supabaseKey, t.display_id, rv);
    }

    // ── 깊이 탐색 ────────────────────────────────────────────────────────
    // 유지컷 위치가 명단보다 깊으면 그 칸은 후보가 없어 영영 못 채운다.
    // 오늘 순위가 없는 사람(대개 99위 밖)을 찔러 owner_rank 를 받아 명단을 넓힌다.
    // 한 회차 몇 명씩만 — 본 수집 예산을 잠식하지 않게.
    const maxKnown = rows.length ? Math.max(...rows.map((r) => r.rank)) : 0;
    const maintPos = leagueSizes.get(ct) ? Math.ceil((leagueSizes.get(ct) as number) * maintPctOf(ct) / 100) : 0;
    // 유지컷이 아직 없으면 인원 추정이 없어도 깊이를 넓힌다.
    //
    // 예전 조건은 maintPos > maxKnown 하나였는데, 아침에는 측정이 적어 인원 추정(N)이 없고
    // 그러면 maintPos 가 0 이라 조건이 거짓이 된다 — 정작 유지컷이 비어 있는 시간대에
    // 깊이 탐색이 한 번도 안 돌았다(실측 2026-08-13 08시: 유지컷 6칸 공백).
    // 유지컷 후보는 유지선 아래(=명단 깊은 곳) 사람이라 깊이가 없으면 영영 못 채운다.
    // 창 안에서 안 잰 것(다시 잴 때가 됨)과 오늘 한 번도 못 잰 것(기아)을 나눈다.
    // 저녁 창이 10분이라 앞의 것은 거의 모든 리그가 해당된다 — 그걸로 깊이 탐색을 두 배로
    // 돌리면 18리그 × 8회 = 144 회가 되어 예산을 통째로 먹고 겨냥이 굶는다.
    const maintStale = !(measuredNow.get(ct)?.has(maintPctOf(ct)));
    const maintNeverToday = !(everToday.get(ct)?.has(maintPctOf(ct)));
    const maintMissing = maintStale;
    if ((maintPos > maxKnown || maintMissing) && rankProbed < probeBudget) {
      const known = new Set(rows.map((r) => r.broadcaster_unique_id));
      const deepCands = await fetchDepthCandidates(supabaseUrl, supabaseKey, ct, known);
      const spinOff = (Math.floor(Date.now() / (5 * 60 * 1000)) * DEPTH_PROBES_PER_CLASS) % Math.max(1, deepCands.length);
      // 유지컷이 비어 있으면 깊이 탐색을 두 배로 돌린다. 그 칸은 명단이 유지선(대개 250~300위)까지
      // 내려가야만 채워지는데, 기본 4회로는 하루가 가도 깊이가 안 붙는다
      // (실측 2026-08-13 12시: B1 명단 최대 136위, 유지선은 286위 부근 — 6시간 동안 못 채움).
      // 두 배는 기아(오늘 0건)일 때만. 명단 깊이는 하루 안에 서서히 붙는 것이라
      // 10분마다 두 배로 파도 그만큼 좋아지지 않는다.
      const depthTries = maintNeverToday ? DEPTH_PROBES_PER_CLASS * 2 : DEPTH_PROBES_PER_CLASS;
      for (let k = 0; k < depthTries && rankProbed < probeBudget && Date.now() < runDeadline; k++) {
        const anchorId = deepCands[(spinOff + k) % Math.max(1, deepCands.length)];
        if (!anchorId) break;
        const via2 = vehicleRooms[(rankProbed + k) % Math.max(1, vehicleRooms.length)]?.roomId;
        if (!via2) break;
        rankProbed++;
        const rv2 = await fetchClassRankRaw(sessionId, via2, anchorId);
        await sleepMs(CALL_SPACING_MS);
        if (!rv2) continue;
        await saveRanksOnce(rv2, ct, "roster");   // owner_rank 가 명단을 한 줄 깊게 만든다
        const rec2 = parseCutoffFromRankView(rv2);
        if (rec2 && await upsertCutoff(rec2, supabaseUrl, supabaseKey)) ok++;
      }
    }
  }

  // ── 2) 자체 발견 — 라이브 앵커 부족한 리그를 시드로 채움(데스크탑 무관 24/7) ──
  let budget = DISCOVERY_BUDGET, discovered = 0;
  // 임계 타겟 선정 — 각 캐논 퍼센타일의 임계 바로 아래 앵커를 노린다.
  // 균등 샘플만 쓰면 대부분 하위권이 뽑혀 유지컷(B=70/C=80/D=20%)만 반복 수집되고
  // 상위 1/10/20%는 영구 공백이 된다(외부 대조에서 확인된 결함).
  // 신선한 임계만 쓴다. 낡은 임계로 고른 앵커는 이미 그 구간을 벗어나 있어 다른 퍼센타일
  // 안내를 받는다(실측: B4 10%를 노렸는데 p=20만 반복 수집됨). 임계가 없으면
  // fetchTargetedSeeds 가 순위 위치 기반으로 겨냥한다.
  const thresholds = await fetchCanonThresholds(supabaseUrl, supabaseKey, Date.now() - CUTOFF_STALE_MS);
  // "오늘 한 번 쟀으면 끝"으로 보면 자정 직후에 잰 값이 하루 종일 고정된다. 컷은 하루 내내
  // 오르므로 그 값은 몇 시간만 지나도 크게 낮다(2026-08-05 외부 대조: B4 10% 391분 전 값이
  // -40%, B5 10% 406분 전 값이 -18%). 그래서 **낡은 구간도 다시 겨냥 대상**으로 넣는다.
  const measuredToday = await fetchTodayMeasured(supabaseUrl, supabaseKey);
  const measuredFresh = await fetchTodayMeasured(supabaseUrl, supabaseKey, Date.now() - CUTOFF_STALE_MS);
  const allClasses = [2000, 1900, 1800, 1500, 1400, 1300, 1200, 1100, 1000, 900, 800, 700, 600, 500, 400, 300, 200, 100];
  const missingByClass = new Map<number, number[]>();
  const neverCount = new Map<number, number>();
  for (const ct of allClasses) {
    const everToday = measuredToday.get(ct) ?? new Set<number>();
    const fresh = measuredFresh.get(ct) ?? new Set<number>();
    const canon = canonPctsOf(ct);
    const want = canon.filter((p) => !fresh.has(p));         // 미측정 + 낡음
    neverCount.set(ct, canon.filter((p) => !everToday.has(p)).length);
    if (want.length) missingByClass.set(ct, want);
  }
  // 오늘 아예 안 잰 구간이 있는 리그부터 — 그 다음이 낡은 구간이다.
  // (전부 같은 무게로 두면 낡은 구간이 많은 리그가 빈 리그의 예산을 먹는다)
  const weight = (ct: number): number =>
    (neverCount.get(ct) ?? 0) * 10 + (missingByClass.get(ct)?.length ?? 0);
  const orderedClasses = [...allClasses].sort((a, b) => weight(b) - weight(a));
  // 유지컷(그룹 최대 %)만은 낡은 임계라도 쓴다 — 사유는 fetchTargetedSeeds 주석 참고.
  const maintThresholds = await fetchCanonThresholds(supabaseUrl, supabaseKey);
  const seeds = await fetchTargetedSeeds(
    supabaseUrl, supabaseKey, orderedClasses, thresholds, missingByClass, SEEDS_PER_CLASS,
    maintThresholds,
  );
  for (const [ct, list] of seeds) {
    if (budget <= 0) break;
    let liveCount = liveByClass.get(ct) ?? 0;
    const missing = missingByClass.get(ct)?.length ?? 0;
    // 빈 캐논 구간이 남아 있으면 앵커 수가 목표를 채웠어도 계속 찾는다 —
    // 기존 앵커들이 전부 같은 퍼센타일(유지컷)만 보고 있으면 앵커 수는 충족인데 커버리지는 0이다.
    if (missing === 0 && liveCount >= TARGET_ANCHORS_PER_CLASS) continue;
    const ctStr = String(ct);
    const existing = new Set((pool[ctStr] ?? []).map((r) => r.anchor_id));
    for (const s of list) {
      if (budget <= 0) break;
      if (missing === 0 && liveCount >= TARGET_ANCHORS_PER_CLASS) break;
      if (liveCount >= TARGET_ANCHORS_PER_CLASS + missing) break; // 빈 구간 수만큼 추가 허용
      if (existing.has(s.user_id)) continue; // 이미 풀에 있음
      budget--;
      const resolved = await resolveRoomId(s.unique_id);
      await sleepMs(CALL_SPACING_MS);
      if (!resolved.isLive || !resolved.roomId) continue;
      const anchorId = resolved.anchorId || s.user_id;
      // 즉시 수집
      const rankView = await fetchClassRankRaw(sessionId, resolved.roomId, anchorId);
      if (!rankView) continue;
      // 시드 목록에는 아직 해외 앵커가 남아 있다(과거 수확분). 한국 앵커가 아니면 저장하지 않는다.
      if (!isKr(anchorId)) { skippedForeign++; continue; }
      const rec = parseCutoffFromRankView(rankView);
      if (rec && await upsertCutoff(rec, supabaseUrl, supabaseKey)) ok++;
      // 발견 앵커: unique_id 이미 있음 → 앵커 상태 merge + 시드 수확 (서버사이드 상시)
      await upsertAnchorState(supabaseUrl, supabaseKey, s.unique_id, rankView);
      await harvestRanksAsSeeds(supabaseUrl, supabaseKey, rankView, ct);
      await saveRanksOnce(rankView, ct, isVerifiedKr(anchorId) ? "trusted" : "roster");
      existing.add(anchorId);
      // 첫 수집이 쓸 수 없는 응답(순위 안내)이면 풀에 넣지 않는다 — 넣으면 5분마다 계속 헛돈다
      if (!rec) continue;
      const arr = pool[ctStr] ?? [];
      if (!arr.find((r) => r.anchor_id === anchorId)) { arr.unshift({ room_id: resolved.roomId, anchor_id: anchorId, miss: 0, src: "auto" }); if (arr.length > 8) arr.pop(); pool[ctStr] = arr; }
      liveCount++; discovered++;
    }
  }

  await env.TIKKE_SETTINGS.put("cutoff:rooms", JSON.stringify(pool));
  // 순위표에서 소속 리그를 되돌려 써 user_league_data 신선도를 유지한다.
  // 이 표는 앵커가 실제 프로브될 때만 갱신돼 프로브 풀 밖 사람은 영원히 낡는다(실측 80%가 7일 이상 정체).
  // 발견 경로가 여기 class_type으로 리그를 고르므로 낡으면 엉뚱한 리그를 찌른다.
  // 데이터를 고쳐 쓰는 RPC 라 관리자 키로 부른다. 공개 키로 부를 수 있으면 누구나 부른다.
  // 관리자 키가 없는 환경(PC 로컬 수집기)에서는 부르지 않는다 — anon 으로 떨어져 5분마다
  // "permission denied for function sync_user_league_from_ranks" 를 DB 로그에 남기기만 했다. 운영 워커 몫이다.
  if (env.SUPABASE_SERVICE_ROLE_KEY) try {
    const adminK = adminKey(env);
    const r = await fetch(`${supabaseUrl}/rest/v1/rpc/sync_user_league_from_ranks`, {
      method: "POST",
      headers: { apikey: adminK, Authorization: `Bearer ${adminK}`, "Content-Type": "application/json" },
      body: "{}",
    });
    if (r.ok) console.log(`[cutoff-cron] 리그 동기화 ${JSON.stringify(await r.json())}`);
    else console.error(`[cutoff-cron] 리그 동기화 ${r.status}: ${(await r.text()).slice(0, 150)}`);
  } catch (e) {
    console.error("[cutoff-cron] 리그 동기화 실패:", String(e).slice(0, 120));
  }

  console.log(`[cutoff-cron] polled=${polled} discovered=${discovered} upserted=${ok} classes=${Object.keys(pool).length} 순위표=${ranksSaved.size}리그/${rankRows}행 해외제외=${skippedForeign} 한국앵커=${krAnchors.size} 부트스트랩=${bootstrapTried}/${bootstrapTargets.length}`);
  // 리그별 판정 사유를 남긴다. 이번 실행에서 한 번도 다루지 않은 리그는 "미시도"로 드러나야
  // "가드가 버렸다"와 "방이 없어 아예 안 봤다"를 구분할 수 있다 — 둘은 고치는 곳이 완전히 다르다.
  try {
    const reasons: Record<string, string> = {};
    for (const ct of ALL_CLASSES) reasons[String(ct)] = skipLog.get(ct) ?? "미시도(이번 실행에서 이 리그 방을 폴링 안 함)";
    const aims: Record<string, string> = {};
    for (const ct of ALL_CLASSES) aims[String(ct)] = aimLog.get(ct) ?? "겨냥 안 함(빠진 칸 없음 또는 예산 소진)";
    await env.TIKKE_SETTINGS.put("rank:skip-reasons", JSON.stringify({ at: new Date().toISOString(), polled, vehicles: vehicleRooms.length, reasons, aims }));
  } catch { /* 진단 기록 실패가 수집을 막지 않게 */ }

  // ── 3) 수집 지속 감시 — 성공 시각 KV 기록, 30분+ 정지 시 Discord 알림(재발 알림은 해소 후부터) ──
  // 과거 409 사태처럼 "cron은 돌지만 upsert가 조용히 전멸"하는 정지를 사람 개입 없이 잡는다.
  // 3)과 4)가 같은 판단(수집이 실제로 멈췄나)을 쓰므로 한 번만 재고 공유한다.
  // 두 번 재면 Supabase 왕복이 5분마다 두 번 늘고, 둘이 다른 답을 낼 여지도 생긴다.
  // null = 판단 보류. Supabase 조회가 한 번 실패했다고 알림을 만들면 안 된다 — 5분 뒤 실행이 다시 잰다.
  let collectionStale: boolean | null = false; // ok>0 이면 방금 걷은 것이므로 정상
  try {
    if (ok > 0) {
      await env.TIKKE_SETTINGS.put("cutoff:last_success", new Date().toISOString());
      await env.TIKKE_SETTINGS.delete("cutoff:stale_alerted"); // 해소 → 다음 정지 때 다시 알림
    } else {
      // 워커가 못 걷었어도 앱 하베스터가 채우고 있으면 수집은 살아 있다. 표를 직접 본다.
      const health = await fetchCollectionHealth(supabaseUrl, supabaseKey);
      // 자정 직후는 임계를 늘린다. 컷은 "앵커 점수 + 남은 다이아"로 계산하는데 KST 자정에
      // 전원 점수가 0으로 리셋되면 계산할 재료가 없어 ok=0 이 한동안 이어진다 — 고장이 아니다.
      // 30분 기준을 그대로 두면 **매일 자정마다 반드시 오탐이 뜬다**(2026-08-08 00:29 실제 발생).
      // 감시를 끄지는 않는다. 창 안에서도 90분을 넘기면 진짜 문제이므로 알린다.
      const kstMin = Math.floor((Date.now() + 9 * 3600 * 1000) / 60000) % 1440;
      const inMidnightWindow = kstMin < 90;
      const threshold = inMidnightWindow ? 90 : 30;
      if (health === null) {
        collectionStale = null; // 모름 — 이번 실행은 판단하지 않는다
      } else {
        // 리그 1개만 갱신되는 상태 = 방송 연결 한 명이 자기 리그만 채우는 것. 하베스터는 죽은 것이다.
        // 자정 창에서는 갱신 자체가 드물어 이 규칙을 끈다(그 창은 시간 임계로만 본다).
        const onlyOneLeague = !inMidnightWindow && health.classes30 <= 1;
        collectionStale = health.ageMin >= threshold || onlyOneLeague;
        if (!collectionStale) {
          // 앱이 채우고 있어 표는 신선하다 → 해소로 본다. 안 지우면 다음 진짜 정지 때 6시간 dedupe 에 막힌다.
          await env.TIKKE_SETTINGS.delete("cutoff:stale_alerted");
        } else if (env.DISCORD_WEBHOOK) {
          const alerted = await env.TIKKE_SETTINGS.get("cutoff:stale_alerted");
          if (!alerted) {
            // 워커 자신의 마지막 성공이 아니라 표 기준 시각을 적는다 — 앱이 주 경로라 워커 값은 원인을 오도한다.
            const lastSuccessAt = health.ageMin >= 9999 ? "(95분 창에 수집 없음)" : new Date(Date.now() - health.ageMin * 60000).toISOString();
            // 보낸 뒤에만 dedupe 키를 남긴다 — 전송 실패에도 키를 쓰면 알림 없이 6시간 입을 막는다.
            const sent = await sendDiscordAlert(env.DISCORD_WEBHOOK, {
              type: "CUTOFF_STALE",
              lastSuccessAt: onlyOneLeague ? `${lastSuccessAt} (갱신 리그 ${health.classes30}개 — 하베스터 정지 의심)` : lastSuccessAt,
              stalledMinutes: health.ageMin,
            }, env.TIKKE_SETTINGS);
            if (sent) await env.TIKKE_SETTINGS.put("cutoff:stale_alerted", "1", { expirationTtl: 21600 }); // 6시간 dedupe(미해소 시 재알림)
          }
        }
      }
    }
  } catch (e) { console.error("[cutoff-cron] stale-watch error", e); }

  // ── 4) 20003 감시 ────────────────────────────────────────────────
  // 20003 은 이름과 달리 "세션 만료"만 뜻하지 않는다. 2026-09-07 실측에서 같은 쿠키·같은 헤더가
  // K 의 집 IP 에서는 정상이고 클라우드플레어 IP 에서만 20003 이었다 — TikTok 의 IP 거부다.
  // 그래서 문구로 재로그인을 단정하지 않는다. 그리고 앱 하베스터가 표를 채우고 있으면 알리지 않는다.
  // 그건 폴백이 막힌 상태일 뿐이고, 매 6시간 울리면 진짜 사고 때 무시하게 된다.
  try {
    if (sessionAuthFailed) {
      await env.TIKKE_SETTINGS.put("rank:session-bad", new Date().toISOString());
      const alerted = await env.TIKKE_SETTINGS.get("rank:session-alerted");
      // 3)이 쓴 판단을 그대로 쓴다 — 자정 유예도 같이 따라온다. false(수집 정상)나 null(모름)이면 안 알린다.
      if (!alerted && collectionStale === true && env.DISCORD_WEBHOOK) {
        // 위와 같음 — 전송 성공했을 때만 dedupe 키를 남긴다.
        const sent = await sendDiscordAlert(env.DISCORD_WEBHOOK, {
          type: "RANK_SESSION_EXPIRED",
          // 2026-10-08 확인: 같은 KV 세션이 가정 IP 에서는 정상(rank_view 수신) — 워커 IP 거부다.
          // 이 알림은 "수집이 멈췄고 워커는 못 걷는다"는 뜻이다. 대응은 세션 갱신이 아니라 가정 IP 수집기.
          detail: "워커 수집이 20003 으로 거부됨. 2026-10-08 확인 결과 같은 세션이 가정 IP 에서는 정상 — TikTok 의 워커 IP 거부라 세션 갱신은 소용없다. 앱 하베스터(로그인된 Tikke) 또는 로컬 수집기(scripts/local-collector)가 돌고 있는지 확인.",
        }, env.TIKKE_SETTINGS);
        if (sent) await env.TIKKE_SETTINGS.put("rank:session-alerted", "1", { expirationTtl: 21600 });
      }
    } else if (ok > 0) {
      await env.TIKKE_SETTINGS.delete("rank:session-bad");
      await env.TIKKE_SETTINGS.delete("rank:session-alerted");
    }
  } catch (e) { console.error("[cutoff-cron] session-watch error", e); }
}

export async function runRankCron(env: Env): Promise<void> {
  const stripBom = (s: string) => s.replace(/^﻿/, "");
  const sessionId = stripBom(env.TIKTOK_SESSION_ID ?? "");
  const supabaseUrl = stripBom(env.SUPABASE_URL || "https://ihdubmvdpggiecnmhpsu.supabase.co");
  const supabaseKey = stripBom(env.SUPABASE_ANON_KEY ?? "");

  if (!sessionId) {
    console.error("[rank-cron] TIKTOK_SESSION_ID secret missing");
    return;
  }
  if (!(await supabaseHealthy(supabaseUrl, supabaseKey, "rank-cron"))) return;

  // KV에서 최근 활성 room 읽기 (데스크탑 연결 시 저장됨)
  const stored = await env.TIKKE_SETTINGS.get("rank:active_room");
  let activeRoom: { roomId?: string; anchorId?: string } | null = null;
  try { if (stored) activeRoom = JSON.parse(stored); } catch { activeRoom = null; } // KV 손상 시 cron 죽지 않게
  const roomId = activeRoom?.roomId || env.TIKTOK_ROOM_ID;
  const anchorId = activeRoom?.anchorId || env.TIKTOK_ANCHOR_ID;

  if (!roomId || !anchorId) {
    console.error("[rank-cron] room/anchor not found in KV or env secrets");
    return;
  }

  console.log(`[rank-cron] start — roomId=${roomId} anchorId=${anchorId} (from KV: ${!!stored})`);

  // gap_interval=-1: 전일 최종 데이터
  const entries = await fetchRankList(sessionId, roomId, anchorId, -1);

  if (entries.length === 0) {
    // 전일 데이터 없으면 당일 데이터로 재시도
    console.log("[rank-cron] gap_interval=-1 empty, retry with gap_interval=0");
    const fallback = await fetchRankList(sessionId, roomId, anchorId, 0);
    if (fallback.length === 0) {
      console.error("[rank-cron] no entries collected");
      return;
    }
    await upsertToSupabase(fallback, supabaseUrl, supabaseKey);
    console.log(`[rank-cron] done (fallback) — ${fallback.length} entries`);
    return;
  }

  await upsertToSupabase(entries, supabaseUrl, supabaseKey);
  console.log(`[rank-cron] done — ${entries.length} entries`);
}
