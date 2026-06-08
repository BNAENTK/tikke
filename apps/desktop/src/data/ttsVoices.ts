// TikTok·Edge TTS 음성 목록 — TTSSettings UI와 랜덤 보이스 엔진이 공유하는 단일 출처
// 한국어 가능 음성만 유지(한글 불가 음성은 제거).
export type VoiceGroup = { group: string; voices: { value: string; label: string }[] };

export const TIKTOK_VOICES: VoiceGroup[] = [
  {
    group: "한국어",
    voices: [
      { value: "kr_002", label: "kr_002 — 한국어 남성" },
      { value: "kr_003", label: "kr_003 — 한국어 여성" },
      { value: "kr_004", label: "kr_004 — 한국어 남성 2" },
    ],
  },
  {
    group: "Google Speech API v2 (한국어)",
    voices: [
      { value: "gspeech:ko-KR:female", label: "Default Voice (한국어 여성)" },
      { value: "gspeech:ko-KR:male",   label: "한국어 남성" },
    ],
  },
];

export const EDGE_VOICES: VoiceGroup[] = [
  {
    group: "한국어",
    voices: [
      { value: "ko-KR-SunHiNeural", label: "SunHi — 여성 (기본)" },
      { value: "ko-KR-InJoonNeural", label: "InJoon — 남성" },
      { value: "ko-KR-HyunsuNeural", label: "Hyunsu — 남성 2" },
    ],
  },
];

// 랜덤 보이스 풀 — 그룹 평탄화한 voiceId 배열. 매 발화마다 여기서 하나 뽑음.
export const TIKTOK_VOICE_IDS: string[] = TIKTOK_VOICES.flatMap((g) => g.voices.map((v) => v.value));
export const EDGE_VOICE_IDS: string[] = EDGE_VOICES.flatMap((g) => g.voices.map((v) => v.value));
