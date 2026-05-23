// Tikketone 메인 프로세스 — 보이스 클로닝 TTS 엔진
import { app, BrowserWindow, ipcMain, nativeTheme } from "electron";
import { join } from "path";
import { TtsServer } from "../services/tts-server";
import { EngineManager } from "../services/engine-manager";
import { registerIpcHandlers } from "./ipc";

nativeTheme.themeSource = "dark";

let mainWindow: BrowserWindow | null = null;
const ttsServer = new TtsServer(18183);
const engineManager = new EngineManager();

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    backgroundColor: "#0a0a14",
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
    },
    titleBarStyle: "hidden",
    trafficLightPosition: { x: 16, y: 16 },
  });

  if (process.env.NODE_ENV === "development") {
    mainWindow.loadURL(process.env["ELECTRON_RENDERER_URL"] ?? "http://localhost:5174");
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(join(__dirname, "../../out/renderer/index.html"));
  }

  mainWindow.on("closed", () => { mainWindow = null; });
}

app.whenReady().then(async () => {
  ttsServer.setEngineManager(engineManager);
  registerIpcHandlers(engineManager, ttsServer);
  await ttsServer.start();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    ttsServer.stop();
    engineManager.shutdown();
    app.quit();
  }
});
