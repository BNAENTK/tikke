import { getDb } from "./db";

export interface AppSettings {
  theme: "dark";
  overlayPort: number;
  wsPort: number;
  soundEnabled: boolean;
  soundSimultaneous: boolean;   // true=동시재생, false=큐 모드
  soundMaxQueue: number;        // 최대 대기열 길이
  soundEmoteDedupeMs: number;   // 이모티콘 중복 방지 창 (ms, 0=비활성)

  // Telegram
  telegramEnabled: boolean;
  telegramBotToken: string;
  telegramChatId: string;
  telegramOnFollow: boolean;
  telegramOnGift: boolean;
  telegramOnSubscribe: boolean;
  telegramGiftMinDiamonds: number;

  // TTS
  ttsEnabled: boolean;
  ttsProvider: "webspeech" | "google" | "elevenlabs" | "naver" | "tiktok" | "edge" | "supertone" | "supertone-clone" | "tikketone" | "tikketonic" | "qwen3-tts";
  ttsVoiceName: string;
  ttsRate: number;
  ttsPitch: number;
  ttsVolume: number;
  ttsGoogleApiKey: string;
  ttsGoogleVoiceName: string;
  ttsGoogleLanguageCode: string;
  ttsElevenLabsApiKey: string;
  ttsElevenLabsVoiceId: string;
  ttsNaverClientId: string;
  ttsNaverClientSecret: string;
  ttsNaverSpeaker: string;
  ttsTiktokSessionId: string;
  ttsTiktokVoiceId: string;
  ttsReadUsername: boolean;
  ttsEventChat: boolean;
  ttsEventGift: boolean;
  ttsEventFollow: boolean;
  ttsEventMember: boolean;
  ttsEventShare: boolean;
  ttsEventSubscribe: boolean;
  ttsGiftMinDiamonds: number;
  ttsMaxTextLength: number;
  ttsProfanityFilter: boolean;
  ttsAllowNormal: boolean;
  ttsAllowFollowers: boolean;
  ttsAllowSubscribers: boolean;
  ttsAllowModerators: boolean;
  ttsAllowTeamMembers: boolean;
  ttsTeamMembersMinLevel: number;
  ttsAllowTopGifters: boolean;
  ttsTopGiftersTopN: number;
  ttsAllowMvpUsers: boolean;
  ttsMvpUsers: string;       // JSON 직렬화
  ttsBlockedUsers: string;   // JSON 직렬화
  ttsEdgeVoiceName: string;
  ttsSupertoneToken: string;
  ttsSupertoneVoiceId: string;
  ttsSupertoneCloneVoiceId: string;
  ttsSupertoneStyle: string;
  ttsSupertoneModel: string;
  ttsSupertoneLanguage: string;
  // Google Speech V2
  ttsGoogleSpeechV2Key: string;
  ttsGoogleSpeechV2Lang: string;
  ttsGoogleSpeechV2Gender: string;
  ttsGoogleSpeechV2Speed: number;
  ttsGoogleSpeechV2Pitch: number;
  // 이모지 필터
  ttsFilterEmoji: boolean;
  // Tikketone 로컬 보이스 클로닝
  ttsTikketoneVoiceId: string;
  // Qwen3-TTS 로컬 서버
  ttsQwenVoiceId: string;
  ttsQwenModelCustomPath: string;  // custom_voice 모델 경로
  ttsQwenModelBasePath: string;    // base (클로닝) 모델 경로
  // Tikketonic
  ttsTikketonicVoice: string;
  ttsTikketonicStyle: string;
  ttsTikketonicLang: string;
  ttsTikketonicSteps: number;
  ttsTypecastVoiceId: string;

