# 리그 랭킹 페이지 — 체크리스트

틱두 `/ranking/<tier>` 방식을 앱 안에 구현한다. 목록에는 순위·닉네임·점수만 두고,
행을 누르면 팝업에 `@아이디`·라이브 여부·바로가기 버튼을 띄운다(틱두와 동일한 구성).

데이터는 이미 `broadcaster_rank_snapshots`에 전부 있다 — `display_id`·`nickname`·`room_id` 100% 보유,
`region='kr'`로 한국 리그만 걸러진다. 새로 수집할 것은 없다.

## 작업
- [ ] main IPC — 리그 랭킹 조회 (`broadcaster_rank_snapshots`, region=kr, 오늘)
- [ ] main IPC — 라이브 확인 (`room-observer.fetchRoomSnapshot`, 클릭한 1명만)
- [ ] preload 노출
- [ ] `LeagueRanking.tsx` — 리그 선택 + 목록 + 상세 팝업
- [ ] Sidebar 메뉴 + App 라우팅
- [ ] typecheck + 렌더러 build
- [ ] 실측 확인: 목록이 실제로 뜨는지, 팝업 라이브 판정이 맞는지

## 하지 않는 것
- 목록 전체 라이브 스캔 — 리그당 100회 호출이라 EulerStream 서명 쿼터(분당 5회 익명)를 태운다.
  틱두도 목록에는 라이브 표시가 없다(DOM 확인: LIVE 문자열 0건, @아이디 0건).
- 새 데이터 수집 — 기존 스냅샷으로 충분하다.
