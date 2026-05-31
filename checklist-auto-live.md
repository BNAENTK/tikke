# 자동 라이브 연결 (TikFinity 방식) — 체크리스트

## 목표
앱이 백그라운드에서 항상 내 라이브 시작을 감지해 자동 연결. 수동 autoConnect 토글 제거.

## 작업
- [ ] `live-connect.ts` 신규 — `connectLive(username)` (IDC 루프 + connect + crmSetBroadcasterId + update-room 포스트)
- [ ] `ipc.ts` 수정 — `tikke:live:connect` 핸들러가 `connectLive` 호출 (로직 중복 제거)
- [ ] `live-monitor.ts` 신규 — 45초 폴링, 가벼운 isLive 체크 → 라이브+미연결+!paused → connectLive
- [ ] `live-monitor.ts` — `setMonitorPaused()` export (수동 해제 시 호출)
- [ ] `ipc.ts` 수정 — `tikke:live:disconnect` 핸들러가 `setMonitorPaused(true)`
- [ ] `index.ts` 수정 — 앱 시작 시 `startLiveMonitor()` (A: 켜면 자동감시)
- [ ] `Connection.tsx` 수정 — autoConnect 토글/interval/tryAutoConnect/폴링 useEffect 제거 + "자동 감시 중" 상태줄
- [ ] `Dashboard.tsx` 수정 — autoConnect 토글/interval/tryAutoConnect/폴링 useEffect 제거
- [ ] `pnpm typecheck` 통과
- [ ] 빌드 확인

## 검증 위험 (코딩 중 확인)
- room-observer 폴링 5분 → 감시는 45초 별도 운영
- isLive 판정이 viewerCount>0 요구 → 시작 순간 늦을 수 있음 (다음 폴링서 잡힘)
- connect는 sessionId 필요 → 감시기가 settings에서 읽어 전달

## 범위
- 포함: 토글 제거 + 항상 감시 + 라이브시 자동연결 + 앱시작 자동감시(A) + 끝나면 재감시(B)
- 제외: sessionid로 본인계정 역산(A안). lastConnectedUsername 사용.
