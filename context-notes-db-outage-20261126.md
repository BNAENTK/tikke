# 2026-11-26 Supabase(tikke 공용) 두 차례 전면 장애 — 원인과 결정

## 결론
- 인스턴스: Micro (RAM 1GB, 공유 2코어, shared_buffers 224MB, max_connections 60). 평소에도
  memory commit 1.27GB > RAM → 스왑 ~600MB 상시 사용.
- 장애 시각(KST): 1차 20:30~21:30(자연 회복), 2차 01:00~02:50(대시보드 재시작으로 복구).
- 메커니즘: 연산(User CPU)은 2~5%로 한가했는데 **IOwait 가 ~70%** → 메모리 부족·스왑 스래싱으로
  모든 프로세스가 디스크 대기. 커넥션은 24시간 내내 10~15개(한도 60)라 커넥션 고갈이 아니었다.
  DB 디스크 IOPS·처리량도 상한과 거리가 멀었다(스왑 IO 는 DB 디스크 차트에 안 잡힘).
- 촉발: 19:00 KST 부터 유케 기간 리포트 RPC(`yukke_web_donation_report`)가 10분당 1~14회 → 45~59회로
  급증. 원인은 유케 PC 수집기의 `warmCache`(15개 경로를 90초마다 호출, 캐시 TTL 120초라 3분마다
  재계산). 호출당 2~5초, 함수에 `work_mem=64MB`. tikke 리그·CRM 의 상시 부하 위에 얹혀 Micro 한계를 넘었다.
- 근거: edge_logs 30분/10분 단위 요청·처리시간, postgres_logs 의 10초+ 쿼리(다운 전 3시간은 전부 이 리포트),
  대시보드 24시간 CPU(IOwait)·Memory commitment 차트.

## 처음 결론을 바꾼 이유
- 처음엔 pg_stat_statements 누적 CPU 1위(`user_league_data`)를 주범으로 봤으나 이 통계는 2026-04-27 부터
  7개월 누적이라 당일 원인이 아니었다. 시간대별 로그로 다시 보니 촉발은 유케 리포트였다.
  (그 과정에서 넣은 user_league_data 커버링 인덱스는 무해하고 유익해 유지.)

## 바꾼 것
| 대상 | 변경 | 이유 |
|---|---|---|
| yukke-web `scripts/collect-yukke.mjs` | warmCache 90초→14분, 아바타 백필 5분→30분 | 리포트 재계산 분당 5회→약 1회 |
| DB `yukke_web_donation_report` | `work_mem` 64MB→16MB | 동시 실행 시 메모리 폭증 방지 |
| DB `broadcaster_rank_snapshots` | `idx_rank_snapshots_fresh`(24MB, 부풀음)·`idx_rank_snapshots_league` 삭제, fillfactor 50 | 7천 행에 3,088만 회 갱신·HOT 0.07%·WAL 40%. 남은 (snapshot_date, region, class_type) 인덱스로 조회 0.07~0.8ms 확인. 이제 갱신이 HOT(인덱스 쓰기 없음) |
| DB `viewer_crm` | `idx_viewer_crm_is_verified`·`idx_viewer_crm_tags_gin` 삭제 | 7개월간 사용 0회, 쓰기 비용만 발생 |
| DB `authenticator` | statement_timeout 12s | 안전망(anon 3s·authenticated 8s 는 원래 있었음) |
| desktop `electron/main/index.ts` (v1.8.386) | 메인 창 closed 시 직접 종료, 숨은 창 destroy, 5초 강제 종료, 정리 단계별 try/catch, second-instance 창 재생성 | 좀비 Tikke.exe(더블클릭 무반응) |

되돌리기: 인덱스는 `create index` 로 재생성, work_mem 은 `alter function ... set work_mem='64MB'`,
수집기 주기는 스크립트 숫자.

## 남은 위험 / 할 일
- Micro 는 방송 시간대 바닥 부하만으로도 여유가 크지 않다. tikke 사용자가 늘면 다시 한계에 닿는다.
  저녁(20시 KST 전후) 대시보드 IOwait·Memory commitment 를 확인할 것.
