import { create } from "zustand";

export type TTSProvider = "webspeech" | "tiktok" | "edge" | "supertone" | "supertone-clone" | "tikketone" | "tikketonic" | "qwen3-tts" | "typecast";

// MVP 사용자별 개별 TTS 설정
export interface MvpUser {
  uniqueId: string;
  provider: TTSProvider | "";
  voiceName: string;
  edgeVoiceName: string;
  tiktokVoiceId: string;
  supertoneVoiceId: string;
  supertoneCloneVoiceId: string;
  supertoneStyle: string;
  supertoneLanguage: string;
  supertoneModel: string;
  rate: number;
  pitch: number;
  volume: number;
  // 메인 엔진 패널과 동일 구성을 위해 — 로그인/토큰·엔진별 필드 (빈 값이면 전역 설정으로 폴백)
  tiktokSessionId: string;
  supertoneToken: string;
  tikketoneVoiceId: string;
  qwenVoiceId: string;
  qwenModelCustomPath: string;
  qwenModelBasePath: string;
  tikketonicVoice: string;
  tikketonicStyle: string;
  tikketonicLang: string;
  tikketonicSteps: number;
  googleSpeechV2Key: string;
  googleSpeechV2Lang: string;
  googleSpeechV2Gender: "female" | "male";
  googleSpeechV2Speed: number;
  googleSpeechV2Pitch: number;
}

export const DEFAULT_MVP_USER: Omit<MvpUser, "uniqueId"> = {
  provider: "",
  voiceName: "",
  edgeVoiceName: "ko-KR-SunHiNeural",
  tiktokVoiceId: "gspeech:ko-KR:female",
  supertoneVoiceId: "",
  supertoneCloneVoiceId: "",
  supertoneStyle: "",
  supertoneLanguage: "ko",
  supertoneModel: "",
  rate: 1.0,
  pitch: 1.0,
  volume: 1.0,
  tiktokSessionId: "",
  supertoneToken: "",
  tikketoneVoiceId: "",
  qwenVoiceId: "default",
  qwenModelCustomPath: "C:/models/qwen3-tts",
  qwenModelBasePath: "C:/models/tikketone-base",
  tikketonicVoice: "M1",
  tikketonicStyle: "",
  tikketonicLang: "ko",
  tikketonicSteps: 8,
  googleSpeechV2Key: "",
  googleSpeechV2Lang: "ko-KR",
  googleSpeechV2Gender: "female",
  googleSpeechV2Speed: 0.50,
  googleSpeechV2Pitch: 0.50,
};

export interface TTSConfig {
  enabled: boolean;
  provider: TTSProvider;
  // Web Speech API
  voiceName: string;
  rate: number;
  pitch: number;
  volume: number;
  // TikTok TTS
  tiktokSessionId: string;
  tiktokVoiceId: string;
  // Microsoft Edge TTS
  edgeVoiceName: string;
  // Supertone TTS
  supertoneToken: string;
  supertoneVoiceId: string;
  supertoneCloneVoiceId: string;
  supertoneStyle: string;
  supertoneModel: string;
  supertoneLanguage: string;
  // Tikketone 로컬 보이스 클로닝
  tikketoneVoiceId: string;
  // Qwen3-TTS 로컬 서버
  qwenVoiceId: string;
  qwenModelCustomPath: string;
  qwenModelBasePath: string;
  // Typecast (무료 체험 — Worker 프록시)
  typecastVoiceId: string;
  // Tikketonic 로컬 TTS
  tikketonicVoice: string;
  tikketonicStyle: string;
  tikketonicLang: string;
  tikketonicSteps: number;
  // Google Speech API v2
  googleSpeechV2Key: string;
  googleSpeechV2Lang: string;
  googleSpeechV2Gender: "female" | "male";
  googleSpeechV2Speed: number;
  googleSpeechV2Pitch: number;
  // 랜덤 보이스 — 켜면 매 발화마다 현재 provider 음성 풀에서 무작위 선택(TikTok/Edge/브라우저 음성만 지원)
  randomVoice: boolean;
  // Common
  readUsername: boolean;
  eventChat: boolean;
  eventGift: boolean;
  eventFollow: boolean;
  eventMember: boolean;
  eventShare: boolean;
  eventSubscribe: boolean;
  giftMinDiamonds: number;
  maxTextLength: number;
  profanityFilter: boolean;
  filterEmoji: boolean;
  // Allowed Users
  allowNormal: boolean;
  allowFollowers: boolean;
  allowSubscribers: boolean;
  allowModerators: boolean;
  allowTeamMembers: boolean;
  teamMembersMinLevel: number;
  allowTopGifters: boolean;
  topGiftersTopN: number;
  allowMvpUsers: boolean;
  // MVP 사용자별 개별 설정
  mvpUsers: MvpUser[];
  // TTS 차단 시청자
  blockedUsers: string[];
}

