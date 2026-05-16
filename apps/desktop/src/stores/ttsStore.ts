import { create } from "zustand";

export type TTSProvider = "webspeech" | "tiktok" | "naver" | "edge" | "google-cloud";

// MVP 사용자별 개별 TTS 설정
export interface MvpUser {
  uniqueId: string;
  provider: TTSProvider | "";
  voiceName: string;
  edgeVoiceName: string;
  tiktokVoiceId: string;
  naverSpeaker: string;
  googleCloudVoice: string;
  rate: number;
  pitch: number;
  volume: number;
}

export const DEFAULT_MVP_USER: Omit<MvpUser, "uniqueId"> = {
  provider: "",
  voiceName: "",
  edgeVoiceName: "ko-KR-SunHiNeural",
  tiktokVoiceId: "kr_002",
  naverSpeaker: "nara",
  googleCloudVoice: "ko-KR-Wavenet-A",
  rate: 1.0,
  pitch: 1.0,
  volume: 1.0,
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
  // Naver CLOVA Voice
  naverClientId: string;
  naverClientSecret: string;
  naverSpeaker: string;
  // Microsoft Edge TTS
  edgeVoiceName: string;
  // Google Cloud TTS
  googleCloudVoice: string;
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
  provider: "edge",
  voiceName: "",
  rate: 1.0,
  pitch: 1.0,
  volume: 1.0,
  tiktokSessionId: "",
  tiktokVoiceId: "kr_002",
  naverClientId: "",
  naverClientSecret: "",
  naverSpeaker: "nara",
  edgeVoiceName: "ko-KR-SunHiNeural",
  googleCloudVoice: "ko-KR-Wavenet-A",
  readUsername: true,
  eventChat: true,
  eventGift: true,
  eventFollow: true,
  eventMember: false,
  eventShare: false,
  eventSubscribe: true,
  giftMinDiamonds: 0,
  maxTextLength: 100,
  profanityFilter: false,
  allowNormal: true,
  allowFollowers: true,
  allowSubscribers: true,
  allowModerators: true,
  allowTeamMembers: true,
  teamMembersMinLevel: 1,
  allowTopGifters: true,
  topGiftersTopN: 3,
  allowMvpUsers: false,
  mvpUsers: [],
};

const MAX_QUEUE_SIZE = 30;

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
      return { queue: queue.slice(-MAX_QUEUE_SIZE) };
    }),

  dequeue: () => {
    const state = get();
    if (state.queue.length === 0) return undefined;
    const [first, ...rest] = state.queue;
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
      return { mvpQueue: mvpQueue.slice(-MAX_QUEUE_SIZE) };
    }),

  dequeueMvp: () => {
    const state = get();
    if (state.mvpQueue.length === 0) return undefined;
    const [first, ...rest] = state.mvpQueue;
    set({ mvpQueue: rest });
    return first;
  },

  clearMvpQueue: () => set({ mvpQueue: [] }),
  setMvpSpeaking: (mvpSpeaking) => set({ mvpSpeaking }),
  setMvpCurrentItem: (mvpCurrentItem) => set({ mvpCurrentItem }),
}));
