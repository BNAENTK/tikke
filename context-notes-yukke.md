# yukke (유튜브판) — 작업 노트

설계 근거는 `context-notes-youtube-edition.md`, 경쟁사 분석은 `context-notes-weflab-webapp.md`.
진행 상황은 `checklist-yukke.md`.

## 결정

- **tikke 모노레포 안에서** 만든다. `apps/desktop` 을 복제하지 않는다.
  복제하면 오버레이 59개와 워커 사본이 두 벌이 되어, 이미 여러 번 겪은
  "desktop↔worker 불일치" 가 통째로 재현된다.
- `platform` 설정 하나로 갈라지고, **빌드 타깃 이름만 yukke**.
- 수집은 **`youtubei.js`(InnerTube)**. 서명(EulerStream)·API 키·로그인 전부 불필요.
  - WEFLAB 은 공식 YouTube Data API 를 쓴다(그쪽 푸터의 API ToS + `youtube.readonly` scope).
    공식 API 도 가능하지만 쿼터가 프로젝트 단위라 증액 심사가 필요하다.
    데스크탑판은 **각 사용자 PC 가 직접 붙으므로** InnerTube 가 더 맞는다 — 쿼터 개념이 없다.

## 실측 (2026-08-13)

`youtubei.js@18.0.0` 으로 **진짜 라이브**에 붙여 확인했다(읽기만, 채팅 전송 없음).

- 한국 라이브 4~5개 **동시 연결** 성공
- 채팅 수신 확인 (78건 → 재실험 40건)
- 시청자 수 `metadata-update` 수신 (620명 / 1,376명 / 1,411명)
- **슈퍼챗·멤버십 실물은 못 잡았다** — 라이브는 언제 올지 모르고,
  리플레이 채팅은 재생 위치 기반이라 `start()` 만으로는 안 흐른다.
  → 금액 파싱은 방어적으로 만들고, 실물 확인은 K 방송에서 한다.

### ⚠ 실측이 잡은 진짜 버그 — 커스텀 이모지가 채널 ID 를 뱉는다

`message.toString()` 을 그대로 쓰면 이렇게 나온다:

```
엄선생님 안녕하세요UCkszU2WH9gy1mb0dV-11UJg/ssIfY7OFG5OykQOpn4CQCw
```

커스텀(채널 멤버) 이모지 run 의 `text` 가 내부 ID 라서다. 그대로 두면
**TTS 가 저 ID 를 읽고 채팅 오버레이에도 찍힌다.**

runs 구조(실측):
```
{ text: "엄선생님 안녕하세요" }
{ text: "UCkszU…/ssIfY", emoji: { emoji_id: "UCkszU…/ssIfY7OFG5OykQOpn4CQCw",
                                  shortcuts: [":person-turqouise-waving:"] } }
```

→ `messageText()` 로 runs 를 직접 순회한다. 유니코드 이모지는 그대로,
커스텀은 `:이름:` 으로, 이름이 없으면 **아예 뺀다**(ID 를 흘리지 않는다).

## 금액 정규화 — 제일 조심한 곳

틱톡 `diamondCount` 는 전 세계 동일한 정수라 그냥 쓰면 됐다.
유튜브 슈퍼챗은 **문자열 + 시청자마다 통화가 다르다**(`₩5,000` / `US$2.00` / `¥500`).
소비자(탑기프트·사운드룰·게임 티켓·CRM)는 전부 정수 비교를 하므로 정규화가 필수다.

`youtube-amount.ts` 의 `parseSuperChatAmount()`:
- 통화 기호 → ISO 코드 (긴 것부터 — `US$` 가 `$` 로 먼저 잡히면 안 된다)
- 숫자만 남기고 **콤마/점 판별**
- 원화 정수(`krw`)로 환산. **통화를 모르면 0** — 틀린 배수보다 누락이 낫다
- 원문(`raw`)·통화(`currency`)는 이벤트에 보존

### ⚠ 테스트가 잡은 버그 — `₩5,000` → 5

처음엔 "콤마와 점 중 뒤에 오는 게 소수점" 규칙만 썼다. 콤마만 있는 `₩5,000` 은
콤마가 뒤라 소수점으로 해석돼 **5** 가 나왔다. 리그 컷 gap 을 전면 오염시킨
`parseInt("5,000")→5` 사고와 **같은 부류**다.

