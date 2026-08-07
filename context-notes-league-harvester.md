# 리그 조각컷 능동 수집기 (League Cutoff Harvester) — 설계 + 체크리스트

## 배경 / 문제
- 현재 컷오프 수집은 `tiklive.ts`가 **사용자가 연결된 방 1개**만 3분 주기로 수집(`collectLeagueCutoff`). 앱 닫거나 방송 끝나면 정지 → 워커 30분 cron은 죽은 풀 방을 찔러 gap 없음 → **값이 마지막 수집 시각(예: 새벽 1시)에 얼어붙음.**
- 목표는 18리그(A1~A3, B1~5, C1~5, D1~5) 전부 실시간. 현재 tikke는 구조(리그·퍼센타일)는 갖췄으나 **stale + 단발 쓰레기값**.
- serve 측 쓰레기값은 이미 수정됨(`cutoffs.ts` 퍼센타일별 MAX + 단조성, 커밋 76b7037). **남은 건 freshness** = 이 문서.

## 검증된 프리미티브
- **시드**: `user_league_data`(Supabase)에 `unique_id`(@핸들) + `user_id` + `class_type` + `score` 누적. 저리그 넉넉(400=24), **고리그 thin(1800=2, 1500=1, 800=1)**.
- **발견**: `room-observer.ts::fetchRoomSnapshot(uniqueId)` → `fetchIsLive()`(line103) + api-live에서 `roomId`(line124). anchorId = user_league_data.user_id. → uniqueId→(live, roomId, anchorId) 해석 가능.
- **수집**: `league-cutoff-collector.ts::collectLeagueCutoff(sessionId, roomId, anchorId, displayId)` 그대로 재사용(additive — 같은 upsert→serve max-pick 경유, 쓰레기 재유입 불가).

## 아키텍처 (호스트 무관 단일 모듈)
신규 `apps/desktop/electron/services/league-cutoff-harvester.ts` — 데스크탑(2)·상시호스트(3) 공용 로직.

상태: `Map<class_type, { room: {roomId,anchorId,uniqueId}|null, liveCheckedAt:number }>`

**2개 루프 (레이트 분리 — TikTok bot/429 방지, room-observer 위생 재사용: 호출 간 500ms+, 에러 dedupe, 백오프):**
1. **발견 루프** (느림, TTL 기반): 리그가 known-live 방 없거나 TTL(20~30분) 만료 시에만. 해당 리그 시드(user_league_data top score, fresh)를 순회 → `fetchRoomSnapshot` → **첫 라이브에서 중단**(전수 탐색 금지). room+anchor 확정 저장.
2. **폴링 루프** (3~5분): known-live 방마다 `collectLeagueCutoff`. 실패(방 죽음) → room=null → 다음 발견 루프가 재탐색.

**시드 자가치유(2b, ranks 수확)**: `collectLeagueCutoff` 성공 시 `rank_view.ranks[].display_id`를 `user_league_data` 시드로 upsert → 라이브 앵커 1명이 그 리그 top-N 시드 부트스트랩 → thin 고리그 점진 해결.
- ⚠️ 선결 검증: rank_type=16 응답의 `rank_view.ranks`에 `display_id` 실재하는지 확인(rank_type=8과 동일 shape 추정, 미확인). admin secret 필요한 `/league/cutoff-test`로 K가 확인하거나 런타임 로그.

## 정직한 한계
- 그 순간 **라이브 앵커가 0인 리그는 여전히 못 받음.** 시간이 지나며 수렴(자가치유)이지 day-1 동급 아님.
- sign-api 429(EulerStream) 리스크 — tiktokSignApiKey 설정 필요([[reference_tikke_sign_api]]).

## 단계
- **(2) 데스크탑 내장**: 모듈 + 앱 시작 시 기동. 앱 열려있는 동안 18리그 fresh. ← 1차
- **(3) 상시 호스트**: 같은 모듈 헤드리스 진입점 + 호스트 + secret(sessionId·signKey, 하드코딩 금지). Node 런타임 필요(Worker 불가). **후보: Tikketone 상시 서버**([[project_tikketone]]). ← 호스트 결정 대기

