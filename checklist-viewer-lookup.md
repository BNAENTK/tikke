# 시청자 후원 내역 조회 (틱두 이식) — 체크리스트

목표: 시청자 한 명을 지정하면 "어느 호스트 방에서 얼마를 썼는지"를 본다. 조회는 K(admin)만.

## 1단계 — viewer_crm 기반 (데이터 이미 존재, 즉시 동작)
- [x] `viewer_lookup_admins` 화이트리스트 테이블 + `fn_viewer_lookup_is_admin()` (auth.uid 기반, K 등록 완료)
- [x] RPC `fn_viewer_summary(p_unique_id)` — 전체 코인/호스트 수/선물/방문/첫·최근 목격
- [x] RPC `fn_viewer_top_hosts(p_unique_id, p_limit)` — 호스트별 코인·선물수·방문수
- [x] 호스트 닉네임 해석: user_league_data → rank_snapshots.display_id → viewer_crm → 아이디 원문
- [x] RPC `fn_viewer_search(p_query, p_limit)` — 닉네임/아이디 검색
- [x] desktop `electron/services/viewer-lookup.ts` — 로그인 JWT로 RPC 호출
- [x] IPC `tikke:viewer:isAdmin|search|profile` + preload 브릿지
- [x] `src/components/ViewerLookupPanel.tsx` — 검색 + 프로필 패널
- [x] ViewerCRM 상단 "🔎 시청자 후원 조회" 버튼 (admin일 때만)
- [x] ViewerCRM 카드 모달 "🔎 다른 방 후원 내역" 버튼 (admin일 때만)

## 2단계 — 신규 롤업 수집 (시간 누적 필요)
- [x] 테이블 `viewer_gift_daily` PK(broadcaster_id, unique_id, gift_date)
- [x] 테이블 `viewer_gift_by_name` PK(broadcaster_id, unique_id, gift_id)
- [x] 테이블 `viewer_nickname_history` PK(unique_id, nickname)
- [x] 세 테이블 모두 anon/authenticated 직접 접근 차단 (RPC만 통로)
- [x] 증분 RPC `fn_viewer_rollup_bump(p_broadcaster, p_items jsonb)` — 배치 가산 upsert
- [x] desktop `electron/services/viewer-rollup.ts` — 5초 배치 flush, 실패분 requeue
- [x] main/index.ts gift 구독 + live-connect 방송인 ID + 연결 종료 시 flush
- [x] 조회 RPC `fn_viewer_gift_daily` / `fn_viewer_top_gifts` / `fn_viewer_nicknames`
- [x] 패널에 일별 막대 그래프 + 선물 TOP + 닉네임 이력
- [x] 보존 정책 `prune_viewer_rollups` (일별 180일 / 나머지 365일) — worker cutoff-retention 하루 1회에 편입

## 검증
- [x] `pnpm --filter @tikke/desktop typecheck` 통과
- [x] `pnpm --filter @tikke/worker typecheck` 통과
- [x] RPC 실측: `___c__k___` → 호스트 33곳 / 27,324 다이아 (K JWT), anon은 0행
- [x] bump RPC PostgREST 실호출 200 + 세 테이블 가산 확인 후 테스트 행 삭제
- [x] 롤업 테이블 anon 직접 읽기 401 확인
- [ ] 실제 방송 연결 후 롤업이 쌓이는지 확인 (앱 실행 필요 — K 확인 대기)

## 범위 밖 (하지 않음)
- 최근 채팅 30건 저장 — 저장량/프라이버시 대비 가치 낮아 보류
- viewer_crm의 anon SELECT 개방 문제 (별건, context-notes 참고)
