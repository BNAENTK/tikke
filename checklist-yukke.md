# yukke (유튜브판) — 체크리스트

배경·결정은 `context-notes-yukke.md`. 설계 근거는 `context-notes-youtube-edition.md`.

원칙: **tikke 모노레포 안에서** 만든다. `apps/desktop` 을 복제하지 않는다.
`platform` 설정 하나로 갈라지고, 빌드 타깃 이름만 yukke.

## 0. 실측 (완료)
- [x] `youtubei.js` 로 실제 라이브 붙어 채팅 수신 확인 (4개 방송 동시, 78건)
- [x] 시청자 수 `metadata-update` 수신 확인
- [ ] 슈퍼챗/멤버십 **실물** 확인 — 미확보. K 방송에서 확인 필요

## 1. 어댑터 (핵심)
- [x] `youtubei.js` 의존성 추가 (`apps/desktop`)
- [x] `electron/services/youtube-live.ts` — `chat-update` → `TikkeEvent`
  - [x] `LiveChatTextMessage` → `chat`
  - [x] `LiveChatPaidMessage` / `LiveChatPaidSticker` → `gift`
  - [x] `LiveChatMembershipItem` / `SponsorshipsGiftPurchase` → `subscribe`
  - [x] `UpdateViewershipAction` → `roomUser`
  - [x] `end` → `streamEnd`
- [x] 금액 정규화 `parseSuperChatAmount()` — **콤마·통화기호 방어**
  - [x] 단위 테스트 먼저 (₩5,000 / US$2.00 / ¥500 / €1.50 / 1,234,567)
- [x] 채널/URL/핸들 → 라이브 videoId 해석
- [ ] 재연결·오프라인 처리 — **안 함**. `live-monitor` 는 틱톡 `fetchIsLive` 기반이라 유튜브에선 자동 재연결이 안 돈다

## 2. 경계 정리
- [~] `LiveSource` 인터페이스 — 별도 인터페이스 대신 `live-connect.ts` 분기로 처리(같은 효과, 더 적은 변경)
- [x] `live-connect.ts` 가 platform 에 따라 tiklive / youtube-live 선택
- [ ] ping 의 `platform` 필드 — **안 함**. 접속 알림에서 틱톡/유튜브가 구분 안 됨

## 3. 설정·UI
- [x] `platform: "tiktok" | "youtube"` 설정 키
- [x] 연결 화면 문구·placeholder 분기
- [x] 사이드바 게이팅 — 리그/매치정보/자동좋아요 숨김
- [x] 게이팅 누락 기계 검사

## 4. 오버레이
- [x] 선물 이미지 없을 때 금액 티어 배지 폴백
- [x] 탑기프트가 슈퍼챗 금액으로 동작하는지 확인

## 5. 브랜딩
- [x] 빌드 타깃 yukke (제품명·아이콘·설치 경로·userData 분리)
- [ ] 접속 알림에 platform 구분

## 검증
- [x] `pnpm --filter @tikke/desktop typecheck`
- [x] `pnpm check:overlays`
- [~] 실제 유튜브 라이브 실측 — 어댑터·연결 서비스 단위로는 했음(10/10, 13/1). **앱에 통합된 상태로는 미실측**
- [ ] 배포는 K 가 "배포해" 할 때만