## 체크리스트
- [x] harvester 모듈 작성 (발견/폴링 2루프, 상태, 위생) — `league-cutoff-harvester.ts`
- [x] Supabase 시드 fetch 헬퍼 (user_league_data, 점수순 리그당 6개)
- [x] fetchRoomSnapshot → roomId 확보 (anchorId=seed.user_id)
- [x] collectLeagueCutoff 반환 boolean화 (방 죽음 감지)
- [x] 데스크탑 startup 기동 (sessionId 있을 때) — main/index.ts
- [x] typecheck (desktop 통과)
- [ ] **K 검증**: 내가 연결 안 한 고리그(1800~2000)에 수 분 내 fresh row 생기는지 (라이브 필요 — 헤드리스 불가)
- [x] (2b) ranks 수확 — `harvestSeeds` in league-cutoff-collector.ts, ignore-duplicates(기존 안 덮음). ⚠️ rank_view.ranks display_id 실재는 라이브 로그로 확인 필요(방어적 파싱이라 없어도 무해)
- [x] (3-lite) 워커 cron 강건화 — 풀 후보 3→8, 풀 상한 5→8. harvester 발견 방을 워커가 24/7 headless(md5 서명) 폴링
- [ ] (3-full) 데스크탑 완전 독립 24/7 — harvester가 Electron 의존(net/getSetting/captureRankRaw=히든브라우저). 비-Electron 호스트엔 (a)Electron-on-server 또는 (b)워커에 api-live 발견 포팅 필요. **아키텍처 결정 대기.**

## 진행 메모 (2026-06-27)
2(데스크탑) 핵심 완성·타입통과. 앱 켜져있는 동안 18리그 능동 수집. 다음: K 라이브 검증 → 2b(ranks 자가치유) → 3(호스트 결정: Tikketone 서버 후보).
파라미터: 발견 TTL 25분, 폴링 4분, 호출간격 700ms, 리그당 시드 6개.

## 검증 기준 (헤드리스 테스트 불가 — 라이브 TikTok)
"내가 안 보는 리그에 fresh 값" = 원 불만 직결 성공 기준. typecheck로는 불충분.

## 진행 메모 (2026-07-06) — 퍼센타일 커버리지 개선
- **방향**: 외부 미러는 배제(원천이 어차피 동일 TikTok rank_type=16이라 자체수집으로 충분). 자체수집 강화에 집중.
- **근본 병목 발견**: 앵커 1명 = 퍼센타일 1개(owner_rank.gap의 targetPercentile, 앵커 위치가 결정). 기존 harvester는 리그당 **점수 top-6**만 시드+**첫 라이브 1명서 중단** → 전부 최상위 → **1%만 수집, 20/60/70/80 영영 못 잡음.**
- **수정(harvester 단일 파일)**: ①`stratifiedSample` — class별 점수 분포 전체서 균등 추출(상위~하위) → 다양한 순위. ②`SEEDS_PER_LEAGUE` 6→12. ③리그당 라이브 앵커 1→`LIVE_ANCHORS_PER_LEAGUE`=4 유지(`live[ct]`=배열). ④`discoverLeague` 최대 4명 수집, `runPoll` 전부 폴링·생존만 유지.
- **워커 자동 혜택**: `reportRoomToWorker`가 다양한 방 등록 → 워커 30분 cron(항상 켜짐, 풀 8/class)도 다양한 퍼센타일 수집. 워커 코드 무변경.
- 부하: 18리그×4=72콜/4분, 700ms 간격 = ~50초/사이클. typecheck 통과, stratifiedSample 단위검증(100명→0,9,…,99 균등).
- **K 검증 대기(라이브 필요)**: 한 리그에서 여러 퍼센타일 행(1/10/20/60 등)이 수 분 내 생기는지 Supabase에서 확인.
파라미터 갱신: 시드 6→12, 리그당 라이브앵커 1→4.

