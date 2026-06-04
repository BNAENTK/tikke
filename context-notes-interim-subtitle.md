# Context Notes — 번역 자막 interim 미리보기

## 왜 이 작업만 하나 (다른 건 왜 버렸나)
분석앱 분석 결과 tikke `translation.html`이 이미 동등 이상. 분석앱은 캐시/큐/MyMemory 폴백조차 없음.
실제 차이는 3개뿐이고 그중 가치 있는 건 interim 하나.
- A interim: 채택. 말하는 중 표시 = 체감 UX.
- B STT 입력 언어: 버림. tikke `recog.lang='ko-KR'` 하드코딩이지만 사용자 한국어 방송이라 무의미.
- C 볼륨 점: 버림. 사소.

## 핵심 설계 이유
- **interim도 번역함 (1차 "…"에서 변경, 2026-06-04)**: 사용자 피드백 — 번역칸이 "…"만 뜨고 텍스트 안 나옴. 실시간 번역 텍스트 원함.
  - **throttle 250ms 방식 (2차, 2026-06-04)**: debounce는 "말 멈출 때만" 채워져 뚝뚝 끊김. 사용자가 흐르는 실시간 원함 → throttle로 전환. 250ms마다 한 틱, 매 틱 최신 누적 원문만 번역(`interimPending`). 말하는 내내 갱신. 호출 상한 = 언어×4/초.
  - **별로면 debounce 복구**: `scheduleInterimTranslate`를 `clearTimeout(timer); timer=setTimeout(()=>doInterimTranslate(text),350)` 형태로 되돌리면 됨(멈출 때만 번역). git에 1차 버전 있음.
  - 공통 rate limit 회피: `interimSeq`로 최신 요청만 반영(stale 응답 폐기).
  - 도착한 번역은 `interimTrans[lang]`에 누적 → `renderInterim` 재호출로 해당 칸 텍스트 교체. 아직 안 온 칸은 "…" 유지.
  - 원문 바뀌면 `interimTrans` 초기화(이전 문장 번역 폐기).
- **interim→확정 카드 승격 (3차, 2026-06-04)**: 확정 시 interim 카드 삭제+새 카드 생성하면 사라졌다 튀어나옴(뚝뚝). → 같은 DOM 재사용해 승격.
  - `releaseInterim()`: DOM 남기고 추적(interimCard/seq/timer/pending)만 끊음. `clearInterim()`: DOM도 제거 후 releaseInterim.
  - onresult final: `promote=interimCard; releaseInterim(); onRecognized(t, promote)`. 번역 await 동안 promote 카드는 0.6 투명+interim 내용 유지.
  - `render(payload, reuseEl)`: reuseEl이 stack에 있으면 그 카드 재사용(opacity 1, innerHTML 교체, 위치 유지). 신규는 slideUp+y stagger, 승격은 opacity-only fade(위치 안 움직임).
  - promote 카드가 await 중 evict/fade되면 `reuseEl.parentNode!==stack` → 신규 생성 fallback.
- **단일 카드 재사용 이유**: interim을 append하면 스택 폭증. 하나 만들어 innerHTML 교체.
- **clear/final에서 interimSeq++ 필요한 이유**: pending interim 번역 응답이 final 카드 위에 덮어쓰는 것 방지. clearInterim이 seq 올리고 타이머 클리어.
- **clear 이벤트에서 interimCard=null 필요한 이유**: clear는 모든 카드 fade 제거. interimCard 참조는 남아서 detached node 갱신 버그. null로 끊음.

## 파일 동기화
- desktop/worker translation.html은 byte-identical. diff로 검증함. 같은 수정 양쪽 적용.
- out/renderer, release/win-unpacked 사본은 빌드 산출물 — 손대지 않음 (재생성됨).
- apps/web/guide/translation.html은 가이드용 — 범위 밖.

## 검증 방법
- 빌드 불필요 (순수 HTML). Chrome 창 또는 preview URL로 육안.
- autostart=1 Chrome 창에서 말하면서 원문 실시간 뜨는지 + final에 번역 채워지는지.
