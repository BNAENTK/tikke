# viewer_crm 공개 접근 차단 체크리스트

## 확장 (설치본 영향 없음)
- [x] `viewer_crm_owners` 표 + RLS + 접속 기록 시드
- [x] `fn_crm_claim_broadcaster` RPC, anon 실행 권한 회수
- [x] authenticated 의 TRUNCATE/REFERENCES/TRIGGER 회수
- [x] `viewer_crm_owner_expand.sql` 운영 적용

## 클라이언트
- [x] `crm-collector.ts` 를 소유자 JWT 로 전환
- [x] `readCard` 로 읽기 실패 시 덮어쓰기 방지
- [x] `tikke:export:run` CRM 방송인 필터 적용
- [x] `pnpm --filter @tikke/desktop typecheck` 통과
- [ ] 로그인 상태로 실제 앱에서 CRM 읽기·쓰기 확인
- [x] 커밋, 버전 올림, 릴리즈 (v1.8.373)

## 차단
- [x] `viewer_crm_owner_contract.sql` 작성
- [x] `viewer_crm_owner_rollback.sql` 작성
- [x] 운영 DB 롤백 트랜잭션 시험 통과
- [x] 운영 적용 (2026-10-30)
- [x] 실제 anon HTTP 요청으로 차단 확인

## 최종 정리 (구버전이 사라진 뒤)
- [ ] anon 의 SELECT/INSERT/UPDATE 권한 회수
- [ ] 트리거 제거 검토
