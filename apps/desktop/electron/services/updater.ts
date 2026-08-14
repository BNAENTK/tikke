import { autoUpdater } from "electron-updater";
import { app } from "electron";
import type { BrowserWindow } from "electron";
import { getDb } from "./db";

export type UpdaterStatus =
  | "idle"
  | "checking"
  | "available"
  | "not-available"
  | "downloading"
  | "downloaded"
  | "error";

export interface UpdaterState {
  status: UpdaterStatus;
  version?: string;
  percent?: number;
  error?: string;
}

// 설치 파일 직접 내려받는 주소 — 업데이트가 막힌 사용자의 탈출구.
// 공개 저장소라 로그인 없이 받아진다.
//
// ⚠ 제품마다 저장소가 달라야 한다. 같은 저장소를 보면 latest.yml 이 하나라
// Tikke 사용자가 Yukke 로 업데이트되는 사고가 난다(빌드 설정의 publish 도 같은 이유로 분리).
//
// 제품 판별은 app.getName() 으로 하면 안 된다 — electron-builder 의 productName 은
// 설치 정보일 뿐 앱 이름에 안 들어가서 두 제품 다 "@tikke/desktop" 이 나온다.
// 그래서 빌드 때 주입한 APP_BRAND 를 쓰고, 실행 파일 이름으로 한 번 더 확인한다
// (워크플로에서 주입을 빠뜨려도 제품이 섞이지 않게).
export const APP_BRAND: "Tikke" | "Yukke" =
  /yukke/i.test(process.env.APP_BRAND ?? "") || /yukke/i.test(app.getPath("exe"))
    ? "Yukke" : "Tikke";

export const MANUAL_DOWNLOAD_URL = APP_BRAND === "Yukke"
  ? "https://github.com/BNAENTK/yukke-download/releases/latest/download/Yukke-Setup.exe"
  : "https://github.com/BNAENTK/tikke-download/releases/latest/download/Tikke-Setup.exe";

// 이 시간 동안 진행률이 한 번도 안 오면 멈춘 것으로 보고 오류로 전환한다.
// 진행 표시줄만 얼어붙은 채 방치되면 사용자는 앱을 강제 종료하는 수밖에 없다.
const STALL_MS = 90_000;

let win: BrowserWindow | null = null;
let stallTimer: NodeJS.Timeout | null = null;

function push(state: UpdaterState): void {
  win?.webContents.send("tikke:updater:status", state);
}

function clearStallTimer(): void {
  if (stallTimer) { clearTimeout(stallTimer); stallTimer = null; }
}

// 진행률이 올 때마다 다시 건다. 시간 안에 다음 진행률이 안 오면 멈춘 것이다.
function armStallTimer(): void {
  clearStallTimer();
  stallTimer = setTimeout(() => {
    stallTimer = null;
    push({
      status: "error",
      error: "다운로드가 진행되지 않습니다. 아래 버튼으로 설치 파일을 직접 받아 실행해 주세요. 설정은 그대로 유지됩니다.",
    });
  }, STALL_MS);
}

export function initUpdater(mainWindow: BrowserWindow): void {
  win = mainWindow;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  // 차등 다운로드(blockmap 기반 부분 전송)를 끈다.
  // 설치 파일이 210MB라 바뀐 조각이 잘게 흩어지면 range 요청이 수천 건이 되고,
  // CDN이 이를 조이면 진행률이 멈춘 것처럼 보인다. 전체 내려받기는 실측 6MB/s로 35초면 끝난다.
  autoUpdater.disableDifferentialDownload = true;

  autoUpdater.on("checking-for-update", () => {
    push({ status: "checking" });
  });

  autoUpdater.on("update-available", (info) => {
    push({ status: "available", version: info.version });
  });

  autoUpdater.on("update-not-available", () => {
    push({ status: "not-available" });
  });

  autoUpdater.on("download-progress", (progress) => {
    armStallTimer();
    push({ status: "downloading", percent: Math.round(progress.percent) });
  });

  autoUpdater.on("update-downloaded", (info) => {
    clearStallTimer();
    push({ status: "downloaded", version: info.version });
  });

  autoUpdater.on("error", (err) => {
    clearStallTimer();
    push({ status: "error", error: err.message });
  });
}

export function checkForUpdates(): void {
  void autoUpdater.checkForUpdates();
}

export function downloadUpdate(): void {
  // 첫 진행률이 오기 전에 막히는 경우도 있어 시작 시점부터 감시한다
  armStallTimer();
  void autoUpdater.downloadUpdate().catch((err: unknown) => {
    clearStallTimer();
    push({ status: "error", error: err instanceof Error ? err.message : String(err) });
  });
}

export function installUpdate(): void {
  // 설치 직전 설정 DB를 디스크에 확정 + 백업 — 강제 종료로 인한 유실/손상 방지
  try {
    const db = getDb();
    db.persistNow();
    db.backupNow();
  } catch (err) {
    console.warn("[updater] pre-install persist failed:", err);
  }
  autoUpdater.quitAndInstall(false, true);
}
