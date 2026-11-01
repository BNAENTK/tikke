# 백엔드·릴레이션 오류 수정 체크리스트 (2026-11-01)

## 적용 완료
- [x] 로컬 수집기 실행, 순위표 997행·10개 리그 복구
- [x] `user_league_data` 인덱스 2개, `viewer_crm` 부분 인덱스 2개
- [x] `rank-browser.ts`: KST 날짜, rank 0 제외
- [x] `league-collector.ts`: 키 구성별 묶음 전송, 응답 확인
- [x] `ipc.ts`: 순위 조회 날짜 KST
- [x] `pnpm --filter @tikke/desktop typecheck` 통과

- [x] `db_relation_fixes.sql` 운영 적용, 롤백 트랜잭션 재현 시험 통과
- [x] `prune_viewer_crm` 1회 1,500행, 워커 `pruneViewerCrm` 하루 1회 크론 분리
- [x] 예약 작업 `TikkeLeagueCollector` 등록·실행
- [x] `pnpm --filter @tikke/worker typecheck` 통과

## 남은 것
- [ ] 버전 올림·태그·푸시 (자동 권한 검사가 운영 배포로 거부, 사용자 "배포해" 필요)
- [ ] Supabase Auth 유출 비밀번호 차단 켜기 (대시보드, 사용자 직접)
- [ ] 배포 뒤 `5 0 * * *` 크론에서 `prune_viewer_crm` 성공 확인
- [ ] `user_league_data` 400 이 새 앱 버전에서 사라지는지 확인 (PGRST102 는 코드상 추정)
