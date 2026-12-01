# 시그니처 룰렛 — 체크리스트

- [x] `services/sig-roulette.ts` — 배너·음원 파일 관리
- [x] settings 키 `sigRouletteItems` / `sigRouletteGiftTrigger` / `sigRouletteSpinDuration`
- [x] overlay-server — `/sig-roulette/config`, `/media/sig-roulette/<file>`, 메시지 타입
- [x] IPC `tikke:sigRoulette:*` + preload `window.tikke.sigRoulette`
- [x] 오버레이 `sig-roulette.html` (desktop + worker 사본)
- [x] cloud-overlay 라벨 "시그니처 룰렛"
- [x] EventOverlay 카드(룰렛/뽑기) + `SigRouletteSettings` 설정 패널
- [x] 선물 트리거 (`useTimerEngine`)
- [x] `pnpm --filter @tikke/desktop typecheck`, `pnpm check:overlays` 통과
- [x] 브라우저 실측 `?test=1` — 원형 겹침·스핀·당첨 연출·큐
- [x] 실제 앱(dev)에서 확인 — 설정·미디어 서빙, 스핀 전송, 모의 선물 트리거, 음원 재생·종료, 수정·삭제 IPC, 설정 패널 렌더
- [ ] 파일 선택 창으로 배너·음원 등록 (네이티브 창이라 자동 확인 못 함 — 직접 한 번 해 볼 것)
- [ ] TTLS 브라우저 소스(클라우드 주소)에서 배너·음원 로드 확인
- [x] 배포 — v1.8.378 (2026-11-12). GitHub 릴리즈 + Worker 자동 배포, `api.tikke.kr/overlay/sig-roulette?test=1` 200 확인
