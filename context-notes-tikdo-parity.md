# 리그 조각컷 tikdo parity — 결정과 근거

## tikdo 역분석 결과 (2026-11-16, 공개 API/프론트 코드 기준)

서버 코드는 Vercel/Next.js 뒤라 못 봤다. 아래는 공개 API 응답·헤더·타임스탬프 역추정.

- **데이터 모델**: tikke `league_cutoffs` 와 동일 스키마 (`class_type, percentile, cutoff_score, league_date, created_at, updated_at, league_tier_id, history_yn`).
- **리그 단위 일괄 스냅샷**: 한 리그의 4구간이 전부 같은 초에 찍힘(A1 16:44:26, B1 16:45:09). `created_at == updated_at`. → 순위표를 한 번 읽어 캐논 4구간 동시 산출.
- **퍼센타일**: A=1/10/20/**60**, B=1/10/20/70, C=10/20/80, D=10/20. 임의 % 없음(캐논만 저장).
- **어제 최종 확정**: `history` API 가 7일치, 각 날짜 4구간 전부 `history_yn='Y'`, created_at KST 23:59:57. → 매일 자정 직전 확정 스냅샷 1세트 저장.
- **엔드포인트 3종**: `/api/league/cutoffs/compare?leagues=`, `/single?leagueType=&date=`, `/history?leagueType=&days=`. 전부 `cache-control: private, no-store`, 서버가 매 요청 DB 조회.
- **접근 제어**: Supabase Google 로그인 + 광고 영상 게이트(localStorage 3시간). 데이터는 Supabase 직접 아니라 Next.js API route 경유(네트워크상 supabase 는 /auth/v1/user 만).
- **점수 긁기 방지**: 응답 cutoff_score 에 리그별 계수(A 0.925·B 0.85·C 1.2·D 1.3)가 곱해져 있고 클라가 나눠서 표시.
- **5시점 비교**: today/yesterday/yesterdaySameTime/lastWeekSameTime/lastWeek.

## tikke 현황 (코드 확인)

- 수집: `rank-cron.ts` rank_type=16(ClassRank) 앵커 단건 — owner_rank.gap 으로 호출당 1퍼센타일. 순위표는 `broadcaster_rank_snapshots`(region='kr', 상위 99명)에 별도 저장.
- serve: `routes/cutoffs.ts` 조회 때마다 재계산(수십 개 실측 가드: 단조성·정합성·이상치·에코·라운드잔재). 어제값도 재계산이라 흔들림.
- 캐논 표: `packages/shared/src/league.ts` — COLLECT(겨냥, A=50) / SERVE(서빙, A=50·60 공존). 일부러 둘로 나눔(합치지 말 것).
- 자정 마감 cron 존재: `45,50,53,56,58,59 14 * * *`(KST 23:45~58) → runCutoffCron. 하지만 확정 저장(history_yn='Y')은 안 함.

## 핵심 차이 = 두 가지
1. tikdo 는 리그 단위 일괄, tikke 는 앵커 단건 → tikke 새벽 빈칸.
2. tikdo 는 어제 확정 저장, tikke 는 재계산 → A1 어제 1% 가 tikdo 대비 +32% 흔들림(동일 시각 실측).

## 결정
- **source 구분**: 확정행 `source='final'`, 리그일괄 `source='rank'`. 유니크 키에 source 가 있어 기존 `source='tikke'` 수집행과 공존(유니크 `class_type,percentile,league_tier_id,league_date,source`).
- **A 유지컷**: tikdo 실측이 60%. tikke serve 는 50 우선(2026-08-27 틱톡 변경 주석). 지금 tikdo·화면이 60 이면 60 우선으로 되돌릴지 K 확인 필요 — 기본값 60.
- **인증 보류**: tikke 웹은 페이지 PW(PW_B64)만, Google 로그인 없음. tikdo식 교체는 로그인 체계 대공사라 사용자 결정 전까지 현행 유지.
- **Phase 2 한계**: 순위표 99명 + N 역산은 코드 주석이 반복 증언한 기존 문제. 하위 유지컷은 tikdo 를 완전히 못 따라갈 수 있음. 조각컷(1/10/20%)은 이미 tikdo 와 1% 이내 → 회귀 금지가 최우선.

## 안전장치
- 되돌리기 어려운 것(prune DB 함수, 자정 프로덕션 쓰기, 공개 API 변경)은 코드/SQL 준비만. 실제 배포·DB 적용은 "배포해" 때만(tikke 배포 규칙).
