# 계정 차단 — 결정 사항과 이유

## 배경

차단 목록이 `apps/worker/src/lib/auth.ts`의 `BLOCKED_EMAILS` Set에 하드코딩돼 있어, 한 명 추가/해제할 때마다 커밋 + 워커 배포가 필요했음. `/vip` 라우트는 이미 KV로 런타임 관리 중이라 같은 패턴을 차단 목록에도 적용.

## 설계 결정

**하드코딩 목록을 KV로 옮기지 않고 병합한다.** 기존 목록은 이미 배포돼 동작 중이고, 옮기는 순간 배포 타이밍에 따라 차단이 잠깐 풀릴 수 있음. 하드코딩 = 영구 차단, KV = 운영 차단으로 역할을 나눔.

**KV 조회 실패는 통과(fail open) 처리.** KV 장애 시 예외를 차단으로 해석하면 전체 사용자가 403으로 로그인 불가가 됨. 차단 대상 한 명을 잠시 놓치는 쪽이 전체 서비스 중단보다 나음. `isBlockedEmail`의 catch가 `false`를 반환하는 이유.

**`/blocked`에는 공개 check 엔드포인트를 두지 않음.** `/vip/check`는 공개인데, 차단 목록에 같은 걸 두면 차단 대상이 자기 이메일 상태를 조회해 우회 계정 생성 시점을 즉시 판단할 수 있음. 전 엔드포인트 `ADMIN_SECRET` 전용.

**`isBlockedEmail`을 async로 변경.** KV 조회가 필요해서 불가피. 호출부가 `requireAuth` 한 곳뿐이라 파급 없음. 인증 요청마다 KV read 1회가 추가되지만 엣지 캐시라 비용은 미미.

## 변경 파일

- `apps/worker/src/lib/auth.ts` — `BLOCKED_KV_KEY` export, `isBlockedEmail` async + KV 병합, `requireAuth`에서 await
- `apps/worker/src/routes/blocked.ts` (신규) — 관리자 전용 list/add/remove
- `apps/worker/src/index.ts` — `/blocked`, `/blocked/list` 라우팅

## 사용법

```
GET    /blocked/list   Authorization: Bearer <ADMIN_SECRET>
POST   /blocked        body {"email":"x@y.com"}
DELETE /blocked        body {"email":"x@y.com"}
```

KV 키는 `TIKKE_SETTINGS` 네임스페이스의 `blockedEmails` (문자열 배열 JSON).

## 주의

`lunamobe98@gmail.com`은 하드코딩 쪽에 들어감(요청 시점에 KV 경로가 아직 없었음). 배포 후 런타임 관리로 옮기려면 코드에서 빼고 `POST /blocked`로 다시 넣어야 함 — 순서를 바꾸면 차단이 끊김.
