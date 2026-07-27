# context-notes — 사과게임 (Fruit Box)

## 2026-07-28

요청: gamesaien.com 「フルーツボックス」를 Tikke에 넣기. K님 선택 = **자체 구현** + **채팅 좌표 참여 & 선물 개입**.

### 원본을 임베드하지 않고 직접 만든 이유
원본을 스크랩해 확인한 결과 Adobe Animate(CreateJS) 퍼블리시 결과물이었다.

```
<script src=".../createjs-1.0.0.min.js"></script>
<script src=".../fruit_box_a_006_o.js"></script>
AdobeAn.getComposition("7475C6A158E3BF4B8C03C4B79FFD5BA3")
canvas 720×470
```

ゲーム菜園 소유물이고 오픈 라이선스 표기가 없다. 페이지에 구글 애드센스가 3곳 붙어 있어 iframe으로 넣으면 상용 데스크탑 앱이 남의 저작물과 광고를 대신 실어 나르는 꼴이 된다. 게다가 채팅/오버레이 연동이 불가능해 Tikke에 넣는 의미 자체가 없다. 그래서 **룰만** 가져와 새로 구현했다. 합 10을 묶는 퍼즐은 흔한 장르라 룰 자체는 문제되지 않는다.

### 게임 규칙
- 17열 × 10행 = 사과 170개, 값 1~9 무작위
- 좌표는 열 A~Q, 행 1~10. 채팅으로 두 좌표를 보내면 그 직사각형이 선택 범위
- 범위 안 **남은** 사과 합이 정확히 10이면 제거, 점수 = 제거한 개수
- 제한시간 기본 120초, 선물 1회당 기본 5초 추가

파싱 정규식은 `/([A-Qa-q])\s*(10|[1-9])\s*[-~,]?\s*([A-Qa-q])\s*(10|[1-9])/`. `A1 C3` / `a1c3` / `A1-C3` / `A1~C3` 를 모두 받는다. `10|[1-9]` 순서가 중요하다 — `[1-9]|10` 이면 "10"에서 1만 먹고 0이 남는다.

### 왜 매초 브로드캐스트하지 않는가
보드는 170칸이라 상태를 매초 보내면 오버레이/클라우드로 나가는 트래픽이 커진다. 그래서 상태 변화(제거·선물·시작/정지) 때만 보내고, **남은 시간은 오버레이가 스스로 카운트다운**한다.

`endsAt`(절대 epoch ms)과 `serverNow`를 같이 실어 보내고 오버레이가 `skew = serverNow - Date.now()`를 계산해 보정한다. 클라우드 오버레이는 다른 기기에서 열릴 수 있어 시계 차이를 그냥 무시하면 남은 시간이 어긋난다.

보드 자체도 배열이 아니라 **행마다 문자열 1줄**(`"56218917474359495"`, 0=제거)로 압축해 보낸다.

### 선물 처리 — 다이아 규모에 비례시키지 않은 이유
개입 수단이 "시간 추가" 하나뿐이라, 다이아에 비례시키면 큰 선물 하나로 판이 무한정 늘어난다. 여러 명이 여러 번 참여하는 쪽이 방송에 낫다고 보고 **선물 1회당 고정 초**로 했다(`fruitBoxGiftAddSec`, 기본 5).

연타 선물은 `isStreakEnd === false`인 중간 이벤트를 건너뛰고 종료 시점만 집계한다.

기여자는 `giftHelps`에 닉네임별 누적 초로 쌓고 상위 20명만 유지한다. 장시간 방송에서 무한히 늘지 않게 하기 위해서다.

기존 게임 중 **선물 이벤트를 구독하는 건 이 게임이 처음**이다(초성퀴즈·시맨틀·그림퀴즈는 채팅만). 선물 구독 선례는 top-donor-service 뿐이었다.

### streamEnd 자동 정지 없음
초성퀴즈·시맨틀과 같은 판단이다. TikTok "일시중지"도 streamEnd로 오기 때문에 자동으로 멈추면 일시중지 한 번에 게임이 죽는다.

