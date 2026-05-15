import { create } from "zustand";

export type TTSProvider = "webspeech" | "tiktok" | "naver" | "edge" | "typecast";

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
  // Microsoft Edge TTS (iframe via chrome-extension:// origin)
  edgeVoiceName: string;
  // Typecast TTS
  typecastApiKey: string;
  typecastActorId: string;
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
  mvpUsersList: string;
  // MVP 전용 TTS 엔진
  mvpProvider: TTSProvider | "";
  mvpVoiceName: string;
  mvpTiktokVoiceId: string;
  mvpNaverClientId: string;
  mvpNaverClientSecret: string;
  mvpNaverSpeaker: string;
  mvpEdgeVoiceName: string;
  mvpTypecastActorId: string;
  mvpRate: number;
  mvpPitch: number;
  mvpVolume: number;
}

export interface TTSQueueItem {
  id: string;
  text: string;
  eventType: string;
  timestamp: number;
  isMvp?: boolean;
}

export const TTS_CONFIG_DEFAULTS: TTSConfig = {
  enabled: true,
  provider: "tiktok",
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
  typecastApiKey: "",
  typecastActorId: "",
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
  mvpUsersList: "",
  mvpProvider: "",
  mvpVoiceName: "",
  mvpTiktokVoiceId: "kr_002",
  mvpNaverClientId: "",
  mvpNaverClientSecret: "",
  mvpNaverSpeaker: "nara",
  mvpEdgeVoiceName: "",
  mvpTypecastActorId: "",
  mvpRate: 1.0,
  mvpPitch: 1.0,
  mvpVolume: 1.0,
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