export interface TTSQueueItem {
  id: string;
  text: string;
  eventType: string;
  timestamp: number;
  isMvp?: boolean;
  mvpUniqueId?: string; // MVP 큐에서 어떤 사용자 설정을 쓸지
}

export const TTS_CONFIG_DEFAULTS: TTSConfig = {
  enabled: true,
  provider: "tiktok",
  voiceName: "",
  rate: 1.0,
  pitch: 1.0,
  volume: 1.0,
  tiktokSessionId: "",
  tiktokVoiceId: "gspeech:ko-KR:female",
  edgeVoiceName: "ko-KR-SunHiNeural",
  supertoneToken: "",
  supertoneVoiceId: "",
  supertoneCloneVoiceId: "",
  supertoneStyle: "",
  supertoneModel: "sona_speech_1",
  supertoneLanguage: "ko",
  tikketoneVoiceId: "",
  qwenVoiceId: "default",
  qwenModelCustomPath: "C:/models/qwen3-tts",
  qwenModelBasePath: "C:/models/tikketone-base",
  tikketonicVoice: "M1",
  tikketonicStyle: "",
  tikketonicLang: "ko",
  tikketonicSteps: 8,
  typecastVoiceId: "",
  googleSpeechV2Key: "",
  googleSpeechV2Lang: "ko-KR",
  googleSpeechV2Gender: "female",
  googleSpeechV2Speed: 0.50,
  googleSpeechV2Pitch: 0.50,
  randomVoice: false,
  readUsername: false,
  eventChat: true,
  eventGift: false,
  eventFollow: false,
  eventMember: false,
  eventShare: false,
  eventSubscribe: false,
  giftMinDiamonds: 0,
  maxTextLength: 100,
  profanityFilter: false,
  filterEmoji: false,
  allowNormal: false,
  allowFollowers: false,
  allowSubscribers: true,
  allowModerators: true,
  allowTeamMembers: true,
  teamMembersMinLevel: 1,
  allowTopGifters: true,
  topGiftersTopN: 3,
  allowMvpUsers: false,
  mvpUsers: [],
  blockedUsers: [],
};

const MAX_QUEUE_SIZE = 30;
// 스테일 드롭 — 재생 차례에 이만큼(20초) 넘게 큐에서 기다린 항목은 스킵.
// 묵은 채팅 대신 현재 채팅을 따라가게 해 체감 지연을 줄임.
const STALE_MS = 20_000;

// 버려진 발화 집계 — 이 두 곳이 코드에서 유일하게 "무조건 조용히 버리는" 지점이다.
// 둘 다 로그가 없어 "TTS가 가끔 안 나온다"의 원인인지 아닌지를 가릴 수가 없었다.
// 화면에 숫자로 띄워 다음 제보를 "가끔"이 아니라 수치로 받는다.
export const ttsDropStats = { stale: 0, overflow: 0 };

interface TTSStore {
  config: TTSConfig;
  // 일반 큐
  queue: TTSQueueItem[];
  speaking: boolean;
  currentItem: TTSQueueItem | null;
  loaded: boolean;
  // MVP 독립 큐
  mvpQueue: TTSQueueItem[];
  mvpSpeaking: boolean;
  mvpCurrentItem: TTSQueueItem | null;

