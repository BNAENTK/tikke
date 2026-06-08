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
      { value: "ko-KR-JiMinNeural", label: "JiMin — 여성 2" },
      { value: "ko-KR-InJoonNeural", label: "InJoon — 남성" },
      { value: "ko-KR-HyunsuNeural", label: "Hyunsu — 남성 2" },
    ],
  },
];

// 랜덤 보이스 풀 — 그룹 평탄화한 voiceId 배열. 매 발화마다 여기서 하나 뽑음.
export const TIKTOK_VOICE_IDS: string[] = TIKTOK_VOICES.flatMap((g) => g.voices.map((v) => v.value));
export const EDGE_VOICE_IDS: string[] = EDGE_VOICES.flatMap((g) => g.voices.map((v) => v.value));

// 제거된 한글 불가(한글X) 음성 ID — 저장된 설정이 이 값이면 기본 한국어 음성으로 마이그레이션.
// (목록 멤버십 검증이 아니라 "제거한 것만" 정확히 교체 — ko-KR-JiMinNeural 같은 정상 기본음성 리셋 방지.)
export const REMOVED_VOICE_IDS: ReadonlySet<string> = new Set<string>([
  // TikTok — Google Speech v2 한글X
  "gspeech:en-US:female", "gspeech:en-US:male", "gspeech:ja-JP:female", "gspeech:zh-CN:female",
  // TikTok — Google TTS 한글X
  "google:en-US", "google:en-GB", "google:en-GB-male", "google:de", "google:es", "google:es-US",
  "google:fr", "google:hi", "google:id", "google:it", "google:ja", "google:nl", "google:pl",
  "google:pt-BR", "google:ru", "google:zh-CN", "google:zh-HK", "google:zh-TW",
  // TikTok — 영어 (일반)
  "en_us_001", "en_us_002", "en_us_006", "en_us_007", "en_us_009", "en_us_010",
  "en_au_001", "en_au_002", "en_uk_001", "en_uk_003",
  // TikTok — 영어 (캐릭터/특수)
  "en_male_funny", "en_female_emotional", "en_male_narration", "en_male_cody",
  // TikTok — 영어 (Disney/특수 캐릭터)
  "en_us_ghostface", "en_us_chewbacca", "en_us_c3po", "en_us_stitch", "en_us_stormtrooper",
  "en_us_rocket", "en_female_madam_leota", "en_male_ghosthost", "en_male_pirate",
  // TikTok — 노래 (보컬)
  "en_random_singing", "en_female_f08_salut_damour", "en_male_m03_lobby", "en_male_m03_sunshine_soon",
  "en_female_f08_warmy_breeze", "en_female_ht_f08_glorious", "en_male_sing_funny_it_goes_up",
  "en_male_m2_xhxs_m03_silly", "en_female_ht_f08_wonderful_world",
  // TikTok — 일본어
  "jp_001", "jp_003", "jp_005", "jp_006",
  // TikTok — 기타 언어
  "fr_001", "fr_002", "de_001", "de_002", "es_002", "es_mx_002",
  "br_001", "br_003", "br_004", "br_005", "id_001",
  // Edge — 영어
  "en-US-AriaNeural", "en-US-JennyNeural", "en-US-GuyNeural", "en-US-DavisNeural",
  "en-GB-SoniaNeural", "en-GB-RyanNeural",
  // Edge — 일본어
  "ja-JP-NanamiNeural", "ja-JP-KeitaNeural",
  // Edge — 중국어
  "zh-CN-XiaoxiaoNeural", "zh-CN-YunxiNeural", "zh-TW-HsiaoChenNeural",
]);
