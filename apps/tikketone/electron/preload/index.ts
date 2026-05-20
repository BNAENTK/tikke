// Tikketone 프리로드 — 렌더러에 안전한 API 노출
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("tikketone", {
  app: {
    version: () => ipcRenderer.invoke("tt:app:version"),
    close: () => ipcRenderer.invoke("tt:app:close"),
    minimize: () => ipcRenderer.invoke("tt:app:minimize"),
    maximize: () => ipcRenderer.invoke("tt:app:maximize"),
  },
  engine: {
    status: () => ipcRenderer.invoke("tt:engine:status"),
    initialize: (type: "qwen3" | "fish") => ipcRenderer.invoke("tt:engine:initialize", type),
    getGpuInfo: () => ipcRenderer.invoke("tt:engine:getGpuInfo"),
  },
  voice: {
    list: () => ipcRenderer.invoke("tt:voice:list"),
    select: (voiceId: string) => ipcRenderer.invoke("tt:voice:select", voiceId),
    delete: (voiceId: string) => ipcRenderer.invoke("tt:voice:delete", voiceId),
    download: (voiceId: string, url: string) => ipcRenderer.invoke("tt:voice:download", voiceId, url),
  },
  tts: {
    synthesize: (text: string, voiceId?: string) => ipcRenderer.invoke("tt:tts:synthesize", text, voiceId),
  },
  settings: {
    get: (key: string) => ipcRenderer.invoke("tt:settings:get", key),
    set: (key: string, value: unknown) => ipcRenderer.invoke("tt:settings:set", key, value),
  },
  cloud: {
    login: (userId: string) => ipcRenderer.invoke("tt:cloud:login", userId),
    voices: (userId: string) => ipcRenderer.invoke("tt:cloud:voices", userId),
    downloadVoice: (voiceId: string, userId: string) => ipcRenderer.invoke("tt:cloud:downloadVoice", voiceId, userId),
  },
});
