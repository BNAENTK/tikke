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

## 통합 채팅 — 치지직·SOOP 리버스 (2026-08-13)

둘 다 로그인·API 키·서명이 필요 없다. 유튜브·트위치와 같은 입구(`enqueueEvent`)로 넣어
오버레이·TTS·사운드룰이 플랫폼을 몰라도 그대로 돈다. 이벤트에 `ytPlatform` 표식만 붙인다.

### 치지직 (`chzzk-live.ts`)

공개 API 세 번 → WebSocket. 전부 인증 없이 열려 있다.

```
GET api.chzzk.naver.com/service/v2/channels/{채널id}/live-detail
    → content.chatChannelId, content.status ("OPEN" 이어야 방송 중)
GET comm-api.game.naver.com/nng_main/v1/chats/access-token?channelId={chatChannelId}&chatType=STREAMING
    → content.accessToken (64자)
WSS kr-ss1.chat.naver.com/chat   (Origin: https://chzzk.naver.com 필요)
```

명령 번호: 100 접속(보냄) / 10100 접속성공 / 93101 채팅 / 93102 후원 / 0 PING → 10000 PONG.
**PING 에 답하지 않으면 서버가 끊는다.**

함정 — `profile`/`extras` 는 객체가 아니라 **JSON 문자열**이다. 익명 후원은 `profile` 이
`null` 이라 `JSON.parse` 가 터진다. 둘 다 try/catch 로 감싸고 닉네임은 "익명" 으로 떨어뜨린다.
채널 id 는 32자 hex. 후원 단위 "치즈" 는 원화와 1:1 이라 `diamondCount` 에 그대로 넣는다.

### SOOP (`soop-live.ts`)

문서도 쓸 만한 라이브러리도 없어 전부 실측으로 맞췄다.

```
POST live.sooplive.co.kr/afreeca/player_live_api.php?bjid={bid}
     bid, type=live, player_type=html5, mode=landing, from_api=0, stream_type=common
     → CHANNEL.RESULT=1, CHDOMAIN, CHPT, CHATNO
WSS  wss://{CHDOMAIN}:{CHPT+1}/Websocket/{bid}   서브프로토콜 ["chat"], Origin: https://play.sooplive.co.kr
```

패킷 = `ESC(\x1b\t)` + 명령 4자리 + **본문 바이트수** 6자리 + `"00"` + 본문.
본문은 `\x0c` 로 감싸고 필드도 `\x0c` 로 나눈다.

**막혔던 지점** — 로그인 본문을 `["", "16"]` 로 보내면 서버가
`프로토콜 정의와 맞지 않는 패킷이 도착했습니다` 로 거부한다. 빈 필드가 **하나 더** 필요하다:
`["", "", "16"]`. 이거 하나 때문에 오래 막혔다. 로그인 응답(0001)을 받은 뒤
`0002` 로 `[CHATNO, "", "0", ...]` 를 보내야 채팅이 흐른다.

길이 칸은 글자 수가 아니라 **UTF-8 바이트 수**다. 한글이 섞이면 값이 달라진다.

명령 번호(실측): 0005 채팅 / 0018 별풍선 / 0087 애드벌룬 / 0004·0127 하트비트(초당 여러 번, 버림).
0012·0013·0054·0090·0094·0104·0109·0110 은 용도 미상이라 안 쓴다.

필드 자리(실측 프레임으로 확정):
- 0005 채팅 — 1=메시지, 2=아이디, 6=닉네임
- 0018 별풍선 — 1=**BJ 아이디**, 2=후원자 아이디, 3=후원자 닉, 4=개수. (표본 3건 일치)
  1번을 후원자로 착각하면 BJ 가 자기한테 후원한 것처럼 나온다.
- 0087 애드벌룬 — 3=후원자 아이디, 4=닉, 5="애드벌룬 N개 선물!".
  개수 칸이 따로 있지만 표본이 한 건뿐이라 문구에서 뽑는 쪽이 안전하다.

별풍선 1개 = 100원. 애드벌룬 단가는 확인 못 해 같은 100원으로 뒀다.

### 실측 결과

| | 단위 | 실제 방송 |
|---|---|---|
| 치지직 | 13/13 | 채팅 149건 |
| SOOP | 19/19 + 선물 프레임 14/14 | 채팅 45건 |

선물은 실제 프레임을 잡아 그대로 넣어 검증했다(치지직 후원 프레임은 못 잡았다 —
변환이 필드명 기준이라 자리 이동에는 안 깨지지만 실물 확인은 안 된 상태다).

### 마무리에서 걸러낸 두 가지

