# 유케 후원자 집계 전송 · 2026-11-26

## 요청
유케 웹(yukke-web) 틱톡 후원자 집계(40레벨 이상 영구 보관, 월별 급상승)에 "티케도 사용해서 데이터 수집". 사용자가 "티케 연동부터 해줘"로 진행을 지시했다.

## 결정과 이유
- 티케는 자체 서명(sign-provider 숨은 창)이라 외부 서명 한도가 없다. 방송인마다 본인 방 선물을 이미 받는다. 이 선물을 유케 후원 기록으로 보낸다.
- 받는 쪽은 Supabase RPC `yukke_web_ingest_tikke_gifts(p_broadcaster, p_events)`(security definer, authenticated 만 실행)다. 원본 SQL 은 `../yukke-web/db/tikke-gift-relay.sql` 이다.
  - 권한은 CRM 과 같은 기준이다. 로그인 사용자가 `viewer_crm_owners` 에서 그 방송의 소유자여야 한다. 남의 방송과 비로그인은 거부한다.
  - 항목 검증: 숫자 msgId·userId, 금액 1~1천만, 시각은 지난 24시간~5분 뒤, 레벨 1~99. 틀린 항목은 조용히 버린다.
  - 저장 테이블은 `yukke_web_donation_events`(platform tiktok)다. 유케 쪽 트리거가 후원자 레벨·급상승 집계를 갱신한다. 유케 PC 수집기와 같은 msgId 라 중복은 기본키로 한 번만 남는다.
- 후원 레벨은 커넥터 legacy 의 `gifterLevel` 을 쓰지 않는다. `mapBadges` 가 `badgeSceneType`/`badges` 로 찾는데, 실제 proto 필드는 `badgeScene`/`logExtra` 라서 늘 0 이다. 팬클럽 레벨처럼 rawData 의 `WebcastGiftMessage` 를 직접 디코딩해 badgeScene 8 의 `logExtra.level` 을 읽는다.
- 전송: `yukke-donor-relay.ts` 가 5초마다 최대 100건씩 묶어 보낸다. 메모리 큐(최대 2000)라 앱을 끄면 못 보낸 건 버린다. 400 응답(형식·소유 거부)은 재시도하지 않는다.
- 소유 확인·토큰은 `crm-collector.ts` 의 `ownerToken` 을 그대로 쓴다(export 만 추가).

## 검증
- RPC: 롤백 트랜잭션 시험 통과. 정상 1건만 저장했고, 잘못된 금액·ID·오래된 시각은 버렸다. 중복은 무시했고 43레벨·40+ 기록을 확인했다. 남의 방송은 not owner, 비로그인은 not allowed 로 거부했다.
- 레벨 디코딩: 같은 로직을 유케 수집기에서 단위 시험했다(인코딩한 badgeScene 8 → 42).
- `pnpm --filter @tikke/desktop typecheck` 통과. 실제 방송 연결 상태의 전송은 아직 확인하지 않았다(앱 배포 뒤 DB 로 확인한다).

## 주의
- 티케 사용자 방의 시청자 선물이 유케 웹 공개 후원자 랭킹에 닉네임과 함께 나간다. 끄는 설정은 아직 없다.
