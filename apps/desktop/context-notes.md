# 웹 컴패니언 구현 컨텍스트

## 아키텍처 결정

### 기존 인프라 재활용
- 데스크탑은 TikTok 이벤트를 `cloudOverlayService.broadcast(event)`로 이미 전송 중
- Worker Durable Object(OverlayRoom)가 WebSocket으로 브로드캐스트
- WS 엔드포인트: `wss://api.tikke.kr/overlay/rooms/{roomKey}/ws`
- 별도 Supabase Realtime 불필요 — 기존 OverlayRoom으로 충분

### TTS 방식
- **데스크탑 변경 없음** — 컴패니언이 이벤트 수신 후 독립적으로 TTS 판단
- 브라우저에서 `new Audio(googleTTSUrl).play()` 사용
- `<audio>` 엘리먼트는 CORS preflight 없이 크로스오리진 리소스 로드 가능
- Google Speech API v2: `https://www.google.com/speech-api/v2/synthesize?key=...`
- 공개 API key: `.env`의 `GOOGLE_TTS_API_KEY`로 주입 (TikFinity와 동일 계열 공개 키). 키 값은 소스·문서에 기록하지 않음.

### TikFinity와의 비교
- TikFinity: Electron 렌더러가 `https://tikfinity.zerody.one` origin → Google 직접 신뢰
- Tikke 데스크탑: `file://`/`app://` origin → 신뢰 없음 → IPC 경유 필요
- **웹 컴패니언**: `https://tikke.kr/companion` origin → Google 직접 신뢰 → TikFinity와 동등

### 이벤트 포맷
- WebSocket 메시지: `{ type: "events", events: TikkeEvent[] }`
- TikkeEvent.type: chat | gift | like | member | follow | share | subscribe | ...
- GiftEvent: { giftName, repeatCount, diamondCount, isStreakEnd, user }

### TTS 큐 설계
- ttsQueueRef: 대기 텍스트 배열
- 앞 오디오 종료 시 다음 텍스트 자동 재생
- 동시 2개 재생 방지

### UI 설계
- 다크 테마 (Tikke 디자인 시스템과 일치)
- 좌측: 채팅 피드 (최근 50개)
- 우측: 이벤트 알림 + 통계
- 상단: 룸키 입력 + 연결 상태 + TTS 토글

## 파일 구조
```
apps/web/companion/
  index.html   — babel-standalone HTML 쉘
  app.jsx      — React 컴패니언 앱
```

## 룸키 연동
- 데스크탑 설정 → 오버레이 → 클라우드 오버레이 룸키 확인
- URL 파라미터 ?room=xxx 로 바로 연결 지원
- 룸키는 12자 영소문자+숫자

## 주의사항
- apps/web는 raw 배포 (dist 배포 금지, babel-standalone 브라우저 컴파일)
- React 18 UMD CDN 사용
- 글로벌 React/ReactDOM window 변수 사용
