# yukke 전용 기능 — 위플랩 격차 채우기

전제: **전부 유튜브(yukke) 전용.** tikke 빌드에는 메뉴도 오버레이 카드도 안 나온다.
`YOUTUBE_ONLY_PAGES` 게이팅 + `platform` 설정으로 가른다.
(반대 방향인 `TIKTOK_ONLY_PAGES` 는 이미 있다.)

## 0. 게이팅 뼈대
- [x] `YOUTUBE_ONLY_PAGES` 추가 + 사이드바 적용
- [x] 오버레이 카드도 플랫폼별로 거르기 (EventOverlay)
- [x] 기계 검사에 방향 둘 다 포함

## 1. 전광판 (작고 눈에 띔)
- [x] `public/overlays/led-board.html` — 후원 메시지를 일정 시간 흘려보냄
- [x] worker 사본 + overlay-server 타입 + cloud-overlay 라벨 + EventOverlay 카드
- [x] 설정: 표시 시간·속도·색·최소 금액

## 2. 엔딩 크레딧
- [x] `public/overlays/ending-credits.html` — 방송 요약 + 순위 롤
- [x] 집계: 후원 순위(탑기프트 재사용) · 채팅 순위 · 시청자 수 최고치
- [x] 필터: 봇·특정 사용자 제외
- [x] 트리거: IPC(`tikke:credits:start`) — **화면 버튼은 아직 없음**

## 3. 시그니처 빙고판
- [x] `public/overlays/bingo.html` — 5×5, 후원 금액대로 칸 뽑기
- [x] 자동/수동 선택, 빙고 판정·연출

## 4. 스코어보드
- [x] `public/overlays/scoreboard.html` — 팀명·점수·타이머·세트
- [x] 국기 이미지·카운트업/다운·세트 표시 (프리셋 UI 는 아직 없음)

## 5. 위플챗형 아바타 채팅 (제일 큼)
- [x] `public/overlays/avatar-chat.html` — 시청자별 아바타, 말풍선
- [x] 명령어: 이동·감정·경주
- [x] 미니게임: OX퀴즈 · 경주 · 배틀로얄 · 똥피하기
- [x] 등급 표시(멤버십·슈퍼챗)

## 6. 인프라성 (후순위)
- [x] 리모컨 — `apps/web/remote.html`. 룸키로 워커 broadcast 직접 호출(앱 없이도 동작)
- [x] 계정 공유 — 취소 가능한 초대 토큰. 매니저는 룸 키를 모른다
- [ ] 멀티플랫폼 통합 채팅 — 유튜브 외 플랫폼 어댑터가 있어야 의미
- [ ] 알리미(홍보 게시판) — 서버 기능, 범위 큼

## 검증 (매 기능마다)
- [ ] `pnpm --filter @tikke/desktop typecheck`
- [ ] `pnpm check:overlays` (desktop↔worker 동일 + postMessage 핸들러 + 클라우드 전송)
- [ ] 브라우저 실측 `?test=1`
- [ ] tikke 빌드에서 안 보이는지 확인
