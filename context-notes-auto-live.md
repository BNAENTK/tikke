# 자동 라이브 연결 — 컨텍스트 노트

## 결정 사항과 이유

### username 출처 = lastConnectedUsername (A안 폐기)
- A안(sessionid로 본인 TikTok 계정 역산)은 인증 엔드포인트 역공학 필요 → 불확실 + Studio 사칭 가중. 폐기.
- 기존 `lastConnectedUsername` 설정(settings.ts:137,393)이 수동 연결 시 저장됨(Connection.tsx:127, Dashboard.tsx:334). 이걸 감시 대상으로 사용.
- 사용자 경험상 "한 번 연결하면 이후 자동" = TikFinity 동일 경험.

### 감지를 메인 프로세스로 이동
- 기존 autoConnect는 렌더러 useEffect+setInterval → 그 페이지 떠 있을 때만 동작.
- "항상 감시"는 메인 프로세스 백그라운드 서비스로 이동 (room-observer 옆).

### 순환참조 회피 — connectLive를 별도 모듈로
- connectLive를 ipc.ts에 두면 live-monitor→ipc, ipc→live-monitor(setMonitorPaused) 순환.
- 해결: `live-connect.ts` 신규 leaf 모듈. ipc.ts와 live-monitor.ts 양쪽이 여기서 import.
- 의존 그래프: live-connect → (tiklive, settings, crm). live-monitor → (live-connect, tiklive, settings, room-observer). ipc → (live-connect, live-monitor). index → (ipc, live-monitor). 순환 없음.

### 수동 해제 시 재연결 방지
- 감시기가 isLive면 무조건 연결하면, 사용자가 수동 해제해도 같은 방송에 즉시 재연결됨 (사용자와 충돌).
- 해결: `monitorPaused` 인메모리 플래그. 수동 disconnect IPC가 true 설정.
- 감시기가 isLive===false (방송 종료) 관측 시 false로 해제 → 다음 새 방송은 자동 연결.

### B(끝나면 재감시) = 폴링 루프로 자연 처리
- 별도 코드 거의 없음. 루프가 계속 돌며 getStatus()!=="connected" + isLive면 재연결.

## connectLive 추출 원본
ipc.ts:359-388 (tikke:live:connect 핸들러 본문). IDC_LIST 루프 + setTargetIdc + connect + setSetting(tiktokTargetIdc) + crmSetBroadcasterId + update-room 포스트.
update-room 포스트는 admin-secret "tikke-admin-2024" 사용 — 기존 그대로 유지(별도 보안 작업 아님).

## 알려진 한계
- isLive 판정(room-observer.ts:110) viewerCount>0 요구 → 방송 시작 직후 1폴링(최대 30초) 지연 가능.
- 폴링 30초. 감지 방식이 tiktok.com/@id/live HTML 스크랩(무거움)이라 더 짧추면 rate limit 위험. 더 빠르게 원하면 가벼운 isLive 엔드포인트로 교체 필요.
