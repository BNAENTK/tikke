// 자동 좋아요 — Windows SendInput으로 더블클릭/L키를 주기적으로 주입하는 서비스 (main 프로세스 타이머)
import { app, globalShortcut, BrowserWindow } from "electron";

export interface AutoLikeConfig {
  clickEnabled: boolean;
  clickPerTenSec: number;
  keyEnabled: boolean;
  keyPerTenSec: number;
  key: string;
  countdownSec: number;
  autoStopMin: number; // 0 = 무제한
  hotkey: string;
}

export interface AutoLikeStatus {
  running: boolean;
  phase: "idle" | "countdown" | "running";
  countdownLeft: number;
  targetTitle: string;
  clickCount: number;
  keyCount: number;
  skipped: number;
  startedAt: number | null;
  autoStopAt: number | null;
  hotkey: string;
  hotkeyOk: boolean;
  error: string;
}

export const DEFAULT_AUTO_LIKE_CONFIG: AutoLikeConfig = {
  clickEnabled: true,
  clickPerTenSec: 40,
  keyEnabled: true,
  keyPerTenSec: 40,
  key: "L",
  countdownSec: 3,
  autoStopMin: 30,
  hotkey: "CommandOrControl+Shift+F9",
};

const INPUT_MOUSE = 0;
const INPUT_KEYBOARD = 1;
const MOUSEEVENTF_LEFTDOWN = 0x0002;
const MOUSEEVENTF_LEFTUP = 0x0004;
const KEYEVENTF_KEYUP = 0x0002;
const INPUT_SIZE = 40; // x64 INPUT 구조체 크기
const DOUBLE_CLICK_GAP_MS = 40; // GetDoubleClickTime 기본값(500ms)보다 충분히 짧게

interface Native {
  sendInput: (count: number, buf: Buffer, size: number) => number;
  getForegroundWindow: () => number;
  getWindowText: (hwnd: number) => string;
}

let native: Native | null = null;
let nativeError = "";

/** koffi + user32 지연 로드. 실패해도 앱 부팅을 막지 않는다. */
function getNative(): Native | null {
  if (native) return native;
  if (nativeError) return null;
  if (process.platform !== "win32") {
    nativeError = "자동 좋아요는 Windows에서만 동작합니다.";
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const koffi = require("koffi") as typeof import("koffi");
    const user32 = koffi.load("user32.dll");
    const SendInput = user32.func(
      "unsigned int SendInput(unsigned int cInputs, void *pInputs, int cbSize)",
    ) as (count: number, buf: Buffer, size: number) => number;
    const GetForegroundWindow = user32.func(
      "uintptr_t GetForegroundWindow()",
    ) as () => number;
    const GetWindowTextW = user32.func(
      "int GetWindowTextW(uintptr_t hWnd, void *lpString, int nMaxCount)",
    ) as (hwnd: number, buf: Buffer, max: number) => number;

    native = {
      sendInput: SendInput,
      getForegroundWindow: GetForegroundWindow,
      getWindowText: (hwnd: number) => {
        if (!hwnd) return "";
        const buf = Buffer.alloc(512);
        const n = GetWindowTextW(hwnd, buf, 256);
        return n > 0 ? buf.toString("utf16le", 0, n * 2) : "";
      },
    };
    return native;
  } catch (e) {
    nativeError = `입력 모듈 로드 실패: ${(e as Error).message}`;
    return null;
  }
}

function mouseInput(flags: number): Buffer {
  const b = Buffer.alloc(INPUT_SIZE);
  b.writeUInt32LE(INPUT_MOUSE, 0);
  b.writeUInt32LE(flags, 20);
  return b;
}

function keyInput(vk: number, flags: number): Buffer {
  const b = Buffer.alloc(INPUT_SIZE);
  b.writeUInt32LE(INPUT_KEYBOARD, 0);
  b.writeUInt16LE(vk, 8);
  b.writeUInt32LE(flags, 12);
  return b;
}

/** 영숫자/스페이스만 지원. 대문자 문자코드가 곧 가상키코드다. */
function toVirtualKey(key: string): number | null {
  const c = (key || "").trim().toUpperCase();
  if (c === "SPACE" || c === " ") return 0x20;
  if (c.length !== 1) return null;
  const code = c.charCodeAt(0);
  if ((code >= 0x41 && code <= 0x5a) || (code >= 0x30 && code <= 0x39)) return code;
  return null;
}

