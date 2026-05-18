// 공지사항 상태 스토어
import { create } from "zustand";

export interface Announcement {
  id: string;
  title: string;
  message: string;
  createdAt: number;
}

interface AnnouncementState {
  announcement: Announcement | null;
  visible: boolean;
  setAnnouncement: (a: Announcement | null) => void;
  show: () => void;
  dismiss: () => void;
}

export const useAnnouncementStore = create<AnnouncementState>((set) => ({
  announcement: null,
  visible: false,
  setAnnouncement: (announcement) => set({ announcement }),
  show: () => set({ visible: true }),
  dismiss: () => set({ visible: false }),
}));
