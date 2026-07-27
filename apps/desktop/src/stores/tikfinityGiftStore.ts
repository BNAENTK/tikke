// TikFinity HTML 파일에서 파싱한 선물 데이터 스토어
import { create } from "zustand";

export interface TikfinityGift {
  id: number;
  name: string;
  diamondCount: number;
  imageUrl: string;
}

interface TikfinityGiftState {
  gifts: TikfinityGift[];
  watchPath: string | null;
  watching: boolean;
  lastUpdated: number | null;
  autoStartDisabled: boolean;
  setGifts: (gifts: TikfinityGift[]) => void;
  setWatchPath: (path: string | null) => void;
  setWatching: (v: boolean) => void;
  setLastUpdated: (ts: number) => void;
  setAutoStartDisabled: (v: boolean) => void;
}

export const useTikfinityGiftStore = create<TikfinityGiftState>((set) => ({
  gifts: [],
  watchPath: null,
  watching: false,
  lastUpdated: null,
  autoStartDisabled: false,
  setGifts: (gifts) => set({ gifts }),
  setWatchPath: (watchPath) => set({ watchPath }),
  setWatching: (watching) => set({ watching }),
  setLastUpdated: (lastUpdated) => set({ lastUpdated }),
  setAutoStartDisabled: (autoStartDisabled) => set({ autoStartDisabled }),
}));
