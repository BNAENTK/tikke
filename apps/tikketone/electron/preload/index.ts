// Tikketone 프리로드 — 렌더러에 안전한 API 노출
import { contextBridge, ipcRenderer } from "electron";

type Handler = (data: unknown) => void;
const handlers = new Map<string, Handler[]>();
ipcRenderer.on("tt:model:installLog", (_e, data) => handlers.get("tt:model:installLog")?.forEach((h) => h(data)));
ipcRenderer.on("tt:model:downloadProgress", (_e, data) => handlers.get("tt:model:downloadProgress")?.forEach((h) => h(data)));

function on(channel: string, handler: Handler): () => void {
  if (!handlers.has(channel)) handlers.set(channel, []);
  handlers.get(channel)!.push(handler);
  return () => { const arr = handlers.get(channel); if (arr) { const i = arr.indexOf(handler); if (i >= 0) arr.splice(i, 1); } };
}

contextBridge.exposeInMainWorld("tikketone", {
  app: {
    version: () => ipcRenderer.invoke("tt:app:version"),
    close: () => ipcRenderer.invoke("tt:app:close"),
    minimize: () => ipcRenderer.invoke("tt:app:minimize"),
    maximize: () => ipcRenderer.invoke("tt:app:maximize"),
    openExternal: (url: string) => ipcRenderer.invoke("tt:app:openExternal", url),
    openPopup: (url: string) => ipcRenderer.invoke("tt:app:openPopup", url),
  },
  engine: {
    status: () => ipcRenderer.invoke("tt:engine:status"),
    initialize: (type: "tikketone" | "fish") => ipcRenderer.invoke("tt:engine:initialize", type),
    stop: () => ipcRenderer.invoke("tt:engine:stop"),
    getGpuInfo: () => ipcRenderer.invoke("tt:engine:getGpuInfo"),
  },
  voice: {
    list: () => ipcRenderer.invoke("tt:voice:list"),
    select: (voiceId: string) => ipcRenderer.invoke("tt:voice:select", voiceId),
    delete: (voiceId: string) => ipcRenderer.invoke("tt:voice:delete", voiceId),
    download: (voiceId: string, url: string) => ipcRenderer.invoke("tt:voice:download", voiceId, url),
    addLocal: (audioPath: string, name: string, transcript: string) => ipcRenderer.invoke("tt:voice:addLocal", audioPath, name, transcript),
    addFromBuffer: (wavBytes: Uint8Array, name: string, transcript: string, saveFormat: "wav" | "mp3") => ipcRenderer.invoke("tt:voice:addFromBuffer", wavBytes, name, transcript, saveFormat),
    transcribe: (audioBytes: Uint8Array, format: "wav" | "webm") => ipcRenderer.invoke("tt:voice:transcribe", audioBytes, format),
  },
  tts: {
    synthesize: (text: string, voiceId?: string, speed?: number) => ipcRenderer.invoke("tt:tts:synthesize", text, voiceId, speed),
  },
  settings: {
    get: (key: string) => ipcRenderer.invoke("tt:settings:get", key),
    set: (key: string, value: unknown) => ipcRenderer.invoke("tt:settings:set", key, value),
  },
  model: {
    pythonStatus: () => ipcRenderer.invoke("tt:model:pythonStatus"),
    info: (engine: "tikketone" | "fish") => ipcRenderer.invoke("tt:model:info", engine),
    installPackages: (engine: "tikketone" | "fish") => ipcRenderer.invoke("tt:model:installPackages", engine),
    download: (engine: "tikketone" | "fish") => ipcRenderer.invoke("tt:model:download", engine),
    onInstallLog: (handler: (line: string) => void) => on("tt:model:installLog", handler as Handler),
    onDownloadProgress: (handler: (data: { pct: number; msg: string }) => void) => on("tt:model:downloadProgress", handler as Handler),
  },
  auth: {
    signIn: () => ipcRenderer.invoke("tt:auth:signIn"),
    signOut: () => ipcRenderer.invoke("tt:auth:signOut"),
    getUser: () => ipcRenderer.invoke("tt:auth:getUser"),
  },
  server: {
    status: () => ipcRenderer.invoke("tt:server:status"),
  },
  cloud: {
    login: (userId: string) => ipcRenderer.invoke("tt:cloud:login", userId),
    voices: (userId: string) => ipcRenderer.invoke("tt:cloud:voices", userId),
    downloadVoice: (voiceId: string, userId: string) => ipcRenderer.invoke("tt:cloud:downloadVoice", voiceId, userId),
  },
});
