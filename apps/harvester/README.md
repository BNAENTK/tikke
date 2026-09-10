# @tikke/harvester — 리그 컷오프 상시 하베스터

데스크탑 앱 없이 **Node 프로세스 단독**으로 18리그 컷오프를 24/7 수집한다.
`apps/desktop/electron/services/league-cutoff-harvester.ts` 의 이식본이며, 수집 로직은 동일하고
Electron 의존(히든 브라우저·설정 DB·쿠키)만 순수 fetch / env / 워커 세션 중계로 대체했다.

## 왜 필요한가

- 앱 하베스터는 앱이 켜져 있는 동안만 돈다 → 앱을 끄면 표가 얼어붙는다.
- 워커(Cloudflare) 폴백은 TikTok 의 IP 거부(20003)로 상시 의존 불가 (2026-09-07 실측).
- 그래서 **IP 가 수용되는 상시 머신**(집 PC/미니PC/검증된 서버)에 이 프로세스를 상주시킨다.

## 배포 전 필수: IP 사전 검사

20003 은 쿠키 만료뿐 아니라 **호스트 IP 거부**로도 난다. 새 호스트에서는 반드시 먼저:

```bash
pnpm install
pnpm --filter @tikke/shared build
pnpm --filter @tikke/harvester build
RANK_SESSION_SECRET=... pnpm --filter @tikke/harvester test-session
```

- `✅ 정상` → 이 호스트를 써도 된다.
- `❌ 20003` → 같은 세션이 집 PC 에서 정상이면 IP 거부다. 이 호스트는 못 쓴다.
- 라이브 방을 못 찾으면 `TEST_ROOM_ID` / `TEST_ANCHOR_ID` 로 직접 지정해 재시도.

## 환경변수

| 변수 | 필수 | 설명 |
|---|---|---|
| `RANK_SESSION_SECRET` | 권장 | 워커 `/admin/rank/session` 에서 최신 세션을 받아오는 시크릿(운영자 전용, 워커의 `RANK_SESSION_SECRET` 와 같은 값). 있으면 앱이 가끔 로그인만 해도 세션이 자동 갱신된다(15분 주기). |
| `TIKTOK_SESSION_ID` | 대안 | 정적 세션 폴백. `RANK_SESSION_SECRET` 없이 이것만 쓰면 만료 시 수동 교체해야 한다. |
| `WORKER_BASE` | 선택 | 기본 `https://api.tikke.kr` |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` | 선택 | 기본값은 코드에 있는 공개 anon 키 |
| `TT_TARGET_IDC` | 선택 | 기본 `alisg` |

secret 값은 셸 히스토리/로그에 남기지 말 것 (`.env` 파일 + `env $(cat .env)` 또는 서비스 매니저의 env 설정 사용).

## 상주 실행

```bash
RANK_SESSION_SECRET=... pnpm --filter @tikke/harvester start
```

### pm2 (Linux/macOS/Windows)

```bash
pm2 start apps/harvester/dist/index.js --name tikke-harvester
pm2 save && pm2 startup   # 부팅 시 자동 시작
```

### systemd (Linux)

```ini
# /etc/systemd/system/tikke-harvester.service
[Unit]
Description=Tikke league cutoff harvester
After=network-online.target

[Service]
WorkingDirectory=/opt/tikke
EnvironmentFile=/opt/tikke/harvester.env
ExecStart=/usr/bin/node apps/harvester/dist/index.js
Restart=always
RestartSec=30

[Install]
WantedBy=multi-user.target
```

### Windows 작업 스케줄러

"시스템 시작 시" 트리거로 `node C:\...\tikke\apps\harvester\dist\index.js` 등록
(환경변수는 작업 속성 또는 래퍼 `.cmd` 에서 설정).

## 동작 확인

- 로그: 30분마다 `heartbeat — 리그 N개 / 앵커 M명 추적` 출력.
- 데이터: Supabase `league_cutoffs` 에 `source='user'` 행이 여러 리그(class_type)로 쌓이면 정상.
  (RLS 가 `tikke/ext/user` 만 허용해 앱 하베스터와 같은 `user` 라벨을 쓴다.)
- 디스코드 "🔴 리그 컷오프 수집 정지" 알림은 여러 리그가 갱신되기 시작하면 자동 해소된다.

## 수정 시 주의

- 파싱 규칙(`collector.ts`)은 데스크탑 `league-cutoff-collector.ts`·워커 `rank-cron.ts` 와 같은 응답을 본다 — 셋을 함께 고칠 것.
- 루프 파라미터·겨냥 규칙(`harvester.ts`)은 데스크탑 `league-cutoff-harvester.ts` 와 함께 고칠 것.
- 캐논 퍼센타일 표는 `@tikke/shared` 한 곳만 쓴다(사본 금지 — `context-notes-league-harvester.md` 참조).
