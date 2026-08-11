import { create } from "zustand";
import type { TranslationProviderName } from "../providers";

export interface TranslationSubtitle {
  id: string;
  original: string;
  translations: { en?: string; ja?: string; "zh-CN"?: string; "zh-TW"?: string; fr?: string; ar?: string; th?: string; de?: string; es?: string; pt?: string; ru?: string; vi?: string; id?: string };
  timestamp: number;
}

export interface TranslationConfig {
  provider: TranslationProviderName;
  // 원어(STT 인식 언어). 한국어가 아니면 한국어가 번역 줄로 내려간다
  sourceLang: "ko" | "en" | "ja" | "zh-CN";
  showOriginal: boolean;
  showFlags: boolean;
  typewriter: boolean;   // 타자기 효과(한 글자씩 표시) on/off
  stackLines: boolean;   // 구 설정 (하위호환)
  maxLines: number;      // 쌓을 줄 수: 1=안쌓기 / 2 / 3
  langEn: boolean;
  langJa: boolean;
  langZhCN: boolean;
  langZhTW: boolean;
  langFr: boolean;
  langAr: boolean;
  langTh: boolean;
  langDe: boolean;
  langEs: boolean;
  langPt: boolean;
  langRu: boolean;
  langVi: boolean;
  langId: boolean;
  fontSizeKo: number;
  fontSizeEn: number;
  fontSizeJa: number;
  fontSizeZhCN: number;
  fontSizeZhTW: number;
  fontSizeFr: number;
  fontSizeAr: number;
  fontSizeTh: number;
  fontSizeDe: number;
  fontSizeEs: number;
  fontSizePt: number;
  fontSizeRu: number;
  fontSizeVi: number;
  fontSizeId: number;
  colorKo: string;
  colorEn: string;
  colorJa: string;
  colorZhCN: string;
  colorZhTW: string;
  colorFr: string;
  colorAr: string;
  colorTh: string;
  colorDe: string;
  colorEs: string;
  colorPt: string;
  colorRu: string;
  colorVi: string;
  colorId: string;
  strokeWidth: number;
  shadowBlur: number;
  shadowColor: string;
  bgOpacity: number;
  interimOpacity: number;
  displayTimeoutMs: number;
  textAlign: "left" | "center" | "right";
  libreUrl: string;
  papagoProxyUrl: string;
}

export const DEFAULT_CONFIG: TranslationConfig = {
  provider: "google",
  sourceLang: "ko",
  showOriginal: true,
  showFlags: true,
  typewriter: true,
  stackLines: true,
  maxLines: 3,
  langEn: true,
  langJa: true,
  langZhCN: true,
  langZhTW: false,
  langFr: false,
  langAr: false,
  langTh: false,
  langDe: false,
  langEs: false,
  langPt: false,
  langRu: false,
  langVi: false,
  langId: false,
  fontSizeKo: 24,
  fontSizeEn: 24,
  fontSizeJa: 24,
  fontSizeZhCN: 24,
  fontSizeZhTW: 24,
  fontSizeFr: 24,
  fontSizeAr: 24,
  fontSizeTh: 24,
  fontSizeDe: 24,
  fontSizeEs: 24,
  fontSizePt: 24,
  fontSizeRu: 24,
  fontSizeVi: 24,
  fontSizeId: 24,
  colorKo: "#FFFFFF",
  colorEn: "#A7F3D0",
  colorJa: "#BAE6FD",
  colorZhCN: "#FDE68A",
  colorZhTW: "#FCD34D",
  colorFr: "#C4B5FD",
  colorAr: "#FCA5A5",
  colorTh: "#86EFAC",
  colorDe: "#FDE68A",
  colorEs: "#FCA5A5",
  colorPt: "#86EFAC",
  colorRu: "#C4B5FD",
  colorVi: "#BAE6FD",
  colorId: "#A7F3D0",
  strokeWidth: 2,
  shadowBlur: 6,
  shadowColor: "#000000",
  bgOpacity: 50,
  interimOpacity: 55,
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