  // Translation overlay
  translationProvider: "google" | "libre" | "papago";
  // 원어(STT 인식 언어). 한국어가 아니면 한국어가 번역 줄로 내려간다
  translationSourceLang: "ko" | "en" | "ja" | "zh-CN";
  translationShowOriginal: boolean;
  translationShowFlags: boolean;
  // false = 자막을 쌓지 않고 최신 한 줄만 표시 (구 설정, 하위호환)
  translationStackLines: boolean;
  // 쌓을 줄 수: 1=안쌓기 / 2 / 3
  translationMaxLines: number;
  translationLangEn: boolean;
  translationLangJa: boolean;
  translationLangZhCN: boolean;
  translationLangZhTW: boolean;
  translationLangFr: boolean;
  translationLangAr: boolean;
  translationLangTh: boolean;
  translationLangDe: boolean;
  translationLangEs: boolean;
  translationLangPt: boolean;
  translationLangRu: boolean;
  translationLangVi: boolean;
  translationLangId: boolean;
  translationFontSizeKo: number;
  translationFontSizeEn: number;
  translationFontSizeJa: number;
  translationFontSizeZhCN: number;
  translationFontSizeZhTW: number;
  translationFontSizeFr: number;
  translationFontSizeAr: number;
  translationFontSizeTh: number;
  translationFontSizeDe: number;
  translationFontSizeEs: number;
  translationFontSizePt: number;
  translationFontSizeRu: number;
  translationFontSizeVi: number;
  translationFontSizeId: number;
  translationColorKo: string;
  translationColorEn: string;
  translationColorJa: string;
  translationColorZhCN: string;
  translationColorZhTW: string;
  translationColorFr: string;
  translationColorAr: string;
  translationColorTh: string;
  translationColorDe: string;
  translationColorEs: string;
  translationColorPt: string;
  translationColorRu: string;
  translationColorVi: string;
  translationColorId: string;
  translationStrokeWidth: number;
  translationShadowBlur: number;
  translationShadowColor: string;
  translationBgOpacity: number;
  translationInterimOpacity: number;
  translationTextAlign: string;
  translationDisplayTimeoutMs: number;
  translationLibreUrl: string;
  translationPapagoProxyUrl: string;

  // Overlay display durations
  overlayChatDurationMs: number;
  overlayGiftDurationMs: number;
  overlayFireworksDurationMs: number;
  overlayMarqueeDurationMs: number;
  overlayTranslationDurationMs: number;
  cloudOverlayRoomKey: string;

  // dB Meter
  dbMeterEnabled: boolean;
  dbMeterThreshold: number;
  dbMeterAlarmEnabled: boolean;
  dbMeterAlarmCooldownMs: number;
  dbMeterAlarmSoundId: string;

  // Connection
  lastConnectedUsername: string;
  /** 이 PC 에서 TikTok 연결에 한 번이라도 성공했는가 — 초기 설정 게이트 해제 조건 */
  tiktokConnectedOnce: boolean;
  recentUsernames: string; // JSON 배열
  autoConnect: boolean;
  autoConnectIntervalMs: number; // 폴링 간격 (ms), 기본 30000

  // Overlay UI 상태
  overlaySelectedVariants: string; // JSON 객체 {cardId: variantId}

  // STT (Speech-to-Text)
  speechGoogleApiKey: string;

  // Minecraft RCON
  minecraftEnabled: boolean;
  minecraftHost: string;
  minecraftPort: number;
  minecraftPassword: string;
  minecraftOnFollow: boolean;
  minecraftOnGift: boolean;
  minecraftOnSubscribe: boolean;
  minecraftGiftMinDiamonds: number;
  minecraftCmdFollow: string;
  minecraftCmdGift: string;
  minecraftCmdSubscribe: string;