**채팅에 플랫폼 표식이 없었다.** 오버레이 `platformOf` 는 `ytPlatform` 을 제일 먼저 보는데
어댑터들은 **선물에만** 붙이고 채팅은 `raw.platform` 폴백에 기대고 있었다. `?test=1` 샘플은
`ytPlatform` 을 넣고 있어서 테스트가 통과해도 실물 경로를 증명하지 못했다. 세 어댑터
(치지직·SOOP·**트위치**) 채팅 모두에 `ytPlatform` 을 붙였다 — 트위치도 같은 구멍이었다.
검증은 어댑터가 만든 **실물 이벤트**를 오버레이에 넣어서 했다: 5건 전부 제 배지로 그려지고
유튜브로 잘못 찍힌 행 0.

**SOOP 핑을 뺐다.** 형식이 확인 안 된 `0000` 패킷을 60초마다 보내고 있었는데, 서버가
거부하면 15초 재연결에 가려져 "가끔 끊긴다"로 보인다. 관찰 결과 핑 없이도 240초 동안
멀쩡했고, 핑을 뺀 뒤 100초 실측에서 60초 이후에도 334건을 받았다. 안 보내는 쪽이 맞다.

익명 후원은 `userId` 가 `"anon"` 으로 떨어진다 — 빈 값이면 탑기프트/CRM 집계 키가 깨진다.

## 앱에 실제로 띄워 보고 잡은 것 (2026-08-14)

단위·실측이 다 통과해도 **앱 안에서는 안 돌 수 있다**. 빌드해서 띄워 보니 두 건이 나왔다.

### 1. 앱이 아예 안 떴다 — `youtubei.js` 는 ESM

```
Error [ERR_REQUIRE_ESM]: require() of ES Module youtubei.js/dist/src/platform/node.js
App threw an error during load
```

`externalizeDepsPlugin()` 이 모든 의존성을 external 로 두는데, main 번들은 CJS 라
ESM 패키지를 `require` 로 부르면 로드 자체가 실패한다. **앱이 시작조차 못 한다.**
`exclude: ["youtubei.js"]` 로 번들에 넣어 해결했다.

배포된 `v1.8.317` 에는 `youtube-live.ts` 가 없어 무사하다 — 이번 yukke 작업에서 들어온 문제고,
이대로 배포했으면 실행 안 되는 앱이 나갔다. **타입체크로는 절대 안 잡힌다.**

### 2. 유령 소켓 — 같은 채팅이 두 번, 선물이 이중 집계

증상: sink 로그에 같은 메시지가 2·4·6번 찍혔다. 채팅은 `enqueueEvent` 의 dedup 에 가려지지만
**선물은 dedup 이 없어 그대로 두 배로 집계된다.**

원인 두 가지.
- `open()` 이 `await resolve...` 중일 때 `disconnect()`/`connect()` 가 끼어들면,
  뒤늦게 깨어난 `open()` 이 소켓을 또 만든다 → 연결 세대(`gen`) 를 캡처해 버린다.
- 진짜 원인은 이쪽이었다: 옛 소켓의 `close` 가 재연결 **직후에** 도착하면 그때 `closing` 은
  이미 `false` 라 재시도가 걸린다. 그 재시도는 **같은 세대**라 세대 검사에 안 걸리고
  15초 뒤 두 번째 소켓을 만든다 → `close` 핸들러에서 `this.ws !== ws` 면 그냥 빠진다.
  새 소켓을 만들기 전에 남은 소켓을 닫는 것도 같이 넣었다.

판별법: 같은 `userId|message` 가 **1.5초 안에** 두 번 오면 소켓이 둘이다(사람이 반복한 건
간격이 벌어진다). 소켓마다 번호를 붙여 확인했더니 3번과 4번이 동시에 살아 있었다.

### 앱 통합 실측 (최종)

렌더러 `events.onEvent` 로 25초 관찰 — 312건 수신, 치지직 채팅 60, SOOP 채팅 142 + 선물 108,
끊은 뒤 추가 수신 0. 선물 108건은 오탐이 아니라 원본 `0018` 이 25초에 29건 오는 바쁜 방송이었다
(원본 패킷과 대조 확인).

**함정** — 오버레이 WS(18182)로 검증하려다 한참 헤맸다. 설치된 Tikke 가 포트를 잡고 있어
테스트 인스턴스는 `EADDRINUSE` 로 바인드에 실패하고, 내 클라이언트는 **설치 앱**에 붙어 있었다.
테스트 인스턴스는 `--user-data-dir` 을 따로 주고, 검증은 포트를 안 타는 렌더러 쪽으로 하는 게 맞다.

