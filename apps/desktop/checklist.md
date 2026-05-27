# Tikke 웹 컴패니언 구현 체크리스트

## 목표
Tikke 데스크탑과 연동하는 웹 컴패니언 앱 구현.
실제 작동하는 기능만. apps/web/companion/ 경로.

## 기능 범위
- 실시간 이벤트 피드 (채팅/선물/팔로우 등) — WebSocket 기반, 기존 인프라 그대로 사용
- 브라우저 TTS — Google Speech v2 직접 호출 (CORS 없는 audio 엘리먼트), 데스크탑 변경 불필요
- 선물 통계 — 세션 누적 다이아, 선물 수, 팔로우 수
- 룸키 입력/북마크 (?room=xxx 파라미터)

## 작업 목록

- [x] checklist.md + context-notes.md 작성
- [x] apps/web/companion/index.html 작성
- [x] apps/web/companion/app.jsx 작성 (stale closure 방지 ref 패턴 적용)
- [x] apps/web/_headers — companion은 별도 헤더 불필요 (WS는 api.tikke.kr, TTS는 audio 엘리먼트)
- [ ] 동작 검증: 룸키 입력 → WebSocket 연결 → 이벤트 수신 시나리오 확인 (Pages 배포 후 실제 라이브에서 확인)

## 검증 기준
1. ?room=룸키 로 접속 시 자동 연결
2. 데스크탑 방송 시작 후 채팅/선물 이벤트 실시간 표시
3. 선물 이벤트 시 Google TTS 재생 (브라우저 직접)
4. 연결 끊김 시 자동 재연결