## 진행 메모 (2026-08-02 새벽) — 서빙 정확도 3건 수정 + 기각 1건

배포: v1.8.213 / v1.8.214 / v1.8.215 (worker). 대상 파일 `apps/worker/src/routes/cutoffs.ts`.

### 1. 비자정 회차 행 배제 (`isOffRoundRow`) — v1.8.213
리그 회차는 KST 자정 종료인데 `round_end_at`이 13:00/06:00/08:00인 행이 섞인다(오늘 46행 중 8행).
A1 20%에 116,847이 들어가 10%컷 59,656보다 큰 **역전**을 만들었다. 자정이 아닌 회차 행을 배제.
`round_end_at`이 null인 옛 행은 판단 보류(그대로 신뢰).
- 부작용: A리그 신선 행 4개가 함께 배제된다(A1 20%, A2 20%·60%, A3 60%). 이들은 전부 비자정이었다.
- 근거: 같은 리그 안에서 자정/비자정이 섞이므로 "A리그는 회차가 다르다"가 아니라 파싱이 흔들리는 것.
  B1 교차검증에서 비자정 행 10%=53,419는 순위표 23,536의 **2.27배**로 실제 틀린 값이었다.

### 2. 이상치 상한 환산 (`capAt`) — v1.8.214
`interpAt`은 어제 곡선 범위 밖을 **평평하게 클램프**한다. 어제 곡선이 {20%:24}뿐이면 10% 상한도 24가 되어
허용 최대 72 → 오늘 실측 116이 이상치로 버려졌다(D5). 순위표 독립 계산은 123이라 116이 맞았다.
범위 밖은 그룹 곡선 비율로 환산 후 비교. 비율을 모르면 상한을 아예 안 건다(틀린 상한이 더 나쁨).
- A/B(HEAD vs 수정, 동일 실데이터): **칸 +3 / -0 / 역전 0→0**. D1 10%, D5 10%·20% 신규 확보.
- B5 1% 54,723 → 109,999. 기존 값은 실측이 버려진 뒤 순위표 역산으로 채운 **추정치**였고 새 값은 실측.
  이 파일 원칙 "순위표는 실측을 덮지 않는다"에 부합.

### 3. 역전 제거를 최장 비증가 부분수열로 (`dropInversions`) — v1.8.215
처음엔 낮은 %부터 그리디로 기준선을 잡았는데, **그 값이 낡으면 뒤의 정상값을 전부 죽인다**.
실측 A2: 낡은 10%=3,313(00:16)이 같은 시각 들어온 20%=65,100·60%=16,061을 둘 다 버렸다.
→ 서로 모순되지 않는 칸이 최대로 남는 조합 선택. 동률이면 낮은 % 우선(A1 케이스 기존 동작 보존).
검증 10케이스 통과(실측 역전 2건 + 정상 곡선 3건 + 경계).

### 4. [기각] 순위표 최하위 하한 규칙
"상위 구간(≤20%) 컷이 순위표 최하위보다 낮으면 배제" — A/B에서 **6칸 손실**.
D2 10%=222·20%=113은 D3(300/109)·D4(184/46)와 일관된 정상값인데 함께 날아갔다.
전제(순위표 = 그 리그 상위 L명)가 A리그에서 깨진다. 상세는 아래.

### 미해결 — A리그 순위표 모집단 불일치
`broadcaster_rank_snapshots`와 `league_cutoffs`가 A리그에서 다른 모집단을 본다.
- A1 순위표 최저 222,541인데 컷 측정 앵커는 rank 91 / score 36,556 (1/6 수준)
- A2 순위표 최저 6,050인데 10% 컷 실측 3,313 (목록 최하위보다 낮음 → 1,040명+ 필요, B1 137명이라 불가)
- B/C/D는 정상: B1 20% 실측 15,906 vs 순위표 15,273 = **1.04배**
→ `estimateLeagueSize`가 A리그에서 항상 null → 순위표 보강·검증이 A만 작동 안 함.
**다음 단계**: A리그 `rank_view` 원본에서 `ranks[]`가 리그 내 순위가 맞는지 확인.