  // GTA Online Bridge
  gtaEnabled: boolean;
  gtaUrl: string;
  gtaSecret: string;
  gtaOnFollow: boolean;
  gtaOnGift: boolean;
  gtaOnSubscribe: boolean;
  gtaGiftMinDiamonds: number;
  gtaGiftWebhooks: string;
  autoLaunch: boolean; // PC 시작 시 자동 실행 (OS 로그인 항목과 동기)
  // 리그·매치정보 등 틱톡 전용 화면은 이 값으로 숨긴다.
  platform: "tiktok" | "youtube";
  // 통합 채팅에 함께 띄울 트위치 채널(선택). 비면 안 붙는다.
  // 선물 목록 자동 수집. 부팅 시 켜지고, 선물 브라우저에서 끄면 다음 실행에도 꺼진 채 남는다.
  tikfinityGiftAutoStart: boolean;
  giftVideoFiles: string; // JSON — 선물 영상 규칙용 업로드 영상 목록 [{id,name,file}]
  menuBoardData: string;
  interactionCarouselData: string;
  // 오버레이 폰트
  fontAnimLatin: string;
  fontAnimKorean: string;
  fontEventLatin: string;
  fontEventKorean: string;
  fontMenuLatin: string;
  fontMenuKorean: string;
  fontCaptionLatin: string;
  fontCaptionKorean: string;
  // MVP 전용 TTS
  ttsMvpProvider: string;
  ttsMvpVoiceName: string;
  ttsMvpTiktokVoiceId: string;
  ttsMvpNaverClientId: string;
  ttsMvpNaverClientSecret: string;
  ttsMvpNaverSpeaker: string;
  // 벌칙머신 슬롯
  slotMachineTitle: string;
  slotMachineItems: string;
  slotMachineSpinMs: number;
  // 룰렛 (드럼 + 원형 공통, *Circular 접미사로 원형 변형)
  rouletteItems: string;                 // JSON RouletteItem[]
  rouletteCircularItems: string;         // JSON RouletteItem[]
  rouletteName: string;
  rouletteCircularName: string;
  rouletteFontSize: number;
  rouletteCircularFontSize: number;
  rouletteSpinDuration: number;
  rouletteCircularSpinDuration: number;
  rouletteGiftTrigger: number;
  rouletteCircularGiftTrigger: number;
  rouletteTheme: number;
  // 시그니처 룰렛 — 배너·음원 목록과 선물 트리거
  sigRouletteItems: string;              // JSON SigRouletteItem[] (services/sig-roulette.ts)
  sigRouletteGiftTrigger: number;
  sigRouletteSpinDuration: number;
  // TikTok Studio 쿠키 (랭킹 수집용)
  tiktokStudioCookies: string;
  // TikTok 세션 ID
  tiktokSessionId: string;
  // 수집 세션 자동 갱신용 시크릿. 운영자 설치본에만 값이 있고, 비어 있으면 아무것도 보내지 않는다.
  // (일반 사용자의 틱톡 세션은 절대 서버로 나가지 않는다)
  rankSessionSecret: string;
  // TikTok 데이터센터 (alisg/useast1a/useast2a)
  tiktokTargetIdc: string;
  // 이 IP/지역에서 extended gift info API가 403 → 처음부터 끄고 연결(재연결 생략). 한 번 403나면 true.
  tiktokExtendedGiftFailed: boolean;
  appPresets: string; // JSON — 프리셋 배열
  // 가상 코호스트 AI (N15)
  cohostEnabled: boolean;
  cohostProvider: string; // "gemini" (기본 무료) | "groq" (무료) | "openai" (유료)
  cohostApiKey: string;
  cohostPersona: string;
  cohostTriggerMode: string; // "keyword" | "interval" | "auto"
  cohostTriggerWord: string;
  cohostIntervalSec: number;
  cohostMinChatGapSec: number;
  cohostMaxResponseChars: number;
  cohostVoiceProvider: string; // "edge" | "tikketonic"
  cohostVoiceId: string;
  // N5 — AI 자동 인사
  cohostGreetEnabled: boolean;
  cohostGreetMinTier: string; // regular | vip | legend
  cohostGreetGapSec: number;
  cohostGreetPersona: string;
  // 음성 명령 (N23)
  voiceCommandEnabled: boolean;
  voiceCommandWakeWord: string;
  voiceCommandList: string; // JSON Command[]
  // P2 — 다중 룸 관찰
  watchedRooms: string; // JSON WatchedRoom[]
  // GiftFx
  giftFxVolume: number;
  // 선물 낚시(트롤) — 20개 링크 이름 JSON 배열
  trollGiftLinkNames: string;
  // 블록 스트림 — {active, triggerMode, triggerGiftIds, bombs:[{giftId,pct,name}]} JSON
  blockStreamConfig: string;
  // 진화 펫 다이아 임계값
  petDiamond1: number; // 부화
  petDiamond2: number; // 새끼
  petDiamond3: number; // 성체
  petDiamond4: number; // 신화
  anchorBadgeUsername: string; // 앵커 리그 배지 오버레이 대상 아이디
  anchorBadgeTheme: string;     // 테마 변형 (pop/neon/gold/dark/clean — 전부 리그 팝 베이스)
  anchorBadgeScale: number;     // 크기 비율
  anchorBadgeShowTier: boolean;  // 표시 항목 — 티어 + 조각 젬 줄
  anchorBadgeShowTime: boolean;  // 표시 항목 — 라운드 남은시간 줄
  /**
   * 외부 플랫폼 연동(유튜브·투네이션·펀네이션) 저장값 — JSON `{ [key]: { input, on } }`.
   * 투네이션 알림창 주소처럼 남의 알림을 열 수 있는 키가 들어 있어 클라우드 동기화에서 뺀다(cloud-sync EXCLUDE_KEYS).
   */
  extSources: string;
  /** 외부 후원 원화 → 코인 환산(원 / 코인 1개). 0 이면 코인 0 으로 넣는다. 기본 7(유케 환산표와 같음). */
  extKrwPerCoin: number;
  // TikTok 서명 API 키 (EulerStream) — 익명 쿼터 429 회피용, 빈 값=익명
  tiktokSignApiKey: string;
  /** 앱 자체 서명으로 연결 시도(실패 시 기존 경로로 폴백). */
  tiktokSelfSign: boolean;
  /** 앱 UI 언어 — "ko" | "ja" | "en" */
  appLanguage: string;
  // 유튜브 신청곡
  songRequestEnabled: boolean;
  songRequestCommand: string;        // 채팅 명령어 (기본 !신청)
  songRequestCooldownSec: number;    // 사용자당 쿨다운
  songRequestMaxQueue: number;       // 큐 길이 상한
  songRequestPerUser: number;        // 1인당 대기 곡 수
  songRequestMaxDurationSec: number; // 곡 길이 상한
  /** 신청 등급 — all(기본) | follower | team | subscriber | top_gifter | moderator */
  songRequestPermission: string;
  songRequestGiftEnabled: boolean;   // 선물 티켓제
  songRequestGiftMinCoins: number;   // 티켓 지급 기준 코인
  /** 티켓 지급 판정 — "coins"(코인 기준) | "gifts"(지정 선물만) | "either"(둘 중 하나) */
  songRequestGiftMatch: string;
  songRequestGiftIds: string;        // JSON — [{giftId, giftName}]
  /** 스트림덱 액션 URL 토큰 — 비어 있으면 첫 사용 때 생성된다 */
  deckToken: string;
  /** 덱 슬롯 배치 (JSON: 슬롯 index → 액션 id) */
  deckLayout: string;
  // 시맨틀 게임 참가 자격 — all=전체, follower=팔로워 이상, team=팀 멤버만
  semantleMinRole: "all" | "follower" | "team";
  // 시맨틀 오버레이 배경 투명도 0~1 (1=불투명)
  semantleBgOpacity: number;
  // 초성퀴즈 오버레이 배경 투명도 0~1 (1=불투명)
  choseongBgOpacity: number;
  // 초성퀴즈 참가 자격 — all=전체, follower=팔로워 이상, team=팀 멤버만
  choseongMinRole: "all" | "follower" | "team";
  // 사과게임 오버레이 배경 투명도 0~1 + 참가 자격 + 제한시간(초) + 선물별 시간 규칙(JSON, 초는 음수 가능)
  fruitBoxBgOpacity: number;
  fruitBoxMinRole: "all" | "follower" | "team";
  fruitBoxDurationSec: number;
  // 사과게임 오버레이 보드 배율 (%) — 50~250
  fruitBoxScale: number;
  fruitBoxGiftRules: string;
  // 그림 퀴즈 오버레이 배경 투명도 0~1 + 참가 자격
  drawQuizBgOpacity: number;
  drawQuizMinRole: "all" | "follower" | "team";
  // CRM 등급(단골/VIP/레전드) 기준 — 다이아/방문 둘 중 하나만 충족해도 승급, 0=조건 미사용
  crmTierRegularDiamonds: number;
  crmTierRegularVisits: number;
  crmTierVipDiamonds: number;
  crmTierVipVisits: number;
  crmTierLegendDiamonds: number;
  crmTierLegendVisits: number;
  // 자동 좋아요 (입력 자동화 — 더블클릭 + 키 입력)
  autoLikeClickEnabled: boolean;
  autoLikeClickPerTenSec: number;
  autoLikeKeyEnabled: boolean;
  autoLikeKeyPerTenSec: number;
  autoLikeKey: string;
  autoLikeCountdownSec: number;
  autoLikeAutoStopMin: number;  // 0=무제한
  autoLikeHotkey: string;       // 비상 정지 전역 단축키
}

