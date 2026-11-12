# 시그니처 룰렛 — 컨텍스트 노트

## 요구사항 (2026-11-12)
- 등록한 시그니처 배너들이 원을 그리며 겹쳐 있다.
- 특정 선물이 오면 휘리릭 돌고, 멈춘(당첨) 시그 배너의 음원이 재생된다.

## 설계 결정
- **새 오버레이 `sig-roulette`** — 기존 원형 룰렛(`roulette-circular`)은 색 조각+글자 휠이라 배너 이미지·음원 구조와 안 맞아 따로 만들었다.
- **배치**: 배너는 똑바로 선 채 가로로 긴 타원 궤도(RX 400 / RY 195, 설계 좌표 1200×800)를 돈다(관람차식). 가로 타원은 사용자 지시(2026-11-12). 12시에 가까울수록 크고 앞(z-index)에 와서 서로 겹친다. 12시 화살표에 멈춘 배너가 당첨.
- **파일 저장**: `userData/sig-roulette/`에 복사, 목록은 settings `sigRouletteItems` JSON `[{id,name,image,audio,weight}]` (선물 영상 `giftVideoFiles`와 같은 방식). 서비스 = `electron/services/sig-roulette.ts`.
- **설정 동기화를 룸(DO)에 안 태움** — 오버레이가 `http://localhost:18181/sig-roulette/config`를 직접 fetch 하고 파일은 `/media/sig-roulette/<file>`로 읽는다. 클라우드 주소(https)여도 localhost 는 혼합 콘텐츠 예외(선물 영상·신청곡 보고와 같은 전제). 그래서 `SYNC_TYPES`/`SYNC_ALWAYS`/`onClientConnect` 수정이 없다. `sig-roulette-config` 메시지는 "다시 읽어라" 신호일 뿐 내용이 없다.
- **당첨 추첨은 앱(렌더러)에서** — `src/lib/sigRoulette.ts` `buildSigSpin`이 가중치로 뽑아 `{type:'sig-roulette', selectedId, spinDuration}` 전송. 선물 트리거는 기존 룰렛과 같은 자리(`useTimerEngine`)에 붙였다. 설정 6초 주기 로드.
- **음원은 오버레이에서 재생** — 멈추는 순간과 맞추기 위해. TTLS 에서 브라우저 소스 소리를 켜야 들린다. 음원 없는 시그는 짧은 팡파르.
- **연속 선물**: 도는 중·당첨 연출 중에 온 스핀은 오버레이가 큐(최대 20)에 쌓아 차례로 돌린다.
- **재생 락 고착 방지**: `playSignature`는 ended/error/play() 거부/길이 기반 감시 타이머(최대 90초) 중 무엇으로든 한 번은 끝난다.

## 주의
- TTLS 와 Tikke 가 같은 PC 라는 전제(다른 PC 에서 클라우드 주소를 열면 배너가 안 뜬다).
- 설정 화면에 배너 썸네일 없음 — 렌더러 CSP `img-src`가 `http://localhost`를 막는다. 미리보기 iframe 으로 확인.
- 콤보 선물은 이벤트마다 스핀이 쌓인다(기존 룰렛과 동일 동작).