## Tikke 와 Yukke 가 사실은 같은 앱이었다 (2026-08-15)

K 확인 요청: "tikke 앱 안에 유케를 넣어둔 거 아니지?" — **부분적으로 맞았다.**

설치본의 `package.json` 에 `productName` 이 없어 `app.getName()` 이 **둘 다 `@tikke/desktop`** 이었다.
(설치된 Tikke 의 asar 를 직접 열어 확인. `app-update.yml` 의
`updaterCacheDirName: '@tikkedesktop-updater'` 도 같은 이름에서 나온 값이다.)

Electron 의 `userData` 는 `%APPDATA%\<app.getName()>` 이다. 이름이 같으면 —

- **설정·DB·로그인 세션을 공유**한다. `platform` 설정이 하나라 서로 덮어쓴다
- `requestSingleInstanceLock()` 이 userData 기준이라 **둘을 동시에 못 켠다**.
  나중에 켠 쪽이 즉시 종료된다(검은 화면처럼 보임)
- 업데이터 캐시도 같은 폴더를 쓴다

`appId`·`productName`·설치 경로는 이미 갈려 있었지만 그건 **설치 정보**일 뿐,
실행 중 앱 정체성과는 무관하다. 앞서 `app.getName()==="yukke"` 판별이 안 먹던 것도 같은 뿌리다.

### 고친 방법

`electron-builder.yukke.json` 에 `extraMetadata` 를 넣어 패키징된 package.json 을 덮어쓴다.

```json
"extraMetadata": { "name": "yukke-desktop", "productName": "Yukke" }
```

**tikke 쪽은 건드리지 않았다.** tikke 에 `productName` 을 넣으면 userData 경로가
`@tikke\desktop` → `Tikke` 로 바뀌어 **기존 사용자 설정이 전부 날아간다.**

주의 — `"//extraMetadata"` 같은 주석 키를 루트에 두면 electron-builder 스키마 검증이 거부한다.

### 실측

패키징(`--dir`)해서 산출물을 직접 확인했다.
```
package.json  name yukke-desktop / productName Yukke
app.getName() Yukke        →  userData %APPDATA%\Yukke
실행 파일      Yukke.exe
띄워서 확인    getBrand {name:"Yukke", downloadUrl:.../Yukke-Setup.exe}, 창 제목 Yukke
폴더          %APPDATA%\Yukke 새로 생성 / %APPDATA%\@tikke\desktop 그대로
동시 실행      Yukke + 다른 userData 인스턴스 둘 다 살아 있음(락 분리 확인)
```

**여파** — 기존 Yukke 설치본(v1.8.318/319)은 tikke 폴더를 쓰고 있었다.
이 버전부터 Yukke 는 자기 폴더를 쓰므로 **설정이 빈 상태로 시작한다.** 다시 넣어야 한다.

## 저장소를 왜 안 나눴나 (2026-08-15)

K 질문: "저장소를 나누는 게 낫지?"

숫자로 보면 안 나누는 쪽이다.
```
전체       180파일 / 59,200줄
yukke 전용  10파일 /  2,114줄  (3.6%)
```
96%가 공유다 — TTS, 오버레이 서버, 사운드 규칙, 클라우드 릴레이, 업데이터, 인증, DB, 게임.

버그가 나온 자리를 보면 더 분명하다. 이번 세션에서 실제로 터진 것들
(`youtubei.js` ESM 로드 실패, userData 충돌, 유령 소켓, 채팅 `ytPlatform` 누락)은
**전부 공유 층**이었다. 나눴으면 같은 수정을 두 번 해야 했다.
특히 `ytPlatform` 은 치지직을 고치다가 **트위치도 같은 구멍**인 걸 발견해 같이 잡았다 —
저장소가 갈렸으면 못 잡았다.

나누는 게 맞아지는 조건: yukke 가 구조적으로 달라질 때, 다른 사람이 맡을 때,
따로 팔거나 넘길 때. 지금은 아니다.

대신 한 저장소의 **유일한 실제 위험**(실수로 tikke 에 기능이 새는 것)을 기계로 막았다.

### `pnpm check:gating`

`scripts/check-gating.mjs`. `pnpm typecheck` 에 물려 있어 따로 안 돌려도 걸린다.