### 확인됨 — `전날 동시간` 빈칸은 정상, 낮에 채워짐
새벽엔 리그 중위권 앵커만 방송 중이라 틱톡이 알려주는 목표%가 43%/65% 같은 **비캐논**뿐이다.
어제 캐논 % 수집: 00~09시 **0건**, 10시 2, 12시 5, 21시 4, 23시 31.
→ 코드 문제 아님. 오전 10시부터 자연히 채워진다. 순위표로 대체하려면 시각별 이력이 필요한데
`broadcaster_rank_snapshots`는 `UNIQUE (broadcaster_unique_id, snapshot_date)`로 하루 한 행 덮어쓰기라 불가.
**이력 테이블은 만들지 않기로 함** — 채울 수 있는 값이 전부 순위표 역산(=추정)이라 "추정은 안 됨" 지시에 어긋난다.

## 진행 메모 (2026-08-02 오전) — 한국 리그 오염 원인 규명 및 차단

배포: v1.8.216 ~ v1.8.219. 대상: `apps/worker/src/lib/rank-cron.ts`, `routes/cutoffs.ts`.

### 근본 원인 — 리그 순위표·컷은 지역(국가)별로 갈린다
해외 앵커를 프로브하면 그 지역 순위표와 그 지역 컷이 한국 리그 것으로 저장된다. 게다가 되먹임 고리가 있다.
```
fetchRankProbeTargets (broadcaster_rank_snapshots에서 대상 선정)
   → fetchClassRankRaw (그 사람 지역 순위표)
   → saveLeagueRanks (같은 테이블에 저장) ──┐
   └───────── 다음 사이클의 프로브 대상 ←──┘
```
`harvestRanksAsSeeds`도 같은 고리를 `user_league_data`에 먹인다. **해외 1명 유입 = 몇 사이클 만에 리그 전체 전환.**

**확정 증거(K 스크린샷 대조)**: 우리 A1 1위 Tyler River 2,197,445 vs 실제 한국 A1 1위 585,100.
A1 컷 1% = 842,769 — 실제 1위 점수보다 높은 불가능한 값이었다.
B·C·D는 Tikke 사용자가 방송해 한국 유지(히소·마이규미·융데·당여원·시블리·문찌).
**한국 사용자가 0인 A리그만 넘어갔다.**

### 진단 요령 (재발 시)
`updated_at`이 같은 행 = 한 프로브의 순위표 = 한 지역. 크론 1회당 리그별 첫 프로브의 99명만 저장되므로
(`ranksSaved` 가드) **그 첫 프로브의 국적이 리그 전체를 결정한다.** 배치별 상위 닉네임만 훑으면 즉시 보인다.
`updated_at` 유무로는 못 가른다 — A1은 신선분이 해외/옛행이 한국, A2는 정반대였다.

### 해결
- `broadcaster_rank_snapshots.region` 추가. **`region='kr'`만 저장·프로브·서빙.**
- 신뢰 시작점: Tikke 사용자 등록 방(`src='user'`) + 데스크탑 연결 방. 한국 앵커의 순위표 99명 전원 kr 전파.
- `isKr()` 게이트를 upsertCutoff / saveLeagueRanks / harvestRanksAsSeeds 3곳에 적용.
- `KR_BOOTSTRAP_HOSTS` — 신뢰는 기존 한국 앵커에서만 번지므로 한국 앵커 0인 리그는 영영 못 산다.
  K가 방송 확인해 준 계정을 명시적 시작점으로 둔다. A1: 000819_(연꿍💡), hu0o0oh, rjslr23(L엘🎈),
  koreano767(☘️KEN☘️) / A2: ryuperto(Ryuperb) / A3: like_hajihyo(🪇지효). **K 확인 없이 추가 금지.**
  리그는 라이브 응답 `class_extra.class_type`에서 읽는다 — `user_league_data`의 리그 값은 한 달씩 정체돼 있다
  (연꿍 A1인데 B1로, ryuperto A2인데 B3로, like_hajihyo A3인데 B2로 기록돼 있었다).

