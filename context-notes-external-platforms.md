# 결정 메모 — 외부 플랫폼 연동 (유튜브·투네이션·펀네이션)

## 왜 유케 코드를 옮겼나
유케에서 이미 실방송으로 다듬어진 어댑터(재연결·멈춤 감시·중복 거름)가 있다. 새로 짜는 것보다 옮기는 게 안전하다.
원본: `yukke/apps/desktop/electron/services/{youtube,toonation,funnation,funnation-live}.ts` (yukke 1.8.793 기준).

## 들어오는 길 — TikTok 과 같은 파이프라인
모든 외부 이벤트를 TikkeEvent 로 바꿔 `enqueueEvent()` 에 넣는다. 그러면 DB 로그·룰 엔진·사운드·오버레이(로컬+클라우드)·TTS·명령어가
TikTok 이벤트와 똑같이 받는다. 별도 오버레이를 만들지 않았다.

- 채팅 → `type: "chat"` (raw.msgId = 원본 id → 기존 채팅 중복 거름이 그대로 동작)
- 후원 → `type: "gift"`, `giftId: 0`, `giftName: "투네이션 5,000원"` 식, `repeatCount: 1`, `isStreakEnd: true`
- 출처는 `platform` 필드(`youtube`/`toonation`/`funnation`)에 남긴다. TikTok 이벤트는 비어 있다(=tiktok).
- 사용자 id 는 플랫폼 접두를 붙인다(`yt:`, `toonation:`, `fn:`) — TikTok uniqueId 와 섞이지 않게.

## 원화 → 코인 환산
tikke 기능(선물 TTS 최소 코인, TOP GIFT, CRM 누적, 신청곡 티켓, 룰)은 전부 다이아(코인) 기준이다.
후원 금액을 `extKrwPerCoin`(기본 7원 = 코인 1개)으로 나눠 `diamondCount` 에 넣는다.
7원은 유케 기본 환산표(`rates.ts` DEFAULT_RATES: 틱톡 다이아 1개 = 7점, 원화 1원 = 1점)와 같은 값이다.
원본 금액은 `donationAmount`(원)로 따로 남겨 다시 계산할 수 있다.

## 뺀 것 (유케 전용)
- 투네이션 칭호 그림·CDN 확인·디자인 떠오기·칭호 상자 기록(`toonation-title-*`, `toonation-cdn`) — 유케 오버레이 전용
- 유튜브 시청자수 파서 — tikke 에 받는 곳이 없다
- `LiveSource.startViewerPoll` 은 남겨 뒀다(안 쓰지만 원본과 차이를 줄이려고)

## 빌드 함정
- `electron.vite.config.ts` 의 `yukkeStripPlugin` 이 이름이 `youtube-amount` 등인 모듈을 tikke 빌드에서 빈 껍데기로 바꾼다.
  그래서 `youtube-amount.ts` 는 `superchat-amount.ts` 로 이름을 바꿨다. **이 폴더에 YUKKE_MAIN 목록 이름을 쓰지 말 것.**
- `youtubei.js` 는 `new Function("s","return import(s)")` 동적 import 로 불러온다(번들러가 손대지 못하게). tikke 빌드에선 external 이고
  hoisted node_modules 에 있어 설치본에도 들어간다.

## Codex 리뷰 반영 (2026-11-25)
- 후원 `giftId` 를 비운다(0 금지) — TOP GIFT 가 `giftId ?? giftName` 으로 묶어 0 이면 모든 외부 후원이 한 칸에 합쳐졌다.
- 관리자에서 이벤트 id 중복 거름 — 펀네이션 후원은 위젯·라이브 두 소켓으로 같은 id 가 온다(위젯 2초 "연결 중" 구간).
- 유튜브 방송 대기: 늦게 끝난 옛 조회가 새 대기 타이머를 지우지 않게 타이머 일치 확인.
- 투네이션·펀네이션 입력 오류 문구에 입력 원문을 싣지 않는다(키 노출).

## 보안
- 투네이션 알림창 주소(`extToonationUrl`)·펀네이션 위젯 주소(`extFunnationInput`)는 남의 알림을 열 수 있는 키다 → `cloud-sync` EXCLUDE_KEYS 에 넣었다.
- 투네이션 숨은 창은 `toon.at` 밖으로 이동·새 창을 막고 음소거한다(원본 그대로).

## 메뉴 위치 (2026-11-25)
- 처음엔 "연동" 페이지 맨 위에 넣었는데, "연동" 메뉴는 🔒 잠금(권한 계정 전용)이라 일반 사용자는 칸 자체를 못 봤다.
- 잠금 없는 별도 메뉴 `externalplatforms`("유튜브·투네이션 연동", 라이브 섹션 맨 위, `src/pages/ExternalPlatforms.tsx`)로 옮기고 "연동" 페이지에서는 뺐다.
- 유케 쪽 같은 리뷰 반영: 펀네이션 FN-100 오류 문구 입력 원문 제거만 해당. 중복 후원은 유케가 이미 `ledger.has(id)` 로 거르고, giftId·유튜브 대기 타이머는 tikke 관리자에만 있는 코드다.

## 치지직 + 대시보드 연동 칸 (2026-11-26)
- K: "tikke 도 유케처럼 유튜브랑 치지직 연동, 대시보드에서 연동할 수 있게."
- 치지직 어댑터를 유케 `services/chzzk.ts`(1.8.803)에서 `external/chzzk.ts` 로 옮겼다. 로그인·키 없이 익명 READ.
  시청자수 조회(`chzzkViewers`)는 받는 곳이 없어 뺐다. 사용자 id 는 `cz:` 접두.
  파일 이름은 `chzzk.ts` — `chzzk-live` 는 `yukkeStripPlugin` 이 지우는 이름이라 쓰면 안 된다.
- 방송 전에 연결하면 어댑터가 15초마다 다시 찾는다(유튜브의 1분 대기와 같은 효과, 어댑터 자체 기능).
- 대시보드 TikTok 연결 칸 아래에 `ExternalQuickConnect`(유튜브·치지직 카드)를 늘 보이게 넣었다. 같은 카드·상태를 쓰므로
  메뉴 「유튜브·투네이션 연동」과 연결이 공유된다. 투네이션·펀네이션·코인 환산은 그 메뉴에만 있다.
- 실측: 인기 방송 1곳에 15초 붙어 채팅 18건 수신(`platform=chzzk`, `cz:` id). 치즈 후원은 그 15초에 없어 실측 못 함(변환 코드는 유케와 같다).
