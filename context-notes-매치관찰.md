# 컨텍스트 노트 — 룸 관찰 매치 현황

## 요구
tikdo 스크린샷처럼 매치(PK/멀티 게스트) 진행 중 상황 표시 — 팀 구성, 호스트별 매치 파워, 후원자 순위, 후원량. 룸 관찰 페이지에 추가.

## 핵심 결정

### 데이터 소스 = 본인 방 webcast 이벤트 (관찰 방 아님)
- 관찰 중인 타인 방의 매치 데이터는 webcast 연결 없이는 불가 (서명 쿼터 문제로 관찰 방은 api-live 스크래핑만 사용).
- 본인 방 연결(`tiklive.ts`)로 들어오는 `linkMicBattle` + `linkMicArmies` 이벤트에 **양 팀 전체** 데이터가 포함됨 — tikdo도 같은 원리(시청자에게 브로드캐스트되는 메시지).
- 즉 "내가 매치 중일 때" 상대 팀 후원자까지 전부 보임. 매치 중이 아니면 패널 숨김.

### 이벤트 필드 (tiktok-live-connector v2 proto, tiktok-schema.d.ts 확인)
- `WebcastLinkMicBattle`: `battleId`, `battleSetting{startTimeMs,duration}`, `anchorInfo{userId→{user:{userId,nickName,displayId,avatarThumb}}}`, `teamArmies[]{teamId,teamUsers[{userIdStr}],teamTotalScore}`
- `WebcastLinkMicArmies`: `battleId`, `battleItems{anchorId→{hostScore,userArmy[]{nickname,avatarThumb,score,diamondScore,userIdStr}}}`, `teamArmies[]`
- legacy WebcastPushConnection이 camelCase proto 그대로 emit — `handlePkBattle`이 이미 `anchorInfo`를 이 형태로 파싱 중(검증된 전례).
- 점수는 proto string — 콤마 절사 함정 대비 `.replace(/[,\s]/g,"")` 후 Number.

### 구조
- `match-observer.ts` (신설 서비스): 모듈 상태 MatchState. battleId 바뀌면 리셋. 렌더러는 IPC 폴링(`tikke:rooms:matchState`, 페이지 마운트 중 3초) — push 배선보다 단순, 백그라운드 비용 0 (renderer interval은 마운트 중만 동작).
- streamEnd에 리셋 안 걺 — 일시중지 오탐 함정(streamEnd 자동 stop 금지). 대신 staleness로 처리: 90초 무갱신 시 "수신 없음" 표시, 10분 지나면 패널 숨김.
- 필드 구조가 실전과 다를 가능성 대비 — 메시지 타입별 1회 raw 로그(기존 subEventLogged 패턴).

## 후속 변경 (사용자 요청)
- PK 상대 자동 등록(addPkOpponent) 제거 — 옵저버 목록에 매치 기록이 쌓이는 것 방지. 매치는 현재 진행분만 매치 패널로 표시.
- 과거 자동 등록으로 쌓인 `source:"pk"` 룸은 폴링 시 `purgePkRooms()`가 전부 정리 (수동 등록 유지).
- `source` 타입의 `"pk"` 리터럴은 저장 데이터 하위호환(정리 전 로드) 때문에 남김.

## 미확정/위험
- 1:1 PK는 teamArmies 없이 battleItems만 올 수 있음 → 팀 없으면 호스트별 단독 컬럼 폴백.
- 실전 매치에서 필드 검증 전 — raw 로그로 확인 후 필요 시 파싱 보정.
