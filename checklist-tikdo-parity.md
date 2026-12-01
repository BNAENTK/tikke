# 리그 조각컷 tikdo parity 작업 체크리스트

목표: tikke 리그 조각컷을 tikdo(tikdo.kr/league/cutoffs) 수준으로. 역분석 근거는 context-notes-tikdo-parity.md.

## Phase 1 — 어제 최종 확정 저장 (안전·고가치) ✅ 코드 완료, typecheck 통과
- [x] `cutoffs.ts`: `fetchFromSupabase` 를 `computeCutoffs()`(객체 반환) + 문자열 래퍼로 분리
- [x] `cutoffs.ts`: `persistFinalSnapshot(env, force?)` 추가 — today 산출물을 `source='final'`, `history_yn='Y'` upsert, KV 하루 1회 + KST ≥ 23:55 가드
- [x] `cutoffs.ts`: `yesterdayFinal()` 이 `source='final'` 행 있으면 그것만, 없으면 intraday MAX 폴백. `makeUnrankedMaintFilter` final 예외
- [x] `index.ts` scheduled: 마감 cron 에서 `runCutoffCron` 완료 후 `persistFinalSnapshot` 체인
- [x] 관리자 트리거 `/league/_persist-final` (Bearer ADMIN_SECRET, force) — 자정 전 검증용
- [x] typecheck (worker)

## Phase 3 — 5시점 비교 + 보존 연장 ✅ 코드 완료
- [x] serve 응답에 `lastWeek`, `lastWeekSameTime` 추가 (lwRaw/lwRankTable/lwGrowth/lwSameTimeOf)
- [x] `sql/prune_league_cutoffs_v2.sql`: source='final' 15일 / 그 외 7일 — **DB 적용은 배포 때**
- [x] `cutoff-retention.ts` 주석 갱신
- [x] typecheck

## Phase 4 — 유지컷 60 정렬 + 상세/추이 엔드포인트 ✅ 코드 완료
- [x] A 유지컷 60 우선: `pickMaint` 60 우선, web 2곳 60 우선 (틱톡이 50 주면 50 폴백) — **K 확인 시 되돌리기 쉬움**
- [x] `/league/cutoffs/single?leagueType=&date=` 엔드포인트
- [x] `/league/cutoffs/history?leagueType=&days=` 엔드포인트 (final 행 기반)
- [x] typecheck

## Phase 2 — 리그 일괄 스냅샷 수집 ⏸️ 의도적 보류 (조각컷 회귀 방지)
- 판단: serve 가 이미 순위표로 빈칸을 메운다(`cutFromRanks`). `source='rank'` 저장을 추가하면
  serve 의 실측 가드(실측 우선·N 역산·단조성)와 충돌해, 지금 tikdo 와 1% 이내인 조각컷을 깰 위험이 큼.
  이득(새벽 빈칸)은 작고 순위표 99명 한계는 그대로. 회귀 방지가 우선이라 건드리지 않음.
- 하위 유지컷(60/70%) 정확도는 이 한계로 tikdo 를 완전히는 못 따라갈 수 있음.

## web ✅ 코드 완료
- [x] `apps/web/cutoffs/index.html`: 셀에 저번주 지금/최종 2줄, A 유지 60 우선, 범례
- [x] `apps/web/src/pages/LeagueCutoffs.tsx`: 동일 (lastWeek/lastWeekSameTime props)
- [x] `pnpm --filter @tikke/web build` + typecheck 통과

## 미결 (사용자 결정)
- [ ] 인증: 현행 페이지 PW → tikdo식 Google 로그인 교체 여부 (대공사, 보류)
- [ ] 점수 긁기 방지: 리그별 계수 적용 여부
