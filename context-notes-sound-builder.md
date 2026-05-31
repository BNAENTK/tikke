# 틱피니티식 사운드 빌더 — 컨텍스트 노트

## 목표
틱피니티 `/tiktok/sounds`의 Sound Alert 테이블처럼 "선물 → BGM" 매핑을 한 화면에서. 스크린샷 참고하되 tikke 톤으로 (정확 복제 X).

## 핵심 설계 결정
- **1 행 = 규칙 1개 + 사운드파일 1개 (1:1).** 틱피니티는 볼륨이 행별인데 tikke 볼륨은 SoundFile에 붙음 → 행마다 전용 파일 만들면 행별 볼륨 자연 성립. 같은 Myinstants URL이 여러 파일로 중복돼도 무방.
- **다운로드 불필요.** SoundFile.filePath에 원격 URL 직접 저장 가능(sound-service `isRemoteUrl`). Myinstants는 Worker 프록시 `api.tikke.kr/sounds/play?u=...` → CORS/핫링크 이미 해결.
- **soundEnabled 게이트.** 기존엔 세팅만 있고 `handleEvent`에서 검사 안 함 → 게이트 1줄 추가해야 전역 토글이 실제 음소거 역할.
- **db는 INSERT OR REPLACE** (upsert by id) → 같은 ruleId로 addRule 재호출 = 인플레이스 수정 가능. 단 soundService.addRule은 `files.has(soundId)` 검사하므로 사운드 변경 시 addFile 먼저 → addRule.

## 재사용 자산
- `useAllGifts()` (SoundLibrary 내) — TIKTOK_GIFTS + tikfinityGiftStore + giftImageStore 병합, 아이콘+이름+다이아. 트리거 선물 picker에 사용.
- `window.tikke.sounds.index/search` — Myinstants(Worker 캐시) 검색. SoundBrowser.tsx가 쓰는 IPC.
- `window.tikke.sound.{addFile,addRule,deleteFile,deleteRule,toggleRule,updateVolume,playFile,openDialog,newId}` — 전부 존재.
- `window.tikke.settings.get/set('soundEnabled')` — 전역 토글.

## 매핑(틱피니티 → tikke)
- Enabled 체크 → toggleRule
- Trigger(선물) → rule.condition.giftId (giftId 우선 매칭, sound-service.ts:80)
- Select Sound → SoundFile(원격 URL) + rule.soundId
- Volume → updateVolume(file.id)
- ▶ → playFile, 🗑 → deleteRule(+고아 파일 정리)
- Key Shortcut → 생략(보류)

## 주의
- 기존 비선물 규칙(chat/like 등) 깨지 말 것 — 테이블에 conditionSummary로 표시하고 토글/볼륨/삭제만. 새 행은 gift 전용.
- 로컬 음원 깨짐은 사용자가 "상관없음" 확인함. 그래도 데이터 불필요 삭제는 안 함.
