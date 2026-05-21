// 앱 전역 상태
import { useState, useCallback } from "react";

export type Page = "library" | "clone" | "synthesize" | "settings";

export interface VoiceEntry {
  id: string;
  name: string;
  engine: "qwen3" | "fish" | "cosyvoice";
  createdAt: number;
  size: number;
}

export interface EngineStatus {
  status: "idle" | "loading" | "ready" | "error";
  engine: "qwen3" | "fish" | "cosyvoice" | null;
  voice: { id: string; name: string } | null;
}

// 간단한 전역 상태 (zustand 없이)
let _listeners: Array<() => void> = [];
let _page: Page = "library";
let _voices: VoiceEntry[] = [];
let _engineStatus: EngineStatus = { status: "idle", engine: null, voice: null };
let _selectedVoiceId: string | null = null;

export const appState = {
  getPage: () => _page,
  setPage: (p: Page) => { _page = p; _listeners.forEach((l) => l()); },
  getVoices: () => _voices,
  setVoices: (v: VoiceEntry[]) => { _voices = v; _listeners.forEach((l) => l()); },
  getEngineStatus: () => _engineStatus,
  setEngineStatus: (s: EngineStatus) => { _engineStatus = s; _listeners.forEach((l) => l()); },
  getSelectedVoiceId: () => _selectedVoiceId,
  setSelectedVoiceId: (id: string | null) => { _selectedVoiceId = id; _listeners.forEach((l) => l()); },
  subscribe: (fn: () => void) => {
    _listeners.push(fn);
    return () => { _listeners = _listeners.filter((l) => l !== fn); };
  },
};
