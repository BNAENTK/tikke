# 리그 조각컷 — 앱 하베스터 승격 체크리스트

배경: 2026-09-07, TikTok 이 클라우드플레어 IP 의 rank 요청만 20003(미로그인)으로 거부하기 시작.
같은 쿠키·같은 헤더가 K PC 에서는 정상. 워커 수집이 사실상 죽었고 앱 하베스터를 주 경로로 올린다.

- [x] 워커 20003 원인 확정 — 쿠키 아님, IP 거부 (probe 로 A/B 실측)
- [x] 앱 하베스터 실동작 확인 — `[league-cutoff] reported ...` 로그는 나옴
- [x] 그런데 DB 에 `source='user'` 행 0건 → 원인 규명
- [x] 원인 — `league_cutoffs` RLS INSERT/UPDATE check 가 `source IN ('tikke','ext')` 만 허용.
      `d096126b` 에서 앱을 `source='user'` 로 분리했는데 정책을 안 고쳐 그때부터 조용히 전멸.
- [x] 마이그레이션 — 정책에 `'user'` 추가 (canary 는 계속 제외) → 검증: 앱 upsert 200
- [x] collector `upsert()` 가 res.ok 를 확인하고 실패를 로그 → 검증: 실패 시 콘솔에 상태코드
- [x] 앱 재기동 후 `source='user'` 행 실제 적재 확인 → **검증 완료: 10분 내 source=user 20건**
- [x] 워커 정지 감시를 **전체 신선도**(모든 source) 기준으로 전환 → 검증: 앱만 수집해도 오탐 없음
- [x] `RANK_SESSION_EXPIRED` detail 문구 수정 — IP 거부 가능성 명시 → 검증: 문구에 재로그인 단정 없음
- [x] typecheck (worker + desktop)
- [ ] 코덱스 리뷰
- [ ] 버전업 → 태그 → push → 배포 CI 성공 확인

## 2차 — 정확도 (틱두 대조 기반)
- [x] 캐논 표 packages/shared 단일화 (겨냥/서빙 분리 유지, 18리그 동등성 기계 검증)
- [x] 캐논 밖 적재 차단 — 워커/앱 파서 + **RLS 서버측 강제**(구버전 앱까지)
- [x] 기존 캐논 밖 행 정리 (17행 + beNumberX 1행, 카나리 3행 무사)
- [x] 하베스터 낡은 칸 겨냥 — anchor_rank 기반, 칸별 라운드로빈, 예산/중첩 가드
- [x] 캐논 표 잔여 사본 제거 (anchor.ts / collector.ts, D1 p80 불일치 해소)
- [x] 재대조 검증 — 1%이내 24→35, 10%초과 16→12, 나이 중앙값 35분→6분
- [ ] 배포 (K 승인 대기)