### 실수 1건 — backfill 범위 (v1.8.218에서 수정)
최초 backfill을 `snapshot_date >= today-1`로 걸어 **어제의 미검증 해외 행까지 kr로 표시**했다.
`fetchKrAnchors`가 2일을 조회해 그 해외 앵커가 신뢰 집합에 들어갔고, 한 사이클 만에 A1·A3가 다시 뒤집혔다.
→ `fetchKrAnchors`를 **당일만** 조회하도록 좁히고 과거 날짜 region을 회수했다.
날짜가 바뀌어 당일 kr이 비면 신뢰는 부트스트랩 호스트와 `src='user'` 방에서 다시 시작한다(의도된 경로).

### 정리한 데이터
순위표 705 + 201행, A1·A3 오늘 컷오프 8건 삭제. 과거 날짜 region 회수.

### 남은 확인
- 데스크탑 `league-cutoff-harvester.ts`도 같은 시드에서 수집한다 — 동일 게이트 필요 여부 미검토.

## 진행 메모 (2026-08-02 오후) — 지역 오염 최종 해결 + tikdo 실물 대조

배포 v1.8.216~v1.8.232. **핵심 교훈: 이 파이프라인은 셀 개수로 검증하면 안 된다. 배치별 닉네임으로 본다.**

### 컷 계산법 확정 (tikdo /ranking/a1 실물 대조)
`컷(p) = 순위표를 점수 내림차순 정렬했을 때 ceil(N × p/100)번째 점수`
- tikdo A1: 1%=481,883 / 10%=131,939. 우리 데이터의 6위=481,882, 60위=131,938 — **일치**.
- 6위=1%, 60위=10% → **A1 인원 N ≈ 600**. 20%컷 71,369가 우리 목록 119위 → 119/0.2=595로 교차 확인.
- 즉 안내 문구 역산 없이 순위표만으로 전 구간 계산 가능. 못 했던 건 N 산출 실패 때문이지 데이터 부재가 아니다.
- 우리 A1 순위표는 정확하다: woon 1,667,822 / L엘 734,544 / Siwon 585,170 (tikdo와 동일).

### 오염 구조와 최종 방어
되먹임 고리: `순위표 → 프로브 대상 → 순위표`. 입구는 **기준선이 없는 리그의 최초 수립**이다.
1. `region='kr'` 컬럼 — kr만 저장·프로브·서빙
2. 명단 겹침 — 새 목록이 그 리그 기존 한국 명단과 15명 미만 겹치면 폐기
3. 점수 규모 — 기존 한국 최고 대비 3배 밖이면 폐기
4. **기준선 최초 수립은 `KR_BOOTSTRAP_HOSTS`만** ← 이게 결정타
   사용자 등록 방·데스크탑 연결 방에도 수립 자격을 줬더니 A3가 세 번 연속 다른 해외 목록에
   선점당했다(아랍권 → Jin Gates → Maria). 그 경로는 매 크론 폴링되는데 부트스트랩 계정은
   방송을 쉬는 때가 많아 리그가 비는 순간 경주에서 진다. 수립을 확인 계정으로 좁히자 A3 복구됨.

### KR_BOOTSTRAP_HOSTS (K가 방송 확인해 준 계정만 추가할 것)
A1 000819_(연꿍💡) hu0o0oh rjslr23(L엘🎈) koreano767(☘️KEN☘️)
A2 ryuperto(Ryuperb)  A3 like_hajihyo(지효) bbois1004 dbwjddlek_(유정) gkgkaos09(Soo)
B2 nineone2828(GUWON)
※ 리그는 라이브 응답 class_extra.class_type에서 읽으므로 주석의 리그가 달라도 무해.
※ **여기가 오염되면 전체가 오염된다. K 확인 없이 추가 금지.**