검사 항목.
1. 사이드바 화면이 전부 분류돼 있나 (yukke/tikke/공통) — **분류 안 한 새 화면이 실패 사유**
2. 분류가 `YOUTUBE_ONLY_PAGES`/`TIKTOK_ONLY_PAGES` 와 일치하나 (양방향, 실재하지 않는 id 도 잡음)
3. yukke 전용 오버레이 카드에 `youtubeOnly: true` 가 있나
4. yukke 전용 기능의 기본값이 꺼짐인가 (tikke 로 동작이 새는지)
5. 두 앱 정체성이 갈려 있나 (`extraMetadata`, `appId`, 발행 저장소).
   tikke `package.json` 에 `productName` 이 생기는 것도 막는다 — 기존 사용자 설정 경로가 바뀐다

검사가 실제로 잡는지 **일부러 5가지를 깨뜨려 확인**했다. 전부 잡혔고 원복 후 통과.
(검사를 만들어 놓고 안 잡히는 경우가 있어서 이 확인은 생략하면 안 된다.)

함정 — 윈도우 체크아웃은 CRLF 라 줄바꿈으로 자르는 검사가 조용히 빗나간다.
처음에 오버레이 카드가 하나도 안 잡혔다. 읽을 때 CR 을 지우고 시작한다.

## tikke 빌드에서 yukke 코드를 통째로 뺐다 (2026-08-16)

K: "yukke 는 tikke 와 별개 앱이라고 했는데 왜 tikke 앱 안에 yukke 기능이 포함돼 있어?"

맞는 지적이었다. 그동안은 **화면만 숨겼고 코드는 그대로 들어갔다.**
설치 파일·앱 이름·설정 폴더는 갈렸지만 tikke 설치 파일 안에 유튜브·트위치·치지직·
SOOP·투네이션·포인트 코드가 전부 있었다.

### 방법

`APP_BRAND` 가 Yukke 가 아니면 빌드에서 yukke 모듈을 빈 껍데기로 바꿔친다.

- main: youtube-live / youtube-amount / twitch-live / chzzk-live / soop-live /
  toonation-live / points-service / session-summary → `electron/services/__yukke-excluded.ts`
- renderer: YukkeStudio / YukkeGuide / PointsSettings → `src/pages/__yukke-excluded.tsx`
- 오버레이 HTML 7종은 electron-builder `files` 에서 제외
- `youtubei.js` 도 yukke 빌드에서만 번들에 넣는다

**함정** — `resolve.alias` 는 **import 로 적은 문자열**을 본다. 절대경로를 키로 주면
안 먹는다(`../services/chzzk-live` 처럼 상대경로로 적혀 있다). 처음에 이걸로 한 번
헛돌았다(빌드는 되는데 코드가 그대로 남아 있었다). `resolveId` 플러그인으로 바꿔 해결.

껍데기는 **쓰이는 이름을 전부** 같은 모양으로 내보낸다 — 호출부를 안 고쳐도 되고,
타입체크는 원본을 보므로 타입도 안 깨진다.

### 실측

| | tikke 빌드 | yukke 빌드 |
|---|---|---|
| main 크기 | 2,877KB | 4,122KB |
| kr-ss1.chat.naver.com (치지직) | 없음 | 있음 |
| irc-ws.chat.twitch.tv | 없음 | 있음 |
| sooplive.co.kr | 없음 | 있음 |
| youtubei | 없음 | 있음 |
| YUKKE 사용법 화면 | 없음 | 있음 |

둘 다 띄워서 확인했다 — tikke 는 부팅 오류 없이 platform=tiktok, yukke 는 platform=youtube
에 포인트 환산이 그대로 살아 있다.

**남은 것** — 사이드바 라벨("yukke 스튜디오" 등)과 IPC 핸들러 안내 문구는 문자열로 남는다.
기능이 아니라 글자라 그대로 뒀다. 화면 게이팅도 같이 유지한다(두 겹).

## platform 이 클라우드 동기화를 타고 있었다

같은 날 K 가 "tikke 를 업데이트했는데 yukke 스튜디오·사용법이 보인다" 고 했다.

`cloud-sync.ts` 의 `EXCLUDE_KEYS` 에 `platform` 이 없었다. Yukke 를 켜면
`platform=youtube` 가 계정 클라우드로 올라가고, Tikke 가 그걸 받아 유튜브 모드로 뜬다.
**userData 를 나눠도 클라우드를 통해 다시 오염되는 경로다.**

- `platform` + yukke 전용 설정(투네이션 주소·입금 토큰·포인트 설정·트위치/치지직/SOOP 채널)
  을 동기화에서 제외
- 제품이 `platform` 을 **양방향으로** 못 박는다. 전엔 Yukke 만 박아서 반대쪽이
  오염된 값을 그대로 썼다

확인 시점의 설치 Tikke(v1.8.324)는 platform=tiktok 이라 실제로는 안 보이는 상태였다.
K 가 본 건 동기화가 값을 덮기 전 시점으로 보인다.