function clampRate(n: number): number {
  if (!Number.isFinite(n)) return 40;
  return Math.min(100, Math.max(1, Math.round(n)));
}

class AutoLikeService {
  private win: BrowserWindow | null = null;
  private clickTimer: NodeJS.Timeout | null = null;
  private keyTimer: NodeJS.Timeout | null = null;
  private countdownTimer: NodeJS.Timeout | null = null;
  private autoStopTimer: NodeJS.Timeout | null = null;
  private pushTimer: NodeJS.Timeout | null = null;
  private pendingClickGap: NodeJS.Timeout | null = null;
  private registeredHotkey = "";
  private targetHwnd = 0;
  private vk = 0x4c;
  private status: AutoLikeStatus = this.idleStatus();

  init(win: BrowserWindow): void {
    this.win = win;
    app.on("will-quit", () => this.stop());
  }

  private idleStatus(): AutoLikeStatus {
    return {
      running: false,
      phase: "idle",
      countdownLeft: 0,
      targetTitle: "",
      clickCount: 0,
      keyCount: 0,
      skipped: 0,
      startedAt: null,
      autoStopAt: null,
      hotkey: "",
      hotkeyOk: false,
      error: "",
    };
  }

  getStatus(): AutoLikeStatus {
    return { ...this.status };
  }

