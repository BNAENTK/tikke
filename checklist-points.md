# 통합 포인트 — 투네이션 · 계좌 입금 · 슈퍼챗  (**yukke 전용**)

⚠ **tikke 는 건드리지 않는다.** 화면·오버레이 카드 모두 yukke 빌드에서만 보인다.
tikke 사용자에게는 기본값(집계 꺼짐·URL 없음·토큰 없음)이라 동작도 그대로다.

후원이 어디서 오든 **하나의 포인트**로 합쳐 게이지에 띄운다.
음원 자동재생은 세 소스 전부 기존 사운드 규칙을 그대로 탄다(따로 만들지 않는다).

## 0. 전제

- 세 소스를 전부 `TikkeEvent`(`type:"gift"`)로 바꿔 같은 입구(`enqueueEvent`)에 넣는다.
  그러면 사운드 규칙·TTS·오버레이가 소스를 몰라도 돈다. 유튜브·치지직·SOOP 붙일 때 쓴 방식과 같다.
- 소스 구분은 이벤트의 `ytPlatform`(`toonation` / `deposit` / 틱톡은 기존)으로 한다.

## 0-1. yukke 게이팅
- [x] `YOUTUBE_ONLY_PAGES` 에 `points` 추가 (사이드바)
- [x] 오버레이 카드 `youtubeOnly: true`
- [x] 게이팅 로직 직접 검사 7/7 — tikke 숨김 / yukke 보임, 기존 게이팅 회귀 없음

## 1. 투네이션 시그니처
- [x] `toonation-live.ts` — 히든 BrowserWindow 로 알림창 URL 을 띄우고 WS 프레임을 가로챈다
  - 확인됨: 알림창은 `wss://ws.toon.at` 을 쓴다(`host.js`). 위젯 키가 URL 에 있어 인증을 따로 뚫을 필요 없다
  - [x] 프레임 원문을 남기는 디버그 스위치(`onRaw`) — 스키마 확정 전까지 필요
  - [x] 금액·닉네임·메시지 방어적 파싱 (콤마 절사 함정 주의)
  - [x] 시그니처 여부 판별(추정 — 실물 확인 전)
- [x] 설정: 알림창 URL
- [x] IPC connect/disconnect/status
- [ ] **K 알림창 URL 로 실측** ← 스키마 확정은 이거 없이는 못 한다

## 2. 계좌 입금 (폰)
- [x] 오버레이 HTTP 서버(18181)에 `POST /ingest/deposit` 추가
  - [x] 공유 토큰 검사 (같은 와이파이라도 아무나 쏘면 안 된다)
  - [x] 금액 파싱 — `5,000원` 콤마 절사 방지
  - [x] **원문 알림 텍스트는 저장·전송하지 않는다** (은행 알림은 민감정보)
- [x] 설정: 수신 토큰
- [x] MacroDroid/Tasker 설정법 안내 (앱 안 화면)
- [x] 아이폰은 불가 — 안내에 명시

## 3. 후원 음원 자동재생
- [x] 이미 있다 — 사운드 규칙 + 선물 브라우저 사운드 탭.
      세 소스가 전부 `type:"gift"` 로 들어와 기존 규칙이 그대로 걸린다. 따로 만들지 않았다
- [x] **유튜브 슈퍼챗 단위 버그 수정** — `diamondCount` 에 원화가 들어오는데 플랫폼 표식이
      없어 다이아로 착각, 포인트가 100배로 잡혔다. `ytPlatform:"youtube"` 추가로 해결

## 4. 통합 포인트 게이지 오버레이
- [x] `points-service.ts` — 환산·팀 배정·누적
  - [x] 환산 비율 설정 (다이아 1개 = ?p, 1원 = ?p)
  - [x] 팀 배정 3가지 **전부 지원**(K 가 아직 안 정함 → 설정으로 뺀다)
    - 소스별 고정 / 후원자 수동 배정 / 후원 메시지 태그(`!A`)
  - [x] 모드: 토탈 · 1vs1 · 2vs2 (팀 수 2~4)
  - [x] 리셋
- [x] `point-gauge.html` (desktop + worker 양쪽)
- [x] 풀체인 6단계 — OverlayMessageType / SYNC_TYPES(ipc + OverlayRoom) / cloud-overlay 라벨 / EventOverlay 카드
- [x] 설정 UI

## 검증
- [x] `pnpm --filter @tikke/desktop typecheck`
- [x] `pnpm --filter @tikke/worker typecheck`
- [x] `pnpm check:overlays`
- [x] 오버레이 `?test=1` 실측 — 2줄 렌더, 게이지 폭 72%/88% 정확, 높이 0 없음
- [x] 순수 로직 36건 (환산·팀배정·콤마·유튜브 단위)
- [x] 게이팅 7건
- [x] 입금 엔드포인트 실제 POST — 5,000원→5000 파싱, 토큰없음/틀림 403, 금액0 400, GET 405,
      전 구간(HTTP→이벤트→포인트→오버레이 WS) 3건 수신 확인
- [ ] 투네이션 실측 — **K 알림창 URL 필요**

## 배포 (완료)
- [x] `yukke-v1.0.1` — 통합 포인트 + 브랜드 수정
- [x] `yukke-v1.0.2` — Tikke 와 userData 분리 (별도 앱)
- [x] tikke 태그는 올리지 않았다 (`v1.8.319` 는 내 작업 이전 커밋)
- 배포본 확인: 자산 갱신 18:19 = 1.0.2 실행 구간(18:14~18:22) 안
