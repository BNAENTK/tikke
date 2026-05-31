# 틱피니티식 사운드 빌더 — 체크리스트

기존 SoundLibrary(파일/규칙 2탭)를 틱피니티 Sound Alert식 단일 테이블로 교체.

## 백엔드
- [x] `sound-service.ts` `handleEvent`에 `soundEnabled` 게이트 추가 (전역 토글 작동)

## 신규 컴포넌트
- [x] `src/components/SoundPicker.tsx` — 사운드 선택 모달. [Myinstants 검색] / [내 파일] 토글. 미리듣기. onSelect({name, filePath})

## SoundLibrary 재작성 (테이블)
- [x] 상단바: [+ 새 사운드 알림] · [✓ 사운드 활성화](soundEnabled 바인딩) · [검색 필터]
- [x] 컬럼: ▶/🗑 · Enabled체크 · Trigger(선물 아이콘+이름+코인) · Sound(이름+변경) · Volume슬라이더
- [x] 행 = 규칙 1개 + 파일 1개 (1:1). 볼륨 = 행별
- [x] 새 매핑: 드래프트 행(선물+사운드 고르면 저장 → addFile+addRule)
- [x] 기존 행 편집: 선물 변경, 사운드 변경(모달), 토글, 볼륨, 삭제
- [x] 비선물 기존 규칙: eventType 뱃지+조건 표시 + 토글/볼륨/재생/삭제 유지(비파괴)

## 검증
- [x] `typecheck` — SoundLibrary/SoundPicker/sound-service 신규 에러 0, 렌더러 회귀 0
- [ ] GUI 실행 확인 (사운드 추가 → 선물 트리거 → 재생) — 사용자 테스트 대기

## 보류 (fast-follow)
- Key Shortcut 컬럼 (틱피니티엔 있음, 일단 생략)
- 최소 다이아 / 채팅 트리거 고급 옵션 (드래프트는 gift 전용, 기존 규칙은 표시만)
- Myinstants 검색 범위 = Worker 인덱스 한정 (틱피니티는 전체 라이브)
