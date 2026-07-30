# 번역자막 간헐 고장 수정 체크리스트 (2026-07-30)

증상: 말 씹힘 / 한 글자(단어)만 번역 / 계속 "인식중" 고착.
대상: `apps/desktop/public/overlays/translation.html` (STT+번역+송출 전부 이 파일. Chrome 창에서 실행)

## 수정
- [ ] startSTT — start() 실패 시 500ms 재시도 (현재 catch로 삼키고 영구 사망)
- [ ] STT 워치독 — 이벤트 45초 무소식 시 새 인스턴스 강제 재시작 (onend 안 오는 행 대비, sttActive 창에서만)
- [ ] interim 카드 신선도 타이머 — 12초 무갱신 시 자동 제거 (송신 사망 시 반투명 카드 영구 잔존 = "계속 인식중" 겉증상, 수신측 TTLS도 동일)
- [ ] gtrans 반응어 하이브리드 — 나머지 구절 번역 실패 시 반응어만 반환 금지, 전체 문장 재시도 후 실패면 '' ("Wow"만 뜨는 버그)
- [ ] _gtxRaw — 429 감지 시 3초 쿨다운 (interim은 스킵, final은 MyMemory 직행)
- [ ] MyMemory 폴백 — 5초 AbortController 타임아웃 (현재 무제한 행 → final 자막 통째 지연)

## 동기화/검증
- [ ] `apps/worker/public/overlay/translation.html`에 동일 파일 복사 (수정 전 md5 동일 확인됨)
- [ ] `python -m http.server`로 로컬 실측 (?preview=1 렌더 + STT 미지원 브라우저 경로 무해 확인)
- [ ] pnpm --filter @tikke/desktop typecheck (HTML만 수정이라 영향 없어야 정상)

## 배포 (사용자 "배포해" 명시 시에만)
- [ ] 의미 단위 커밋
- [ ] desktop package.json 버전 +1 + bump 커밋 + 태그 + push origin main vX.Y.Z
