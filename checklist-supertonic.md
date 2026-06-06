# Supertonic 로컬 TTS 통합 — Checklist

## Phase 0: 검증 (최대 리스크부터) ← 거의 완료
- [x] supertonic 레포 clone (`C:\Users\zkfma\supertonic-test`, GIT_LFS_SKIP_SMUDGE로 코드만)
- [x] HF 모델 다운로드 (`huggingface.co/Supertone/supertonic-3/resolve/main/onnx/*`, curl 직접, ~398MB → assets/onnx)
- [x] nodejs/ 예제 `npm install` + `node example_onnx.js` 동작 확인
- [x] 한국어 합성 테스트 (`--lang ko`, F1.json) → 정상, 4.82초 오디오 생성
- [x] **속도 실측**: ~22자 한국어 문장. step8 ~1.9초 / step5 ~1.3초. 4.82초 오디오 = 실시간 대비 ~3.5배 빠름. CPU 속도 리스크 해소.
- [x] **CDN 임베딩 포맷 호환 확인(구조)**: F1.json = `{style_ttl:{dims:[1,50,256],data},style_dp:{dims:[1,8,16],data}}`. flat 12800/128 = CDN 포맷과 동일. 어댑터 = flat→{dims,data} 래핑만.
- [ ] **정품 CDN 임베딩 실합성 테스트**: 토큰으로 get-supertonic-embeddings-by-ids → public_url fetch → 어댑터로 래핑 → 합성. Bettie 목소리 나오는지 (토큰 필요, Tikke 로그인 상태에서)

## ※ 발견: tikketonic provider 이미 존재
기존 Tikke에 `tikketonic` provider가 이미 있었음 — 단 **Python** `supertonic[serve]`를 포트 7788 HTTP 서버로 띄우는 방식. 사용자 지시로 그 자리에 onnxruntime-node 인-프로세스 방식으로 **교체**. 드롭다운 이름 `⚡ Tikketonic` 유지.

## Phase 1: onnxruntime-node 교체 ← 완료
- [x] onnxruntime-node 의존성 추가 (1.26.0, napi-v6 prebuilt). asarUnpack + prepare-deps TARGETS 추가
- [x] helper.js → `electron/services/tikketonic-engine.ts` 포팅 (UnicodeProcessor, TextToSpeech, wav 인코딩). STFT/Mel 불필요(미사용)
- [x] 합성 파이프라인 인-프로세스(메인). ORT run()이 C++ 백그라운드 스레드라 worker 불필요
- [x] `tikketonic-service.ts` 재구현: install=HF 다운로드(userData/tikketonic), start=세션 로드, synthesize=추론. IPC 계약 유지 → UI 무수정
- [x] 프리셋 F1-5/M1-5는 install 시 HF에서 같이 다운로드 (번들 안 함)
- [x] Python `supertonic3-service.ts` 삭제
- [x] electron-vite 빌드 통과 + tsx 단독 합성 검증 (load 1.28s, synth ~2s/4.82s 오디오, 출력 동일)
- [x] **UI 재구현**: TikketonicPanel을 Python 서버 프레이밍 → 다운로드/시작 흐름으로. checkInstalled 기반 ⬇모델다운로드 / ▶시작 / ■정지 버튼. Python 문구 제거
- [x] **인-앱 검증 완료**: 앱에서 다운로드 → 시작 → 합성 정상 작동. Electron 30 node ABI .node 로드 OK

## Phase 2: 정품 voice 연동 ← 완료
- [x] `fetchCommercialStyle(voiceId,token,lang)` in tikketonic-service — get-supertonic-embeddings-by-ids → v3/ko 임베딩 선택 → public_url fetch → style_ttl/dp. _styleCache에 `voiceId:lang` 키로 캐시
- [x] ipc 합성 라우팅: tikketonicVoice가 `/^[FM][1-5]$/`면 프리셋 voice, 아니면 commercialVoiceId+ttsSupertoneToken 전달
- [x] UI: voice 드롭다운 optgroup(내장/정품). 정품 라벨 = `✨ {name}K` (이름 뒤 K). Supertone 로그인 버튼(토큰 재사용). public voice 목록은 토큰 없이 표시, 합성 시 토큰 필요
- [x] 빌드 통과

## Phase 2.5: 로그인 제거 — 사전 베이크 매니페스트 ← 완료
- [x] public_url 영구성 확인: `https://d2hxfz33hpdvze.cloudfront.net/voice-library/resources/{embId}.embedding.json` — 쿼리/서명/만료 없음. 무인증 200 OK
- [x] 257 voice 전체 임베딩 매니페스트 덤프 (1회, 토큰 사용). v3 + ko/en/ja만 → `electron/services/tikke-voices.json` (2.3MB, 257 voices, 1077 styles, 3231 embeddings)
- [x] service: fetchCommercialStyle을 매니페스트 기반으로 (embId→CDN URL 유도→fetch, **토큰 불필요**). getCommercialVoices() 추가
- [x] ipc `tikke:tikketonic:voices` + preload 노출. UI는 voices()로 목록 로드
- [x] UI 로그인 전부 제거. voice 드롭다운 optgroup "Tikke", 라벨 `✨ {name}K`, 감정 스타일 한글
- [x] 빌드 통과 (main 3.17MB, 매니페스트 인라인)
- [ ] **인-앱 검증**: Tikke voice(예: BettieK) 선택 → 감정 스타일 → 채팅 → 로그인 없이 CDN fetch 후 로컬 합성

## 주의/후속
- 프로덕션 빌드(dist:win) 시 obfuscator가 2.3MB JSON 인라인 처리 → 빌드 느릴 수 있음. 문제 시 매니페스트를 extraResources로 분리 + fs 로드
- 임시 파일: `__manifest.json`(28MB 원본), `__dump_manifest.cjs`, `__compact_manifest.cjs` — 언어 추가 재베이크용. 토큰 파일은 삭제함

## Phase 3: 마무리
- [x] 기존 audioCache와 연동 (반복 문구 캐시) — pitch=1일 때 캐싱(useTTSEngine.ts). rate는 합성에 구워져 캐시 충실, pitch만 재생전용이라 pitch=1로 게이트.
- [x] **[버그픽스] rate 이중적용 제거 (4 provider 전수)** — 합성서 rate를 굽는데(speed=cfg.rate) 재생 playbackRate=cfg.rate로 또 적용 → rate≠1에서 2배. 동일패턴 provider 전수조사 결과 **tikketonic·supertone·supertone-clone·qwen3-tts** 4개 해당(edge는 rateApplied=true로 이미 정상, tiktok/tikketone/gspeech는 rate 안 구워 정상). useTTSEngine.ts `RATE_BAKED_PROVIDERS` 집합으로 재생 playbackRate=1.0 처리(rate=1은 전부 무변화). pitch detune 유지. **청취 검증 필요**(각 provider rate=1.5에서 정상 속도 + pitch).
- [ ] 임시 디버그 코드 제거 (ipc.ts + preload supertoneDebug) — 인앱검증(위) 끝나면 제거. 그 전엔 보류.
- [ ] 실사용 테스트: rate_limited 0회 확인, 지연 측정

## 차단/주의
- [해소] CPU 속도 OK (~3.5배 실시간)
- onnxruntime-node 1.26 win32/x64에 DirectML.dll 포함 → 향후 GPU(DML) EP 가능성
- 인-앱에서 Electron node ABI .node 로드만 미검증 (napi-v6라 호환 예상)
- OpenRAIL-M 라이선스 조항 확인
