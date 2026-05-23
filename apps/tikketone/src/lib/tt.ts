// Tikketone preload API 타입 헬퍼 — 렌더러에서 window.tikketone 접근 시 사용
export interface VoiceEntry {
  id: string;
  name: string;
  engine: "tikketone";
  embeddingPath: string;
  createdAt: number;
  size: number;
}

export type EngineStatusValue = "idle" | "loading" | "ready" | "error";

export interface EngineStatus {
  status: EngineStatusValue;
  engine: "tikketone" | null;
  voice: { id: string; name: string; engine: "tikketone" } | null;
}

export interface GpuInfo { available: boolean; name?: string; vram?: number }

export interface ModelInfo {
  engine: "tikketone";
  name: string;
  sizeGB: number;
  downloaded: boolean;
  downloadPath: string;
}

export interface TikketoneApi {
  model: {
    info: (engine: "tikketone") => Promise<ModelInfo>;
    download: (engine: "tikketone") => Promise<{ ok: boolean; error?: string }>;
    installPackages: (engine: "tikketone") => Promise<{ ok: boolean; error?: string }>;
    pythonStatus: () => Promise<{ available: boolean; version?: string }>;
    onInstallLog: (handler: (line: string) => void) => () => void;
    onDownloadProgress: (handler: (data: { pct: number; msg: string }) => void) => () => void;
  };
  app: {
    version: () => Promise<string>;
    minimize: () => Promise<void>;
    maximize: () => Promise<void>;
    close: () => Promise<void>;
    openExternal: (url: string) => Promise<void>;
  };
  engine: {
    status: () => Promise<EngineStatus>;
    initialize: (type: "tikketone") => Promise<{ ok: boolean; error?: string }>;
    stop: () => Promise<{ ok: boolean }>;
    getGpuInfo: () => Promise<GpuInfo>;
  };
  voice: {
    list: () => Promise<VoiceEntry[]>;
    select: (voiceId: string) => Promise<{ ok: boolean; error?: string }>;
    delete: (voiceId: string) => Promise<{ ok: boolean }>;
    addFromBuffer: (
      wavBytes: Uint8Array,
      name: string,
      transcript: string,
      saveFormat: "wav" | "mp3",
    ) => Promise<{ ok: boolean; error?: string; voiceId?: string }>;
    transcribe: (audioBytes: Uint8Array, format: "wav" | "webm") => Promise<{ ok: boolean; text?: string; error?: string }>;
  };
  tts: {
    synthesize: (text: string, voiceId?: string, speed?: number) => Promise<{
      audioBase64?: string;
      sampleRate?: number;
      error?: string;
      duration?: number;
      rtf?: number;
    }>;
  };
  auth: {
    signOut: () => Promise<{ ok: boolean }>;
    getUser: () => Promise<{ id: string; email: string } | null>;
  };
  server: {
    status: () => Promise<{ connected: boolean; lastCallAt: number | null }>;
  };
}

export function tt(): TikketoneApi | undefined {
  return (window as unknown as { tikketone?: TikketoneApi }).tikketone;
}
