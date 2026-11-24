# 체크리스트 — 외부 플랫폼 연동 (유튜브·투네이션·펀네이션)

유케(`yukke/apps/desktop/electron/services`)의 연동 어댑터를 tikke 데스크탑으로 옮긴다.

## 구현
- [x] 유케 어댑터 복사 → `apps/desktop/electron/services/external/`
- [x] `types.ts` — 유케 이벤트 모양(ExtEvent) 최소판
- [x] 유튜브(`youtube.ts`) — 라이브 채팅·슈퍼챗·슈퍼스티커 (youtubei.js, 로그인 불필요)
- [x] 투네이션(`toonation.ts`) — 알림창 주소를 숨은 창으로 열고 WS 프레임 감청
- [x] 펀네이션 결제(`funnation.ts`) — 위젯(OBS 오버레이) 주소로 Socket.IO 직접 접속
- [x] 펀네이션 라이브(`funnation-live.ts`) — 방송국 핸들로 채팅 소켓 접속
- [x] 관리자(`index.ts`) — ExtEvent → TikkeEvent 변환, 연결·해제·자동 재연결, 상태·기록 푸시
- [x] main `index.ts` 에 연결 (enqueueEvent 파이프라인)
- [x] IPC `tikke:ext:*` + preload `window.tikke.ext`
- [x] 설정 키 추가 + 투네이션 알림창 주소는 클라우드 동기화 제외
- [x] 연동 페이지(Integrations)에 카드 추가
- [x] TTS 가 후원 메시지를 읽도록(후원 gift 에 donationMessage)

## 검증 (2026-11-25)
- [x] `pnpm --filter @tikke/shared typecheck` / `build`(dist 타입 갱신)
- [x] `pnpm --filter @tikke/desktop typecheck`
- [x] `pnpm --filter @tikke/desktop build` — out/main 에 4개 어댑터 문자열 확인, yukkeStripPlugin 에 안 걸림
- [x] 변환 함수 점검 25건 통과(투네이션 실물 프레임·펀네이션 프레임·슈퍼챗 금액·이모지·tikke 변환)
- [x] 유튜브 24시간 라이브(@LofiGirl)에 붙어 20초 동안 채팅 4건 수신·변환
- [x] 펀네이션 라이브(ymss) 채팅방 접속·채팅 1건 수신·변환
- [ ] 앱 안에서 연동 카드 화면 확인 (Electron 실행 필요)
- [ ] 유튜브 슈퍼챗 실물 수신 (방송인 확인 필요)
- [ ] 투네이션 후원 수신 — 알림창 키가 있어야 함 (방송인 확인 필요)
- [ ] 펀네이션 위젯 후원 수신 — 위젯 코드가 있어야 함, 유케에서도 실측 전 (방송인 확인 필요)
