# 백엔드·릴레이션 오류 수정 결정 기록 (2026-11-01)

## 순위표가 빈 원인
워커 IP 는 TikTok 이 20003 으로 거부해 `polled=0 vehicles=0` 이다. 순위표 저장은 `runCutoffCron` 안에만 있어
로컬 수집기(`scripts/local-collector`)가 꺼지면 0행이 된다. 수집기는 자동 시작이 없어 PC 를 다시 켜면 멈춘다.
앱이 `broadcaster_rank_snapshots` 에 쓰는 행은 `class_type`·`region` 이 없어 공개 순위표(`region=eq.kr`)를 채우지 못한다.

## RLS
- ON CONFLICT DO UPDATE 는 SELECT 정책도 통과해야 한다. `authenticated` 에 SELECT 정책이 없어 항상 42501 이었다.
- UPDATE WITH CHECK 는 바꾸지 않는 칸도 본다. 끝난 라운드의 `round_end_at` 때문에 행이 갱신 불가였다.
  과거 값은 정상 상태라 UPDATE 정책에서만 하한을 뺀다. INSERT 정책은 그대로 둔다.

## 일부러 하지 않은 것
- 후원·크레딧·원장 표에는 `auth.users` 외래키를 걸지 않는다. CASCADE 면 정산 기록이 사용자와 함께 지워지고,
  막으면 사용자를 못 지운다.
- `user_league_data` 의 anon UPDATE 는 유지한다. 앱·워커 수집이 anon 키로 쓰는 구조라 막으면 수집이 멈춘다.
- `pg_trgm` 스키마 이동은 트라이그램 인덱스 영향이 커서 제외했다.
- `yukke_ledger_audit` 세션 없는 69행은 감사 기록이라 지우지 않는다.

## prune_viewer_crm
1만 행+1만 행 처리가 19초로 8초 제한을 넘었다. 함수 SET statement_timeout 은 이미 시작된 문장에 듣지 않으므로
2,500행도 7.1초로 제한에 가까워 1회 1,500행으로 줄이고, `pruneViewerCrm` 이 하루 1회 크론(`5 0 * * *`)에서 최대 30회 부른다.
5분 크론은 실행 제한이 30초라 옮겼다. 사진 URL 밀린 분량 약 80만 건은 한 번에 비우면 서비스가 느려져서 약 18일에 나눠 줄인다.
`prune_viewer_rollups` 는 단독 실행 1.5초다. 전날 500 은 바로 앞 crm 롤백의 부하로 보이며, crm 을 옮겨 떨어뜨렸다.