### 배선 (신규 오버레이 풀체인)
| 위치 | 내용 |
|---|---|
| `electron/services/fruitbox-service.ts` | 신규 — 보드/판정/타이머/선물/브로드캐스트 |
| `electron/main/ipc.ts` | `tikke:fruitbox:*` 6개 핸들러 |
| `electron/preload/index.ts` | `fruitBox` 네임스페이스 |
| `electron/services/overlay-server.ts` | `OverlayMessageType`에 `fruit_box` |
| `electron/services/cloud-overlay.ts` | `getUrls()`에 `"사과게임"` |
| `apps/worker/src/durable/OverlayRoom.ts` | `fruit_box`를 초성퀴즈와 같은 스냅샷 복원 분기에 추가 |
| `public/overlays/fruit-box.html` + `apps/worker/public/overlay/fruit-box.html` | 동일 파일 양쪽 배치 |
| `src/pages/FruitBox.tsx` | 호스트 패널 |
| `App.tsx` / `Sidebar.tsx` / `EventOverlay.tsx` | 라우트 · 메뉴 · GAME_PAGES |
| `settings.ts` | `fruitBoxBgOpacity` / `fruitBoxMinRole` / `fruitBoxDurationSec` / `fruitBoxGiftAddSec` |

### 작업 중 실제로 잡은 버그
`cloud-overlay.ts`에 항목을 넣을 때 `node -e` 안에서 백틱 이스케이프가 깨져 템플릿 변수가 통째로 날아갔다.

```
"사과게임":    `/fruit-box?room=`,        ← 잘못 들어감
"사과게임":    `${base}/fruit-box?room=${key}`,   ← 수정
```

타입 체크와 빌드는 둘 다 통과했다. 실행해서 `cloudOverlay.getUrls()`를 실제로 호출해보고서야 드러났다. 메모리에 "cloudUrl 누락이 가장 잦은 함정"으로 적혀 있는 그 부류다. **오버레이를 추가하면 URL을 눈으로 찍어보는 절차를 빼면 안 된다.**

### 검증 결과
실행 중인 앱에 CDP로 붙어 확인했다.

- 시작 → `running:true, cols:17, rows:10, remaining:170, leftSec:120`
- 실제 보드에서 합 10 구간을 찾아 `F1 G1` 투입 → 2개 제거, `cleared:2`, 리더보드 반영
- 전체 판(`A1 Q10`)과 한글 잡문("안녕하세요") → 둘 다 거부, 남은 개수 불변
- 선물 mock 2회 → 120초 → 125초 → 130초, `giftHelps`에 닉네임별 +5초
- 채팅 mock(시청자A, `B1 D1`) → 3개 제거, 리더보드에 시청자A 3점
- 오버레이 `?test=1` 렌더 → 셀 170, 열 헤더 17, 행 헤더 10, 타이머 카운트다운, 리더보드/선물 배지 표시

### 테스트 환경에서 헷갈렸던 것 두 가지 (버그 아님)
1. **오버레이 HTTP가 전부 404** — `electron out/main/index.js`로 언패키지 실행하면 `app.getAppPath()`가 `out/`을 가리켜 `public/overlays`를 못 찾는다. `chat`·`choseong-quiz`도 똑같이 404다. `pnpm dev`나 설치본에서는 정상.
2. **최근 제거 배지가 스크린샷에 안 보임** — `show:false` 히든 창에서는 나중에 삽입된 요소의 CSS 애니메이션이 0% 프레임에 멈춘다(`opacity:0`, `scale(.7)`). 창을 띄우면 `opacity:1`, `transform:none`. 기존 초성퀴즈 `#result`도 같은 `popIn` 패턴이라 실제 브라우저 소스에서는 정상 동작한다.

### 미적용
- 방송인 마우스 드래그 플레이 (채팅 참여형으로 확정). 호스트 좌표 입력창은 시연/테스트용으로만 둠
- 힌트·방해 같은 추가 선물 액션 (지금은 시간 추가 + 기여자 표시)
- 보드에 합 10 조합이 남아 있는지 검사(막힌 판 자동 감지). 지금은 호스트가 "새 판"을 누른다
