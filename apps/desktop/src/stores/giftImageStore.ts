// 런타임 선물 이미지 맵 — TikTok LIVE 연결 시 자동 갱신
import { create } from "zustand";

interface GiftImageStore {
  images: Map<number, string>;
  merge: (map: Record<number, string>) => void;
}

export const useGiftImageStore = create<GiftImageStore>((set) => ({
  images: new Map(),
  merge: (map) =>
    set((s) => {
      const next = new Map(s.images);
      for (const [k, v] of Object.entries(map)) {
        next.set(Number(k), v);
      }
      return { images: next };
    }),
}));
