# Cloudflare 배포 가이드

## 구성 요소

| 항목 | 용도 |
|------|------|
| Cloudflare Pages | 랜딩 페이지 (`apps/web`) |
| Cloudflare Workers | REST API (`apps/worker`) |
| Durable Objects | WebSocket 오버레이 룸 |
| KV | 사용자 설정 동기화 |

---

## 1. Worker 배포

### 사전 준비

```bash
npm install -g wrangler
wrangler login
```

### KV 네임스페이스 생성

```bash
cd apps/worker
wrangler kv namespace create TIKKE_SETTINGS
wrangler kv namespace create TIKKE_SETTINGS --preview
```

결과로 받은 `id`와 `preview_id`를 `wrangler.toml`에 입력:

```toml
[[kv_namespaces]]
binding = "TIKKE_SETTINGS"
id = "your-kv-id-here"
preview_id = "your-preview-id-here"
```

### 환경변수 설정

```bash
wrangler secret put SUPABASE_URL
wrangler secret put SUPABASE_ANON_KEY
```

개발 시 `.dev.vars` (gitignore에 포함):

```
SUPABASE_URL=https://xxx.supabase.co
SUPABASE_ANON_KEY=eyJ...
```

### 배포

```bash
pnpm --filter @tikke/worker deploy
```

### API 엔드포인트

```
GET  /health                         — 헬스체크 (인증 불필요)
GET  /me                             — 내 프로필
GET  /settings                       — 설정 조회
PUT  /settings                       — 설정 업데이트 (JSON merge)
POST /overlay/rooms                  — 오버레이 룸 생성
GET  /overlay/rooms/:key             — 룸 정보 조회
GET  /overlay/rooms/:key/ws          — WebSocket 연결 (Durable Object)
POST /events/ingest                  — 이벤트 수집
```

모든 private 엔드포인트는 `Authorization: Bearer <supabase_access_token>` 필요.

---

## 2. Pages 배포 (랜딩 페이지)

사이트는 `https://tikke.kr`, Cloudflare Pages 프로젝트는 `tikke-web`이다. **배포 원본은 이 저장소의 `apps/web`이며, 형제 저장소 `../tikke-web`은 배포 원본이 아니다.**

### 배포 요청과 자동 배포 차단.

- 사용자가 별도로 웹/Pages 배포를 명시했을 때만 배포한다. 앱·Worker 배포나 문서 변경 요청에 Pages 배포를 포함하지 않는다.
- Cloudflare Pages의 Git 연동 설정은 `production_deployments_enabled=false`, `preview_deployment_setting=none`을 유지한다. GitHub Actions의 `workflow_dispatch`와 별개의 설정이다.
- 2026-09-12에 옛 `tikke-web` 사본의 `AGENTS.md` push가 Git 자동 배포를 일으켜 사이트를 되돌렸다. 2026-09-13에 Cloudflare 자동 배포를 차단하고 API 재조회로 확인했다. 이후에도 push 또는 배포 전 현재 설정을 다시 확인한다.
- Cloudflare 대시보드에서 `Workers & Pages > tikke-web > Settings > Build > Branch control`의 production 자동 배포를 끄고 preview를 `None`으로 유지한다. 설정이 켜져 있거나 조회할 수 없으면 배포·push를 중단한다.
- 사본을 미러링한 뒤 push하는 방식으로 복구하지 않는다. [Cloudflare 공식 안내](https://developers.cloudflare.com/pages/configuration/git-integration/#disable-automatic-deployments)에 따라 Git 자동 배포를 끈 상태에서도 원본을 Wrangler로 직접 배포할 수 있다.

### 원본 확인과 명시적 배포.

1. `git status --short -- apps/web`와 `git log -1 -- apps/web`로 변경 및 원본 이력을 확인한다. 홈페이지, `/yukke`, `/guide/yukke`의 현재 응답과 원본 내용을 비교하고 현재 production 배포 ID를 기록한다.
2. `pnpm --filter @tikke/web typecheck`와 `pnpm --filter @tikke/web build`로 검증한다. `dist`는 검증 산출물일 뿐 배포 대상이 아니다. 이 사이트의 개별 HTML과 하위 폴더가 모두 담기지 않는다.
3. 실행 디렉토리가 실제 원본 `tikke/apps/web`인지 확인한다. `index.html`, `yukke.html`, `guide/yukke.html`, `styles.css` 등 대상 파일을 확인한 뒤에만 다음을 실행한다.

```bash
# tikke 저장소 루트에서 실행한다. 사용자에게 웹/Pages 배포 요청이 있을 때만 실행한다.
cd apps/web
wrangler pages deploy . --project-name=tikke-web --branch=main
```

4. 새 production 배포 ID와 성공 상태를 확인하고 홈페이지·다운로드·가이드 등 변경 관련 페이지를 원본과 대조한다. Cloudflare의 Git 자동 배포가 계속 꺼져 있는지도 다시 조회한다.

GitHub Actions의 `deploy-pages.yml`은 이미 수동 실행 전용이며 `apps/web` raw 파일을 배포한다. 수동 워크플로 실행도 사용자 웹/Pages 배포 요청이 필요하다. 사이트는 여러 정적 페이지로 구성되므로 전체 경로를 `index.html`로 덮는 SPA 폴백을 추가하지 않는다.

---

## 3. Durable Objects (오버레이 룸)

`OverlayRoom` Durable Object은 상태 있는 WebSocket 서버로 동작합니다.

```
클라이언트 A ─┐
클라이언트 B ─┤─ OverlayRoom ─ broadcast ─ 모든 클라이언트
클라이언트 C ─┘
```

마이그레이션은 `wrangler.toml`에 자동 설정되어 있습니다:

```toml
[[migrations]]
tag = "v1"
new_classes = ["OverlayRoom"]
```

---

## 4. 개발 로컬 실행

```bash
cd apps/worker
pnpm dev    # wrangler dev → http://localhost:8787
```

```bash
cd apps/web
pnpm dev    # vite dev → http://localhost:5173
```

---

## 5. R2 (선택, 나중에)

클라우드 오버레이 에셋, 사운드 파일 동기화, 앱 업데이트 파일 배포에 사용.

```bash
wrangler r2 bucket create tikke-assets
```
