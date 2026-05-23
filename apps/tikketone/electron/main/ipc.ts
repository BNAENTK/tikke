// IPC 핸들러 — 렌더러 ↔ 메인 통신
import { ipcMain, app, BrowserWindow, shell } from "electron";
import { EngineManager } from "../services/engine-manager";
import { TtsServer } from "../services/tts-server";
import { VoiceStore } from "../services/voice-store";
import { setCloudUser, startCloudSync } from "../services/cloud-sync";
import { signInWithGoogle, signOut, getCurrentUser, tryAutoLogin } from "../services/auth";
import { checkPython, installPythonPackages, getModelInfo, downloadModel } from "../services/model-manager";
import { settingsStore } from "../services/settings";

const voiceStore = new VoiceStore();

export function registerIpcHandlers(engineManager: EngineManager, ttsServer: TtsServer): void {

  // ── 앱 ──────────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:app:version", () => app.getVersion());
  ipcMain.handle("tt:app:close", () => app.quit());
  ipcMain.handle("tt:app:openExternal", (_e, url: string) => shell.openExternal(url));

  ipcMain.handle("tt:app:openPopup", (_e, url: string) => {
    const popup = new BrowserWindow({
      width: 480,
      height: 680,
      title: "Tikketone",
      resizable: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    popup.webContents.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    );
    popup.setMenuBarVisibility(false);
    void popup.loadURL(url);
    return true;
  });
  ipcMain.handle("tt:app:minimize", (e) => {
    const win = require("electron").BrowserWindow.fromWebContents(e.sender);
    win?.minimize();
  });
  ipcMain.handle("tt:app:maximize", (e) => {
    const win = require("electron").BrowserWindow.fromWebContents(e.sender);
    if (win?.isMaximized()) win.unmaximize(); else win?.maximize();
  });

  // ── 모델/Python ──────────────────────────────────────────────────────────────
  ipcMain.handle("tt:model:pythonStatus", () => checkPython());
  ipcMain.handle("tt:model:info", (_e, engine: "tikketone" | "fish") => getModelInfo(engine));
  ipcMain.handle("tt:model:installPackages", (e, engine: "tikketone" | "fish") => {
    const sender = e.sender;
    return installPythonPackages(engine, (line) => {
      sender.send("tt:model:installLog", line);
    });
  });
  ipcMain.handle("tt:model:download", (e, engine: "tikketone" | "fish") => {
    const sender = e.sender;
    return downloadModel(engine, (pct, msg) => {
      sender.send("tt:model:downloadProgress", { pct, msg });
    });
  });

  // ── 엔진 ────────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:engine:status", () => engineManager.getStatus());
  ipcMain.handle("tt:engine:initialize", async (_e, engineType: "tikketone" | "fish") => {
    const result = await engineManager.initialize(engineType);
    // 엔진 준비 완료 후 마지막 보이스 자동 로드
    if (result.ok) {
      const lastVoiceId = settingsStore.get("selectedVoiceId");
      if (lastVoiceId) {
        const entry = voiceStore.list().find((v) => v.id === lastVoiceId);
        if (entry?.embeddingPath) {
          void engineManager.loadVoice(lastVoiceId, entry.embeddingPath);
        }
      }
    }
    return result;
  });
  ipcMain.handle("tt:engine:stop", () => engineManager.stop());
  ipcMain.handle("tt:engine:getGpuInfo", () => engineManager.getGpuInfo());

  // ── 인증 ─────────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:auth:signIn", async () => {
    const result = await signInWithGoogle();
    if (result.user) {
      setCloudUser(result.user.id);
      startCloudSync();
    }
    return result;
  });

  ipcMain.handle("tt:auth:signOut", async () => {
    await signOut();
    return { ok: true };
  });

  ipcMain.handle("tt:auth:getUser", async () => {
    let user = getCurrentUser();
    if (!user) user = await tryAutoLogin();
    if (user) { setCloudUser(user.id); startCloudSync(); }
    return user;
  });

  // ── 클라우드 ─────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:cloud:login", (_e, userId: string) => {
    setCloudUser(userId);
    startCloudSync();
    return { ok: true };
  });

  ipcMain.handle("tt:cloud:voices", async (_e, userId: string) => {
    try {
      const res = await fetch(`https://api.tikke.kr/voices/list?user_id=${encodeURIComponent(userId)}`);
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return { voices: await res.json() };
    } catch (err) { return { error: String(err) }; }
  });

  ipcMain.handle("tt:cloud:downloadVoice", async (_e, voiceId: string, userId: string) => {
    try {
      const urlRes = await fetch(`https://api.tikke.kr/voices/embedding/${voiceId}?user_id=${encodeURIComponent(userId)}`);
      if (!urlRes.ok) return { error: "URL 조회 실패" };
      const { downloadUrl } = await urlRes.json() as { downloadUrl?: string };
      if (!downloadUrl) return { error: "다운로드 URL 없음" };

      const res = await fetch(downloadUrl);
      if (!res.ok) return { error: `다운로드 실패 (${res.status})` };
      const buf = await res.arrayBuffer();
      return voiceStore.saveFromBuffer(voiceId, userId, Buffer.from(buf));
    } catch (err) { return { error: String(err) }; }
  });

  // ── 보이스 ──────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:voice:list", () => voiceStore.list());
  ipcMain.handle("tt:voice:select", async (_e, voiceId: string) => {
    const entry = voiceStore.list().find((v) => v.id === voiceId);
    if (!entry) return { ok: false, error: "보이스를 찾을 수 없음" };
    const result = await engineManager.loadVoice(voiceId, entry.embeddingPath);
    if (result.ok) settingsStore.set("selectedVoiceId", voiceId);
    return result;
  });
  ipcMain.handle("tt:voice:delete", (_e, voiceId: string) => {
    return voiceStore.delete(voiceId);
  });
  ipcMain.handle("tt:voice:download", async (_e, voiceId: string, url: string) => {
    return voiceStore.download(voiceId, url);
  });
  ipcMain.handle("tt:voice:addLocal", async (_e, audioPath: string, name: string, transcript: string) => {
    return voiceStore.addFromAudio(audioPath, name, transcript);
  });
  ipcMain.handle("tt:voice:addFromBuffer", async (_e, wavBytes: Uint8Array, name: string, transcript: string, saveFormat: "wav" | "mp3") => {
    return voiceStore.addFromBuffer(wavBytes, name, transcript, saveFormat);
  });
  ipcMain.handle("tt:voice:transcribe", async (_e, audioBytes: Uint8Array, format: "wav" | "webm") => {
    return voiceStore.transcribe(audioBytes, format);
  });

  // ── 합성 ────────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:tts:synthesize", async (_e, text: string, voiceId?: string, speed?: number) => {
    return engineManager.synthesize(text, voiceId, speed);
  });

  // ── 서버 상태 ─────────────────────────────────────────────────────────────────
  ipcMain.handle("tt:server:status", () => ttsServer.getConnectionStatus());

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