고친 규칙: 둘 다 있으면 뒤가 소수점, **하나만 있으면 그 뒤 자릿수가 딱 3이면 천단위**.
회귀 테스트 19건으로 못 박았다(`scratchpad/amount-test.mjs`).

## 이벤트 매핑 (`youtube-live.ts`)

| 유튜브 아이템 | TikkeEvent |
|---|---|
| `LiveChatTextMessage` | `chat` |
| `LiveChatPaidMessage` / `LiveChatPaidSticker` | `gift` (`diamondCount` = 원화 정수) |
| `LiveChatMembershipItem` / `SponsorshipsGift*` | `subscribe` |
| `UpdateViewershipAction` | `roomUser` |
| 그 외(배너·투표·시스템) | 흘리지 않음 |

슈퍼챗엔 선물 이미지가 없다 → `giftPictureUrl` 없음 + `ytTierColor`(등급 색) 를 실어 보낸다.
오버레이가 색 배지로 폴백해야 한다(아직 미구현).

## 검증

- 금액 파싱 회귀 **19/19**
- **실제 라이브**에 어댑터를 물려 **10/10** (`scratchpad/ytspike/adapter-live-test.mjs`)
  - 이벤트 수신, message 존재, 빈 메시지 없음, id/timestamp, 닉네임·채널ID 채워짐,
    gift diamondCount 정수, 시청자수, **채널ID 누출 없음**
- `pnpm --filter @tikke/desktop typecheck` 통과

## 다음

`checklist-yukke.md` 의 2~5단계 — 경계 정리(`LiveSource`), platform 설정·연결 UI,
기능 게이팅(리그·매치정보·자동좋아요 숨김), 오버레이 색 배지 폴백, yukke 브랜딩 빌드.

## 2차 (플랫폼 분기 완료)

- `live-connect.ts` 가 `platform` 으로 tiklive / youtube-live 를 바꿔 낀다.
  유튜브는 서명·IDC 순회가 없어 경로가 훨씬 짧다.
- 이벤트는 tiklive 와 **같은 입구**(`enqueueEvent`)로 들어간다 → 소비자 20여 개가 그대로 돈다.
- `live-monitor` 에 `checkLiveYoutube()` 분기. 백오프·일시정지 로직은 재사용.
  유튜브는 서명 쿼터가 없어 폴링 비용 걱정이 없다.
- `ping` 이 플랫폼에 맞는 서비스에서 아이디를 읽는다.
  **하트비트도 고쳤다** — 예전 코드는 `tikLiveService.getUsername()` 만 봐서
  유튜브 연결 중에는 presence 가 안 잡히고 온라인 목록에서 빠졌을 것이다.
- 워커가 `X-Tikke-Platform` 을 읽어 알림을 가른다: **🔴 유튜브 연결** / 🟢 틱톡 연결.
  구버전 앱은 헤더를 안 보내므로 자동으로 틱톡으로 처리된다(하위호환).
- 사이드바 게이팅은 `sections` 조립부 **한 곳**에서 건다 → 즐겨찾기·검색·드래그 순서까지 따라온다.
- yukke 는 `electron-builder.yukke.json` 으로 빌드(`pnpm --filter @tikke/desktop dist:yukke`).
  제품명이 "Yukke" 면 부팅 시 `platform` 을 youtube 로 못 박고, userData 도 Electron 이 제품명
  기준으로 나눠 tikke 설정과 안 섞인다.

### 검증 (전부 실행함)
- 금액 회귀 **19/19**
- 유튜브 풀체인 **9/9** — 슈퍼챗 → 어댑터 → 탑기프트 집계 → 오버레이 payload 까지 `tierColor` 도달
- 연결 서비스 **13/14** — 실패 1건은 대상 방송에 30초간 채팅이 없어서(서비스 문제 아님)
- 어댑터 실측 **10/10** — 실제 한국 라이브, 채널ID 누출 없음
- 게이팅 id 검사 통과, 순환 import 없음, 프로덕션 빌드 성공
- desktop·worker typecheck, `check:overlays` 통과

### 아직 안 된 것
- **슈퍼챗·멤버십 실물 미확인** — 금액 파싱은 방어적으로 짰지만 실제 후원으로 검증 필요
- **앱에 통합된 상태로는 미실측** — 단위/서비스 단위로만 확인했다
- 유튜브 전용 화면(멤버십 등급별 기능 등)은 없음. 틱톡 화면을 숨기기만 했다
