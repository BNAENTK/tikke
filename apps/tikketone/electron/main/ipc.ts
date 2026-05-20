// IPC 핸들러 — 렌더러 ↔ 메인 통신
import { ipcMain, app } from "electron";
import { EngineManager } from "../services/engine-manager";
import { VoiceStore } from "../services/voice-store";

const voiceStore = new VoiceStore();

export function registerIpcHandlers(engineManager: EngineManager): void {

  // ── 앱 ──────────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:app:version", () => app.getVersion());
  ipcMain.handle("tt:app:close", () => app.quit());
  ipcMain.handle("tt:app:minimize", (e) => {
    const win = require("electron").BrowserWindow.fromWebContents(e.sender);
    win?.minimize();
  });
  ipcMain.handle("tt:app:maximize", (e) => {
    const win = require("electron").BrowserWindow.fromWebContents(e.sender);
    if (win?.isMaximized()) win.unmaximize(); else win?.maximize();
  });

  // ── 엔진 ────────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:engine:status", () => engineManager.getStatus());
  ipcMain.handle("tt:engine:initialize", async (_e, engineType: "qwen3" | "fish") => {
    return engineManager.initialize(engineType);
  });
  ipcMain.handle("tt:engine:getGpuInfo", () => engineManager.getGpuInfo());

  // ── 보이스 ──────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:voice:list", () => voiceStore.list());
  ipcMain.handle("tt:voice:select", (_e, voiceId: string) => {
    return engineManager.loadVoice(voiceId);
  });
  ipcMain.handle("tt:voice:delete", (_e, voiceId: string) => {
    return voiceStore.delete(voiceId);
  });
  ipcMain.handle("tt:voice:download", async (_e, voiceId: string, url: string) => {
    return voiceStore.download(voiceId, url);
  });

  // ── 합성 ────────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:tts:synthesize", async (_e, text: string, voiceId?: string) => {
    return engineManager.synthesize(text, voiceId);
  });

  // ── 설정 ────────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:settings:get", (_e, key: string) => {
    const store = require("../services/settings").settingsStore;
    return store.get(key);
  });
  ipcMain.handle("tt:settings:set", (_e, key: string, value: unknown) => {
    const store = require("../services/settings").settingsStore;
    store.set(key, value);
  });
}