  private push(): void {
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send("tikke:autolike:status", this.getStatus());
    }
  }

  /**
   * 시작. 이미 실행 중이면 기존 타이머를 전부 정리한 뒤 다시 시작한다(재시작 시맨틱).
   * 중복 호출로 인터벌이 중첩돼 속도가 배로 뛰는 것을 막는다.
   */
  start(cfg: AutoLikeConfig): AutoLikeStatus {
    this.clearTimers();

    const n = getNative();
    if (!n) {
      this.status = { ...this.idleStatus(), error: nativeError };
      this.push();
      return this.getStatus();
    }

    const vk = toVirtualKey(cfg.key);
    if (cfg.keyEnabled && vk === null) {
      this.status = { ...this.idleStatus(), error: `지원하지 않는 키입니다: ${cfg.key}` };
      this.push();
      return this.getStatus();
    }
    this.vk = vk ?? 0x4c;

    if (!cfg.clickEnabled && !cfg.keyEnabled) {
      this.status = { ...this.idleStatus(), error: "더블클릭과 키 입력 중 최소 하나는 켜야 합니다." };
      this.push();
      return this.getStatus();
    }

    const hotkeyOk = this.registerHotkey(cfg.hotkey);

    this.status = {
      ...this.idleStatus(),
      running: true,
      phase: "countdown",
      countdownLeft: Math.max(0, Math.round(cfg.countdownSec)),
      hotkey: cfg.hotkey,
      hotkeyOk,
      error: hotkeyOk ? "" : `비상 정지 단축키(${cfg.hotkey})를 다른 앱이 쓰고 있습니다.`,
    };
    this.push();

    if (this.status.countdownLeft <= 0) {
      this.beginTicking(cfg);
    } else {
      this.countdownTimer = setInterval(() => {
        this.status.countdownLeft -= 1;
        if (this.status.countdownLeft <= 0) {
          if (this.countdownTimer) clearInterval(this.countdownTimer);
          this.countdownTimer = null;
          this.beginTicking(cfg);
        } else {
          this.push();
        }
      }, 1000);
    }
    return this.getStatus();
  }

  /** Tikke 자신의 창인지. 자기 UI를 대상으로 잡으면 앱 안에 클릭/키가 쏟아진다. */
  private isOwnWindow(hwnd: number): boolean {
    try {
      return BrowserWindow.getAllWindows().some((w) => {
        if (w.isDestroyed()) return false;
        const buf = w.getNativeWindowHandle();
        if (buf.length >= 8) return Number(buf.readBigUInt64LE(0)) === hwnd;
        if (buf.length >= 4) return buf.readUInt32LE(0) === hwnd;
        return false;
      });
    } catch {
      return false;
    }
  }

  /** 카운트다운이 끝난 시점의 포그라운드 창을 대상으로 고정하고 틱 루프를 건다. */
  private beginTicking(cfg: AutoLikeConfig): void {
    const n = getNative();
    if (!n) return;

    this.targetHwnd = n.getForegroundWindow();
    if (!this.targetHwnd || this.isOwnWindow(this.targetHwnd)) {
      this.clearTimers();
      this.targetHwnd = 0;
      this.status = {
        ...this.idleStatus(),
        error: "Tikke 창은 대상이 될 수 없습니다. 좋아요를 누를 창을 맨 앞에 둔 뒤 다시 시작하세요.",
      };
      this.push();
      return;
    }
    this.status.targetTitle = n.getWindowText(this.targetHwnd);
    this.status.phase = "running";
    this.status.startedAt = Date.now();

    if (cfg.clickEnabled) {
      const ms = Math.round(10000 / clampRate(cfg.clickPerTenSec));
      this.clickTimer = setInterval(() => this.tickClick(), ms);
    }
    if (cfg.keyEnabled) {
      const ms = Math.round(10000 / clampRate(cfg.keyPerTenSec));
      this.keyTimer = setInterval(() => this.tickKey(), ms);
    }

    const stopMin = Math.max(0, Math.round(cfg.autoStopMin));
    if (stopMin > 0) {
      this.status.autoStopAt = Date.now() + stopMin * 60000;
      this.autoStopTimer = setTimeout(() => this.stop(), stopMin * 60000);
    }

    // 틱마다 IPC를 보내면 초당 8회가 되므로 상태 push는 1초로 묶는다.
    this.pushTimer = setInterval(() => this.push(), 1000);
    this.push();
  }

  /** 대상 창이 아직 맨 앞인지 확인. 아니면 입력을 보내지 않는다. */
  private onTarget(): boolean {
    const n = getNative();
    if (!n) return false;
    if (n.getForegroundWindow() === this.targetHwnd) return true;
    this.status.skipped += 1;
    return false;
  }

  private tickClick(): void {
    if (!this.onTarget()) return;
    const n = getNative();
    if (!n) return;
    const pair = Buffer.concat([
      mouseInput(MOUSEEVENTF_LEFTDOWN),
      mouseInput(MOUSEEVENTF_LEFTUP),
    ]);
    n.sendInput(2, pair, INPUT_SIZE);
    // 더블클릭은 클릭 2회가 아니라 짧은 간격의 down/up 두 쌍이어야 한다.
    if (this.pendingClickGap) clearTimeout(this.pendingClickGap);
    this.pendingClickGap = setTimeout(() => {
      this.pendingClickGap = null;
      if (!this.status.running || !this.onTarget()) return;
      n.sendInput(2, pair, INPUT_SIZE);
      this.status.clickCount += 1;
    }, DOUBLE_CLICK_GAP_MS);
  }

  private tickKey(): void {
    if (!this.onTarget()) return;
    const n = getNative();
    if (!n) return;
    const pair = Buffer.concat([keyInput(this.vk, 0), keyInput(this.vk, KEYEVENTF_KEYUP)]);
    n.sendInput(2, pair, INPUT_SIZE);
    this.status.keyCount += 1;
  }

  private registerHotkey(accel: string): boolean {
    this.unregisterHotkey();
    if (!accel) return false;
    try {
      const ok = globalShortcut.register(accel, () => this.stop());
      if (ok) this.registeredHotkey = accel;
      return ok;
    } catch {
      return false;
    }
  }

  private unregisterHotkey(): void {
    if (!this.registeredHotkey) return;
    try {
      globalShortcut.unregister(this.registeredHotkey);
    } catch {
      /* 이미 해제된 경우 무시 */
    }
    this.registeredHotkey = "";
  }

  private clearTimers(): void {
    for (const t of [this.clickTimer, this.keyTimer, this.countdownTimer, this.pushTimer]) {
      if (t) clearInterval(t);
    }
    if (this.autoStopTimer) clearTimeout(this.autoStopTimer);
    if (this.pendingClickGap) clearTimeout(this.pendingClickGap);
    this.clickTimer = null;
    this.keyTimer = null;
    this.countdownTimer = null;
    this.pushTimer = null;
    this.autoStopTimer = null;
    this.pendingClickGap = null;
    this.unregisterHotkey();
  }

  stop(): AutoLikeStatus {
    const wasRunning = this.status.running;
    this.clearTimers();
    this.targetHwnd = 0;
    this.status = {
      ...this.status,
      running: false,
      phase: "idle",
      countdownLeft: 0,
      startedAt: null,
      autoStopAt: null,
      hotkeyOk: false,
      error: wasRunning ? "" : this.status.error,
    };
    this.push();
    return this.getStatus();
  }
}

export const autoLikeService = new AutoLikeService();
