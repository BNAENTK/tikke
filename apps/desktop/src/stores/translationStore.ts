import { create } from "zustand";
import type { TranslationProviderName } from "../providers";

export interface TranslationSubtitle {
  id: string;
  original: string;
  translations: { en?: string; ja?: string; "zh-CN"?: string; "zh-TW"?: string; fr?: string; ar?: string; th?: string };
  timestamp: number;
}

export interface TranslationConfig {
  provider: TranslationProviderName;
  showOriginal: boolean;
  langEn: boolean;
  langJa: boolean;
  langZhCN: boolean;
  langZhTW: boolean;
  langFr: boolean;
  langAr: boolean;
  langTh: boolean;
  fontSizeKo: number;
  fontSizeEn: number;
  fontSizeJa: number;
  fontSizeZhCN: number;
  fontSizeZhTW: number;
  fontSizeFr: number;
  fontSizeAr: number;
  fontSizeTh: number;
  colorKo: string;
  colorEn: string;
  colorJa: string;
  colorZhCN: string;
  colorZhTW: string;
  colorFr: string;
  colorAr: string;
  colorTh: string;
  strokeWidth: number;
  shadowBlur: number;
  shadowColor: string;
  bgOpacity: number;
  displayTimeoutMs: number;
  textAlign: "left" | "center" | "right";
  libreUrl: string;
  papagoProxyUrl: string;
}

export const DEFAULT_CONFIG: TranslationConfig = {
  provider: "google",
  showOriginal: true,
  langEn: true,
  langJa: true,
  langZhCN: true,
  langZhTW: false,
  langFr: false,
  langAr: false,
  langTh: false,
  fontSizeKo: 28,
  fontSizeEn: 24,
  fontSizeJa: 22,
  fontSizeZhCN: 22,
  fontSizeZhTW: 22,
  fontSizeFr: 24,
  fontSizeAr: 24,
  fontSizeTh: 22,
  colorKo: "#FFFFFF",
  colorEn: "#A7F3D0",
  colorJa: "#BAE6FD",
  colorZhCN: "#FDE68A",
  colorZhTW: "#FCD34D",
  colorFr: "#C4B5FD",
  colorAr: "#FCA5A5",
  colorTh: "#86EFAC",
  strokeWidth: 2,
  shadowBlur: 6,
  shadowColor: "#000000",
  bgOpacity: 50,
  displayTimeoutMs: 10000,
  textAlign: "left",
  libreUrl: "https://libretranslate.com",
  papagoProxyUrl: "",
};

interface TranslationStore {
  currentSubtitle: TranslationSubtitle | null;
  history: TranslationSubtitle[];
  config: TranslationConfig;
  configLoaded: boolean;

  setCurrentSubtitle: (s: TranslationSubtitle | null) => void;
  addToHistory: (s: TranslationSubtitle) => void;
  setConfig: (c: Partial<TranslationConfig>) => void;
  setConfigLoaded: (v: boolean) => void;
}

export const useTranslationStore = create<TranslationStore>((set) => ({
  currentSubtitle: null,
  history: [],
  config: DEFAULT_CONFIG,
  configLoaded: false,

  setCurrentSubtitle: (s) => set({ currentSubtitle: s }),
  addToHistory: (s) =>
    set((state) => ({ history: [...state.history.slice(-49), s] })),
  setConfig: (c) =>
    set((state) => ({ config: { ...state.config, ...c } })),
  setConfigLoaded: (v) => set({ configLoaded: v }),
}));