### 내가 틀린 판정들 (같은 실수 반복 금지)
- 칸이 채워진 걸 정상으로 판단 → 해외 데이터가 채운 것이었다
- 재오염을 배포 타이밍 탓으로 오판 → 실제로는 게이트 결함이었다(배포 시각 대조로 갈림)
- 닉네임으로 A3 국적 판정 → 근거 부족
- **점수 규모의 리그 간 순서로 판정 → 지역이 다르면 성립하지 않는다**(A3를 반대로 판정했다)
- woon 점수 급등(585K→1.48M)을 오염으로 의심해 정상 A1 회수 → tikdo 대조로 정정
전부 실물 대조 없이 대리 지표로 판단했을 때 생겼다.

### 현재 상태
한국 확정 11리그: A1 A2 A3 B1 B2 B3 B4 C2 C3 (+D 일부)
빈 리그: B5 C1 C4 C5 D1~D5 — **부트스트랩 계정 확보 시 즉시 해소**
서빙 51/58칸, 역전 0. 결측 5칸이 위 빈 리그의 10% 구간이다.

## 2026-08-07 · 위치 겨냥이 상위 400명 안에서만 계산되던 결함

증상: A2 유지칸(60%)이 비어 있다. 7일 중 정상 수집 A1 5일 / A3 4일 / **A2 2일**.

서빙은 무죄다. `dropped` 진단이 비었고, 오늘 A2 60% 행은 딱 하나인데
`round_end_at = 2026-08-08 04:00Z`(KST 13:00) 즉 비자정 회차라 `isOffRoundRow`가 뺐다.
값도 5,600(owner_score 0, 20시 시점)으로 A3 60%(8,563)보다 낮아 어차피 못 쓴다.

진짜 원인은 수집 겨냥이다. `fetchTargetedSeeds`의 임계-미확보 분기가
`list.length * p / 100`으로 자리를 잡는데 `list`는 `limit=400`으로 자른 상위 400명이다.
p=60 → 240위 → 전체 3,429명 기준으로는 **7% 자리**. 실측 대조:

| 리그 | 전체 | 옛 픽 점수 | 새 픽 점수 | 그날 컷 |
|---|---|---|---|---|
| A1 60% | 3,298 | 303,106 | 8,817 | 20,217 |
| A2 60% | 3,429 | 88,983 | 5,388 | (10%컷 63,456) |
| A3 60% | 3,396 | 80,968 | 6,162 | 8,563 |
| B1 70% | 4,591 | 76,446 | 2,997 | — |
| C3 80% | 1,087 | 5,014 | 127 | — |

옛 픽은 전부 10%컷보다 위였다. 그런 앵커에게 TikTok은 1% 목표를 안내하므로
유지컷은 영영 안 나온다. 2026-08-04에 위치 겨냥을 넣고도 유지칸이 계속 비었던 이유.

수정: `Prefer: count=exact`로 리그 전체 인원을 받아 `total * p / 100`으로 자리를 잡고,
그 자리가 상위 400명 밖이면 `offset` 조회(`fetchSeedsAt`)로 3명만 따로 떠 온다.

터질 수 있는 범위는 좁다 — 하베스터는 **어느 앵커를 폴링할지**만 고르고 퍼센타일은
TikTok의 `owner_rank.gap`이 정한다. 빗나가면 캐논 밖 행(오늘의 48%/49%)이 하나 쌓이고
서빙이 캐논 매칭으로 무시한다. 잘못된 캐논 값을 쓸 수는 없다. 최악이 또 빈칸이다.

검증 한계: typecheck는 이 수정을 검증하지 못한다. 진짜 확인은 다음 크론 이후
A2 60%가 자정 회차로 들어오는지다.

남은 것: `isOffRoundRow` / `isPastRoundRow`는 `reconstruct` 전에 거르므로 `drops`에 안 남는다.
그래서 이번 빈칸은 진단 흔적이 없었다. 여기도 사유를 남기면 다음 "왜 비어있어"가 API 한 번으로 끝난다(별건).