const DEFAULTS: AppSettings = {
  theme: "dark",
  overlayPort: 18181,
  wsPort: 18182,
  soundEnabled: true,
  soundSimultaneous: false,
  soundMaxQueue: 1000,
  soundEmoteDedupeMs: 0,

  telegramEnabled: false,
  telegramBotToken: "",
  telegramChatId: "",
  telegramOnFollow: true,
  telegramOnGift: true,
  telegramOnSubscribe: true,
  telegramGiftMinDiamonds: 0,

  ttsEnabled: false,
  ttsProvider: "tiktok",
  ttsVoiceName: "",
  ttsRate: 1.0,
  ttsPitch: 1.0,
  ttsVolume: 1.0,
  ttsGoogleApiKey: "",
  ttsGoogleVoiceName: "ko-KR-Standard-A",
  ttsGoogleLanguageCode: "ko-KR",
  ttsElevenLabsApiKey: "",
  ttsElevenLabsVoiceId: "",
  ttsNaverClientId: "",
  ttsNaverClientSecret: "",
  ttsNaverSpeaker: "nara",
  ttsTiktokSessionId: "",
  ttsTiktokVoiceId: "kr_002",
  ttsReadUsername: false,
  ttsEventChat: true,
  ttsEventGift: true,
  ttsEventFollow: false,
  ttsEventMember: false,
  ttsEventShare: false,
  ttsEventSubscribe: false,
  ttsGiftMinDiamonds: 0,
  ttsMaxTextLength: 50,
  ttsProfanityFilter: false,
  ttsAllowNormal: false,
  ttsAllowFollowers: false,
  ttsAllowSubscribers: true,
  ttsAllowModerators: true,
  ttsAllowTeamMembers: true,
  ttsTeamMembersMinLevel: 1,
  ttsAllowTopGifters: true,
  ttsTopGiftersTopN: 3,
  ttsAllowMvpUsers: false,
  ttsMvpUsers: "[]",
  ttsBlockedUsers: "[]",
  ttsEdgeVoiceName: "ko-KR-SunHiNeural",
  ttsSupertoneToken: "",
  ttsSupertoneVoiceId: "",
  ttsSupertoneCloneVoiceId: "",
  ttsSupertoneStyle: "",
  ttsSupertoneModel: "sona_speech_1",
  ttsSupertoneLanguage: "ko",
  ttsGoogleSpeechV2Key: "",
  ttsGoogleSpeechV2Lang: "ko-KR",
  ttsGoogleSpeechV2Gender: "female",
  ttsGoogleSpeechV2Speed: 0.50,
  ttsGoogleSpeechV2Pitch: 0.50,
  ttsFilterEmoji: false,
  ttsTikketoneVoiceId: "",
  ttsQwenVoiceId: "default",
  ttsQwenModelCustomPath: "C:/models/qwen3-tts",
  ttsQwenModelBasePath: "C:/models/tikketone-base",
  ttsTikketonicVoice: "M1",
  ttsTikketonicStyle: "",
  ttsTikketonicLang: "ko",
  ttsTikketonicSteps: 8,
  ttsTypecastVoiceId: "",

  translationProvider: "google",
  translationSourceLang: "ko",
  translationShowOriginal: true,
  translationShowFlags: true,
  translationStackLines: true,
  translationMaxLines: 3,
  translationLangEn: true,
  translationLangJa: true,
  translationLangZhCN: true,
  translationLangZhTW: false,
  translationLangFr: false,
  translationLangAr: false,
  translationLangTh: false,
  translationLangDe: false,
  translationLangEs: false,
  translationLangPt: false,
  translationLangRu: false,
  translationLangVi: false,
  translationLangId: false,
  translationFontSizeKo: 28,
  translationFontSizeEn: 24,
  translationFontSizeJa: 22,
  translationFontSizeZhCN: 22,
  translationFontSizeZhTW: 22,
  translationFontSizeFr: 24,
  translationFontSizeAr: 24,
  translationFontSizeTh: 22,
  translationFontSizeDe: 24,
  translationFontSizeEs: 24,
  translationFontSizePt: 24,
  translationFontSizeRu: 24,
  translationFontSizeVi: 24,
  translationFontSizeId: 24,
  translationColorKo: "#FFFFFF",
  translationColorEn: "#A7F3D0",
  translationColorJa: "#BAE6FD",
  translationColorZhCN: "#FDE68A",
  translationColorZhTW: "#FCD34D",
  translationColorFr: "#C4B5FD",
  translationColorAr: "#FCA5A5",
  translationColorTh: "#86EFAC",
  translationColorDe: "#FDE68A",
  translationColorEs: "#FCA5A5",
  translationColorPt: "#86EFAC",
  translationColorRu: "#C4B5FD",
  translationColorVi: "#BAE6FD",
  translationColorId: "#A7F3D0",
  translationStrokeWidth: 2,
  translationShadowBlur: 6,
  translationShadowColor: "#000000",
  translationBgOpacity: 50,
  translationInterimOpacity: 55,
  translationTextAlign: "left",
  translationDisplayTimeoutMs: 10000,
  translationLibreUrl: "https://libretranslate.com",
  translationPapagoProxyUrl: "",

  speechGoogleApiKey: "",

  minecraftEnabled: false,
  minecraftHost: "localhost",
  minecraftPort: 25575,
  minecraftPassword: "",
  minecraftOnFollow: true,
  minecraftOnGift: true,
  minecraftOnSubscribe: true,
  minecraftGiftMinDiamonds: 0,
  minecraftCmdFollow: "tellraw @a [\"\",{\"text\":\"[Tikke] \",\"color\":\"yellow\"},{\"text\":\"{nickname}\",\"color\":\"green\"},{\"text\":\"님이 팔로우!\",\"color\":\"white\"}]",
  minecraftCmdGift: "tellraw @a [\"\",{\"text\":\"[Tikke] \",\"color\":\"yellow\"},{\"text\":\"{nickname}\",\"color\":\"gold\"},{\"text\":\"님 {giftName} ◈{diamonds} 선물!\",\"color\":\"white\"}]",
  minecraftCmdSubscribe: "tellraw @a [\"\",{\"text\":\"[Tikke] \",\"color\":\"yellow\"},{\"text\":\"{nickname}\",\"color\":\"aqua\"},{\"text\":\"님이 구독!\",\"color\":\"white\"}]",

  gtaEnabled: false,
  gtaUrl: "http://localhost:8088/tikke",
  gtaSecret: "",
  gtaOnFollow: true,
  gtaOnGift: true,
  gtaOnSubscribe: true,
  gtaGiftMinDiamonds: 0,
  gtaGiftWebhooks: "",
  autoLaunch: false,
  platform: "tiktok",
  tikfinityGiftAutoStart: true,
  giftVideoFiles: "",
  menuBoardData: "",
  interactionCarouselData: "",
  fontAnimLatin: "",
  fontAnimKorean: "",
  fontEventLatin: "",
  fontEventKorean: "",
  fontMenuLatin: "",
  fontMenuKorean: "",
  fontCaptionLatin: "",
  fontCaptionKorean: "",
  ttsMvpProvider: "",
  ttsMvpVoiceName: "",
  ttsMvpTiktokVoiceId: "kr_002",
  ttsMvpNaverClientId: "",
  ttsMvpNaverClientSecret: "",
  ttsMvpNaverSpeaker: "nara",

  overlayChatDurationMs: 0,
  overlayGiftDurationMs: 6000,
  overlayFireworksDurationMs: 3000,
  overlayMarqueeDurationMs: 8000,
  overlayTranslationDurationMs: 10000,

  cloudOverlayRoomKey: "",

  dbMeterEnabled: false,
  dbMeterThreshold: -20,
  dbMeterAlarmEnabled: true,
  dbMeterAlarmCooldownMs: 3000,
  dbMeterAlarmSoundId: "default",

  lastConnectedUsername: "",
  tiktokConnectedOnce: false,
  recentUsernames: "[]",
  autoConnect: false,
  autoConnectIntervalMs: 30000,
  overlaySelectedVariants: "{}",
  slotMachineTitle: "",
  slotMachineItems: "😈 벌칙 1 (30)\n🔥 벌칙 2 (25)\n💀 벌칙 3 (20)\n🍀 행운 (15)\n✨ 면제 (10)",
  slotMachineSpinMs: 2400,
  rouletteItems: '[{"id":"r1","name":"당첨 1","bgColor":"","textColor":"","weight":10,"trigger":""},{"id":"r2","name":"당첨 2","bgColor":"","textColor":"","weight":20,"trigger":""},{"id":"r3","name":"당첨 3","bgColor":"","textColor":"","weight":30,"trigger":""},{"id":"r4","name":"꽝","bgColor":"","textColor":"","weight":30,"trigger":""},{"id":"r5","name":"한번 더","bgColor":"","textColor":"","weight":10,"trigger":""}]',
  rouletteCircularItems: '[{"id":"r1","name":"당첨 1","bgColor":"","textColor":"","weight":10,"trigger":""},{"id":"r2","name":"당첨 2","bgColor":"","textColor":"","weight":20,"trigger":""},{"id":"r3","name":"당첨 3","bgColor":"","textColor":"","weight":30,"trigger":""},{"id":"r4","name":"꽝","bgColor":"","textColor":"","weight":30,"trigger":""},{"id":"r5","name":"한번 더","bgColor":"","textColor":"","weight":10,"trigger":""}]',
  rouletteName: "",
  rouletteCircularName: "",
  rouletteFontSize: 40,
  rouletteCircularFontSize: 25,
  rouletteSpinDuration: 4200,
  rouletteCircularSpinDuration: 4500,
  rouletteGiftTrigger: 0,
  rouletteCircularGiftTrigger: 0,
  rouletteTheme: 5,
  sigRouletteItems: "",
  sigRouletteGiftTrigger: 0,
  sigRouletteSpinDuration: 5000,
  tiktokStudioCookies: "",
  tiktokSessionId: "",
  rankSessionSecret: "",
  tiktokTargetIdc: "alisg",
  tiktokExtendedGiftFailed: false,
  appPresets: "[]",
  cohostEnabled: false,
  cohostProvider: "gemini",
  cohostApiKey: "",
  cohostPersona: "당신은 친근하고 재치 있는 라이브 방송 보조 진행자입니다. 시청자 채팅에 짧고 자연스러운 한국어로 응답하세요. 1~2문장 이내. 이모지 사용 가능하지만 절제. 라이브 분위기를 띄우는 데 집중.",
  cohostTriggerMode: "keyword",
  cohostTriggerWord: "코호스트",
  cohostIntervalSec: 90,
  cohostMinChatGapSec: 8,
  cohostMaxResponseChars: 80,
  cohostVoiceProvider: "edge",
  cohostVoiceId: "ko-KR-SunHiNeural",
  cohostGreetEnabled: false,
  cohostGreetMinTier: "regular",
  cohostGreetGapSec: 10,
  cohostGreetPersona: "당신은 라이브 방송 보조 진행자입니다. 단골 시청자 입장 시 짧고 따뜻하게 1문장으로 환영해 주세요. 닉네임을 호명하고 그 사람의 방문 횟수/등급을 자연스럽게 언급. 거창하지 않게 친근하게.",
  voiceCommandEnabled: false,
  voiceCommandWakeWord: "틱케",
  voiceCommandList: "",
  watchedRooms: "[]",
  giftFxVolume: 1,
  trollGiftLinkNames: "",
  blockStreamConfig: "",
  petDiamond1: 100,
  petDiamond2: 500,
  petDiamond3: 2000,
  petDiamond4: 5000,
  anchorBadgeUsername: "",
  anchorBadgeTheme: "pop",
  anchorBadgeScale: 1,
  anchorBadgeShowTier: true,
  anchorBadgeShowTime: true,
  extSources: "{}",
  extKrwPerCoin: 7,
  tiktokSignApiKey: "",
  tiktokSelfSign: true,
  appLanguage: "ko",
  songRequestEnabled: false,
  songRequestCommand: "!신청",
  songRequestCooldownSec: 60,
  songRequestMaxQueue: 20,
  songRequestPerUser: 1,
  songRequestMaxDurationSec: 600,
  songRequestPermission: "all",
  songRequestGiftEnabled: false,
  songRequestGiftMinCoins: 100,
  songRequestGiftMatch: "coins",
  songRequestGiftIds: "[]",
  deckToken: "",
  deckLayout: "",
  semantleMinRole: "all",
  semantleBgOpacity: 0.82,
  choseongBgOpacity: 0.9,
  choseongMinRole: "all",
  drawQuizBgOpacity: 0.9,
  drawQuizMinRole: "all",
  fruitBoxBgOpacity: 0.9,
  fruitBoxMinRole: "all",
  fruitBoxDurationSec: 120,
  fruitBoxScale: 100,
  fruitBoxGiftRules: "[]",
  crmTierRegularDiamonds: 1000,
  crmTierRegularVisits: 3,
  crmTierVipDiamonds: 30000,
  crmTierVipVisits: 20,
  crmTierLegendDiamonds: 100000,
  crmTierLegendVisits: 0,
  autoLikeClickEnabled: true,
  autoLikeClickPerTenSec: 40,
  autoLikeKeyEnabled: true,
  autoLikeKeyPerTenSec: 40,
  autoLikeKey: "L",
  autoLikeCountdownSec: 3,
  autoLikeAutoStopMin: 30,
  autoLikeHotkey: "CommandOrControl+Shift+F9",
};