  setConfig: (patch: Partial<TTSConfig>) => void;
  enqueue: (item: TTSQueueItem) => void;
  dequeue: () => TTSQueueItem | undefined;
  clearQueue: () => void;
  setSpeaking: (speaking: boolean) => void;
  setCurrentItem: (item: TTSQueueItem | null) => void;
  setLoaded: (loaded: boolean) => void;
  enqueueMvp: (item: TTSQueueItem) => void;
  dequeueMvp: () => TTSQueueItem | undefined;
  clearMvpQueue: () => void;
  setMvpSpeaking: (speaking: boolean) => void;
  setMvpCurrentItem: (item: TTSQueueItem | null) => void;
}

export const useTTSStore = create<TTSStore>((set, get) => ({
  config: { ...TTS_CONFIG_DEFAULTS },
  queue: [],
  speaking: false,
  currentItem: null,
  loaded: false,
  mvpQueue: [],
  mvpSpeaking: false,
  mvpCurrentItem: null,

  setConfig: (patch) =>
    set((s) => ({ config: { ...s.config, ...patch } })),

  enqueue: (item) =>
    set((s) => {
      const queue = [...s.queue, item];
      if (queue.length > MAX_QUEUE_SIZE) {
        ttsDropStats.overflow += queue.length - MAX_QUEUE_SIZE;
        console.warn(`[tts] overflow drop — 큐 상한 ${MAX_QUEUE_SIZE} 초과, 누적 ${ttsDropStats.overflow}건`);
      }
      return { queue: queue.slice(-MAX_QUEUE_SIZE) };
    }),

  dequeue: () => {
    const now = Date.now();
    // 앞쪽의 묵은(20초+ 대기) 항목 스킵 → 현재 채팅만 재생
    let q = get().queue;
    let dropped = 0;
    while (q.length > 0 && now - q[0].timestamp > STALE_MS) { q = q.slice(1); dropped++; }
    if (dropped) {
      ttsDropStats.stale += dropped;
      console.warn(`[tts] stale drop ${dropped}건 — ${STALE_MS / 1000}초 초과 대기, 누적 ${ttsDropStats.stale}건`);
    }
    if (q.length === 0) { if (dropped) set({ queue: [] }); return undefined; }
    const [first, ...rest] = q;
    set({ queue: rest });
    return first;
  },

  clearQueue: () => set({ queue: [] }),
  setSpeaking: (speaking) => set({ speaking }),
  setCurrentItem: (item) => set({ currentItem: item }),
  setLoaded: (loaded) => set({ loaded }),

  enqueueMvp: (item) =>
    set((s) => {
      const mvpQueue = [...s.mvpQueue, item];
      if (mvpQueue.length > MAX_QUEUE_SIZE) {
        ttsDropStats.overflow += mvpQueue.length - MAX_QUEUE_SIZE;
        console.warn(`[tts] overflow drop(mvp) — 큐 상한 ${MAX_QUEUE_SIZE} 초과, 누적 ${ttsDropStats.overflow}건`);
      }
      return { mvpQueue: mvpQueue.slice(-MAX_QUEUE_SIZE) };
    }),

  dequeueMvp: () => {
    const now = Date.now();
    let q = get().mvpQueue;
    let dropped = 0;
    while (q.length > 0 && now - q[0].timestamp > STALE_MS) { q = q.slice(1); dropped++; }
    if (dropped) {
      ttsDropStats.stale += dropped;
      console.warn(`[tts] stale drop(mvp) ${dropped}건 — ${STALE_MS / 1000}초 초과 대기, 누적 ${ttsDropStats.stale}건`);
    }
    if (q.length === 0) { if (dropped) set({ mvpQueue: [] }); return undefined; }
    const [first, ...rest] = q;
    set({ mvpQueue: rest });
    return first;
  },

  clearMvpQueue: () => set({ mvpQueue: [] }),
  setMvpSpeaking: (mvpSpeaking) => set({ mvpSpeaking }),
  setMvpCurrentItem: (mvpCurrentItem) => set({ mvpCurrentItem }),
}));
