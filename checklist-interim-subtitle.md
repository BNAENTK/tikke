# 번역 자막 interim 실시간 미리보기 (작업 A)

분석앱(tiktok-live-connector-react)에서 가져온 유일한 실가치 기능. 말하는 중 자막 실시간 표시.

## 배경
- tikke 번역 STT는 `translation.html`에서 동작 (Chrome 창 webkitSpeechRecognition)
- 현재 `interimResults=false` → 문장 끝나야 자막 표시
- 목표: `interimResults=true` → 말하는 중 원문 실시간 표시, 번역칸은 "…" 플레이스홀더

## 설계 결정
- interim은 **번역 안 함** (gtx/MyMemory rate limit 회피). 원문만 실시간 + 번역칸 "…"
- interim 카드는 **단일 재사용** 카드. 새 단어마다 교체(append 스택 X)
- final 도착 → interim 카드 제거 → 기존 `onRecognized()` 그대로 (번역+카드 append)
- interim 카드는 timeout 자동제거 **안 함** (라이브). 제거 트리거: final 도착 / 빈 텍스트 / clear 이벤트

## 체크리스트
- [ ] `apps/desktop/public/overlays/translation.html` 수정
  - [ ] `recog.interimResults = true`
  - [ ] `onresult` 핸들러 interim/final 분리
  - [ ] `renderInterim(text)` 함수 추가 (단일 카드 교체)
  - [ ] `clearInterim()` 함수 추가
  - [ ] `clear` 이벤트 핸들러에 `interimCard=null` 추가 (detached node 버그 방지)
- [ ] `apps/worker/public/overlay/translation.html` 동일 수정 (desktop과 identical 유지)
- [ ] 빌드/타입 영향 없음 확인 (순수 HTML/JS, 타입체크 무관)
- [ ] 테스트 링크로 육안 확인

## 범위 밖 (안 함)
- 작업 B(STT 입력 언어 설정) — 한국어 방송엔 무의미
- 마이크 볼륨 점 — 사소
- React 페이지 변경 — 불필요