export function getSetting<K extends keyof AppSettings>(key: K): AppSettings[K] {
  const db = getDb();
  const raw = db.getSettings(key);
  if (raw === undefined) return DEFAULTS[key];
  try {
    return JSON.parse(raw) as AppSettings[K];
  } catch {
    return DEFAULTS[key];
  }
}

// 설정 변경 알림 — index.ts에서 클라우드 자동 push 연결(직접 import 시 순환 의존 발생)
let onSettingChanged: (() => void) | null = null;
export function setOnSettingChanged(cb: (() => void) | null): void {
  onSettingChanged = cb;
}

export function setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
  const db = getDb();
  db.setSettings(key, JSON.stringify(value));
  onSettingChanged?.();
}

export function getAllSettings(): AppSettings {
  const keys = Object.keys(DEFAULTS) as Array<keyof AppSettings>;
  const out = Object.fromEntries(keys.map((k) => [k, getSetting(k)] as const)) as Record<string, unknown>;
  // DEFAULTS에 없는 동적 키(오버레이별 설정 등)도 포함 — setSetting은 임의 키를 저장하는데
  // getAll이 DEFAULTS 키만 돌려주면 페이지 리마운트 때 저장값이 안 읽혀 "설정 초기화"로 보임.
  for (const { key, value } of getDb().getAllSettingsRows()) {
    if (key in out) continue;
    try { out[key] = JSON.parse(value); } catch { /* 손상 값 무시 */ }
  }
  return out as unknown as AppSettings;
}