- (해결) worker 순위 수집 47시간 정지 — 아래 "순위 수집 정지" 참고.
- 2026-11-27 03:42 KST worker 수동 배포(c89b7f02)에 미커밋 tikdo-parity 작업이 함께 올라갔다.
  사용자 승인으로 446fd0de 로 롤백 완료(04:2x KST). `/league/cutoffs/single`·`history` 가 Not Found 인 것으로 확인.
  자정 확정 저장(persistFinalSnapshot)은 한 번도 실행되지 않았다.
  `league-discovery.ts` count=estimated 한 줄은 미커밋 — 다음 정식 worker 배포 때 함께 나간다.
  주의: worker 는 `wrangler deploy` 가 작업트리 전체를 올린다. 다른 작업의 미커밋 변경이 있으면 깨끗한
  worktree 에서 배포하거나 GitHub Actions(커밋 기준)로 배포할 것.

## 순위 수집 정지 (2026-11-25 07:52 ~ 11-27 04:09 KST, 약 47시간)
- 실제 수집은 운영 워커가 아니라 PC 의 로컬 수집기(`scripts/local-collector`, 예약 작업 `TikkeLeagueCollector`)가
  한다. TikTok 이 Cloudflare 워커 IP 를 20003 으로 거부하기 때문(2026-10-08 확인).
- 로컬 수집기는 `wrangler dev` 로 워커 코드를 돌리고 운영 KV 를 **원격 바인딩**으로 쓴다.
- 증거: 11-25 06:47 재기동 후 정상 수집 → 07:51:27 에 시작한 실행이 07:52:48 까지 저장하다 요약(`polled=`)
  없이 멈춤 → 이후 모든 실행이 첫 줄도 출력하지 못함. 원격 KV 연결이 끊겨 cron 이 KV 호출에서 응답 없이
  멈춘 패턴. 그동안 `/__scheduled` 는 200 을 줘서 실행기는 "수집 실행"만 찍고 재기동하지 않았다.
  (프로세스를 이미 내려서 "멈춤"인지 "실패"인지까지는 증명 불가 — 수정은 원인 종류와 무관하게 잡게 했다.)
- 처음 의심한 "OAuth 1시간 만료"는 05:08 재기동 구간이 88분 넘게 수집된 것으로 기각.
- 수정(`run.mjs`): cron 출력이 15분간 한 줄도 없으면 wrangler 재기동. 23시 마감 모드의 긴 실행도
  저장 줄을 계속 내므로 오작동하지 않는다. 실패 줄(`missing`, `실패`, `[ERROR]`)도 로그에 남긴다.
- 재기동 후 04:09 순위표 992행·컷 11행 저장 확인.

## 순위 수집 재정지 (2026-11-27 05:14 ~ 14:35 KST) — 진짜 원인: wrangler OAuth 토큰 회전
- 로그: 05:14 부터 매 실행 `[ERROR] [cutoff-cron] TIKTOK_SESSION_ID missing`. 같은 시각 `wrangler` CLI 도
  `Failed to fetch auth token: 400 Bad Request`.
- 메커니즘: 수집기의 `wrangler dev`(04:08 기동)는 기동 시점의 OAuth access/refresh token 을 메모리에 들고
  원격 KV 를 쓴다. 04:37 에 다른 wrangler 명령(롤백)이 refresh 를 해 토큰이 회전됐고, 수집기는 1시간 뒤
  옛 refresh token 으로 갱신하다 400. 재사용 감지로 저장된 토큰까지 무효가 됐다. 원격 KV 읽기 실패 →
  `resolveCronSession` 이 catch 로 빠져 빈 시크릿 반환 → "missing".
- 11-25 07:52 정지도 06:47 재기동 약 65분 뒤라 같은 패턴으로 보인다(그땐 KV 호출이 응답 없이 멈춤).
  "OAuth 기각"은 회전이 없던 구간만 본 것이었다.
- 수정: 수집기 전용 Cloudflare API 토큰 `tikke-local-collector (KV)` (계정 한정, Workers 스크립트 편집·
  KV 편집·계정 설정 읽기, 만료 없음)을 `scripts/local-collector/.cf-token`(git 무시)에 두고 `run.mjs` 가
  `CLOUDFLARE_API_TOKEN` 으로 넘긴다. API 토큰은 회전하지 않으므로 다른 곳의 wrangler 사용과 무관하다.
- 개발 PC 의 `wrangler login` 자체는 아직 무효 상태 — 수동 wrangler 명령이 필요하면 `wrangler login` 다시.
