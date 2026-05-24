// Tikketonic 로컬 TTS 서버 관리 — supertonic serve 프로세스 래핑
import { ChildProcess, spawn, execFile, exec } from "child_process";
import { appendFileSync, mkdirSync, openSync, closeSync } from "fs";
import { join } from "path";
import { app } from "electron";

// 디버그 파일 로그 — 크래시 후에도 남도록 fs sync 사용
let _logPath: string | null = null;
function getLogPath(): string {
  if (_logPath) return _logPath;
  try {
    const dir = join(app.getPath("userData"), "logs");
    mkdirSync(dir, { recursive: true });
    _logPath = join(dir, "tikketonic.log");
  } catch { _logPath = ""; }
  return _logPath;
}
export function getLogFilePath(): string { return getLogPath(); }
function flog(msg: string): void {
  try {
    const p = getLogPath(); if (!p) return;
    const ts = new Date().toISOString();
    appendFileSync(p, `[${ts}] ${msg}\n`, { encoding: "utf-8" });
  } catch {}
}

const PORT = 7788;
const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;

let serverProcess: ChildProcess | null = null;
let _status: "stopped" | "starting" | "running" | "error" = "stopped";
// 설치 진행 중 로그 스트림 (IPC push용)
let _installLog = "";
let _installing = false;
const INSTALL_LOG_CAP = 4 * 1024;
// 1분 윈도우 내 자동 재기동 카운터 (무한 루프 방지)
const RESTART_WINDOW_MS = 60_000;
const RESTART_LIMIT = 3;
const _restartTimestamps: number[] = [];
function canAutoRestart(): boolean {
  const now = Date.now();
  while (_restartTimestamps.length && now - _restartTimestamps[0] > RESTART_WINDOW_MS) _restartTimestamps.shift();
  if (_restartTimestamps.length >= RESTART_LIMIT) return false;
  _restartTimestamps.push(now);
  return true;
}
function appendInstallLog(line: string): void {
  _installLog += line;
  if (_installLog.length > INSTALL_LOG_CAP) _installLog = _installLog.slice(-INSTALL_LOG_CAP);
}

export function getStatus(): "stopped" | "starting" | "running" | "error" { return _status; }
export function getInstallLog(): string { return _installLog; }
export function isInstalling(): boolean { return _installing; }

// python 실행 파일 탐색 (python3 → python 순)
function findPython(): Promise<string> {
  return new Promise((resolve) => {
    execFile("python3", ["--version"], { windowsHide: true }, (err) => {
      if (!err) { resolve("python3"); return; }
      execFile("python", ["--version"], { windowsHide: true }, (err2) => {
        resolve(err2 ? "python" : "python");
      });
    });
  });
}

// supertonic CLI 실행 파일 경로 탐색
// shutil.which → Scripts 폴더 직접 탐색 → 없으면 null
async function findSupertonicExe(): Promise<string | null> {
  const py = await findPython();
  return new Promise((resolve) => {
    const script = `
import shutil, sys, os
p = shutil.which('supertonic')
if not p:
    # Python Scripts 디렉터리 직접 탐색
    base = os.path.dirname(sys.executable)
    for candidate in [
        os.path.join(base, 'Scripts', 'supertonic.exe'),
        os.path.join(base, 'Scripts', 'supertonic'),
        os.path.join(base, 'bin', 'supertonic'),
    ]:
        if os.path.exists(candidate):
            p = candidate
            break
print(p or '')
`.trim();
    execFile(py, ["-c", script], { windowsHide: true }, (err, stdout) => {
      if (err) { resolve(null); return; }
      const p = stdout.trim();
      resolve(p || null);
    });
  });
}

export async function checkInstalled(): Promise<boolean> {
  const py = await findPython();
  return new Promise((resolve) => {
    execFile(py, ["-c", "import supertonic"], { windowsHide: true }, (err) => resolve(!err));
  });
}

function openLogFd(): number | null {
  try {
    const p = getLogPath(); if (!p) return null;
    return openSync(p, "a");
  } catch { return null; }
}

export async function installSupertonic(
  onLog?: (line: string) => void,
): Promise<{ ok: boolean; log: string }> {
  _installing = true;
  _installLog = "";
  flog("installSupertonic 시작");
  const py = await findPython();
  flog(`findPython → ${py}`);
  onLog?.("supertonic 설치 시작 (수 분 소요)...\n");
  return new Promise((resolve) => {
    let p: ChildProcess;
    const logFd = openLogFd();
    try {
      // stdout/stderr 커널이 파일에 직접 기록 → Node 버퍼 부담 0 + 로그 캡처
      p = spawn(py, ["-m", "pip", "install", "supertonic[serve]", "--quiet", "--progress-bar", "off"], {
        shell: false, windowsHide: true,
        stdio: ["ignore", logFd ?? "ignore", logFd ?? "ignore"],
      });
      flog(`pip spawn ok (pid=${p.pid})`);
    } catch (spawnErr) {
      _installing = false;
      flog(`pip spawn FAIL: ${String(spawnErr)}`);
      if (logFd != null) try { closeSync(logFd); } catch {}
      resolve({ ok: false, log: `spawn 실패: ${String(spawnErr)}` });
      return;
    }
    // 진행 표시용 살아있음 신호 (10초마다)
    const heartbeat = setInterval(() => onLog?.(`설치 진행 중... (${Math.floor(Date.now()/1000)%60}s)\n`), 10_000);
    p.on("close", (code) => {
      clearInterval(heartbeat);
      _installing = false;
      if (logFd != null) try { closeSync(logFd); } catch {}
      const ok = code === 0;
      flog(`pip close code=${code}`);
      onLog?.(ok ? "설치 완료.\n" : `설치 실패 (exit ${code}). python -m pip install supertonic[serve] 수동 실행 권장.\n`);
      resolve({ ok, log: ok ? "ok" : `pip exit ${code}` });
    });
    p.on("error", (e) => {
      clearInterval(heartbeat);
      _installing = false;
      if (logFd != null) try { closeSync(logFd); } catch {}
      flog(`pip error ${e.message}`);
      resolve({ ok: false, log: e.message });
    });
  });
}

// 포트에 이미 supertonic 서버가 떠 있는지 확인
async function isPortAlreadyRunning(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE_URL}/v1/styles`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch { return false; }
}

// 포트 점유 프로세스 강제 종료 — shell pipe 제거 (exec → execFile, JS에서 grep)
// 이전: exec("netstat | findstr") shell pipe → 일부 환경에서 Electron 메인 크래시
function killPortProcess(port: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (): void => { if (!done) { done = true; resolve(); } };
    // 5초 안전 타임아웃
    const timer = setTimeout(finish, 5000);
    try {
      if (process.platform === "win32") {
        execFile("netstat", ["-ano"], { maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
          clearTimeout(timer);
          try {
            if (err || !stdout) { finish(); return; }
            const needle = `:${port}`;
            const pids = [...new Set(
              stdout.split("\n")
                .filter((l) => l.includes(needle))
                .map((l) => l.trim().split(/\s+/).pop() ?? "")
                .filter((p) => /^\d+$/.test(p) && p !== "0" && Number(p) !== process.pid),
            )];
            if (pids.length === 0) { finish(); return; }
            const killArgs = ["/F"];
            for (const pid of pids) { killArgs.push("/PID", pid); }
            execFile("taskkill", killArgs, { windowsHide: true }, () => finish());
          } catch { finish(); }
        });
      } else {
        execFile("lsof", ["-ti", `:${port}`], (err, stdout) => {
          clearTimeout(timer);
          try {
            if (err || !stdout) { finish(); return; }
            const pids = stdout.split("\n").map((s) => s.trim()).filter(Boolean);
            if (pids.length === 0) { finish(); return; }
            execFile("kill", ["-9", ...pids], () => finish());
          } catch { finish(); }
        });
      }
    } catch (e) {
      clearTimeout(timer);
      flog(`killPortProcess sync throw: ${String(e)}`);
      finish();
    }
  });
}

export async function startServer(
  onLog?: (line: string) => void,
): Promise<{ ok: boolean; error?: string }> {
  flog(`[1] startServer 진입 (status=${_status})`);
  if (_status === "running") { flog("[1a] 이미 running 반환"); return { ok: true }; }
  if (_status === "starting") { flog("[1b] 이미 starting 반환"); return { ok: false, error: "이미 시작 중" }; }

  flog("[2] _installLog 리셋");
  _installLog = "";

  flog("[3] isPortAlreadyRunning 호출 전");
  let portRunning = false;
  try { portRunning = await isPortAlreadyRunning(); }
  catch (err) { flog(`[3!] isPortAlreadyRunning throw: ${String(err)}`); }
  flog(`[3✓] isPortAlreadyRunning → ${portRunning}`);
  if (portRunning) { _status = "running"; return { ok: true }; }

  flog("[4] killPortProcess 호출 전");
  try { await killPortProcess(PORT); }
  catch (err) { flog(`[4!] killPortProcess throw: ${String(err)}`); }
  flog("[4✓] killPortProcess 완료");

  await new Promise((r) => setTimeout(r, 500));
  flog("[5] 500ms 대기 완료");

  flog("[6] findPython 호출");
  const pyCheck = await findPython();
  flog(`[6✓] findPython → ${pyCheck}`);
  const pyOk = await new Promise<boolean>((resolve) => {
    execFile(pyCheck, ["--version"], { windowsHide: true }, (err) => resolve(!err));
  });
  flog(`[7] Python --version OK=${pyOk}`);
  if (!pyOk) {
    _status = "stopped";
    return { ok: false, error: "Python 미설치. python.org에서 Python 3.10+ 설치 후 재시도." };
  }

  flog("[8] checkInstalled 호출");
  const installed = await checkInstalled();
  flog(`[8✓] checkInstalled → ${installed}`);
  if (!installed) {
    _status = "starting";
    flog("[9] installSupertonic 시작");
    const { ok, log } = await installSupertonic(onLog);
    flog(`[9✓] installSupertonic 완료 ok=${ok}`);
    if (!ok) {
      _status = "stopped";
      return { ok: false, error: `설치 실패:\n${log.slice(-300)}` };
    }
  }

  _status = "starting";

  flog("[10] findSupertonicExe + findPython");
  const exePath = await findSupertonicExe();
  const py = await findPython();
  flog(`[10✓] exePath=${exePath ?? "(없음)"} py=${py}`);

  flog(`supertonic spawn 준비 (exePath=${exePath ?? "(없음)"}, py=${py})`);
  const serveLogFd = openLogFd();
  try {
    // stdout/stderr 커널이 파일에 직접 → Node 버퍼 부담 0 + 크래시 원인 로그 캡처
    if (exePath) {
      serverProcess = spawn(exePath, ["serve", "--host", HOST, "--port", String(PORT)], {
        shell: false, detached: false, windowsHide: true,
        stdio: ["ignore", serveLogFd ?? "ignore", serveLogFd ?? "ignore"],
      });
    } else {
      serverProcess = spawn(py, [
        "-c",
        `from supertonic.cli import serve; serve(host="${HOST}", port=${PORT})`,
      ], {
        shell: false, detached: false, windowsHide: true,
        stdio: ["ignore", serveLogFd ?? "ignore", serveLogFd ?? "ignore"],
      });
    }
    flog(`supertonic spawn ok (pid=${serverProcess?.pid})`);
  } catch (spawnErr) {
    _status = "stopped";
    flog(`supertonic spawn FAIL: ${String(spawnErr)}`);
    if (serveLogFd != null) try { closeSync(serveLogFd); } catch {}
    return { ok: false, error: `프로세스 실행 실패: ${String(spawnErr)}` };
  }
  if (!serverProcess) {
    _status = "stopped";
    return { ok: false, error: "프로세스 생성 실패" };
  }
  onLog?.("supertonic 서버 시작 중. 첫 실행 시 ONNX 모델 ~400MB 다운로드 (5~15분).\n");

  return new Promise((resolve) => {
    let started = false;

    const checkReady = async () => {
      // 첫 실행 시 모델 ~400MB 다운로드 → 최대 15분 대기
      for (let i = 0; i < 900; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        if (i > 0 && i % 15 === 0) onLog?.(`대기 중... ${i}s (모델 다운/로딩)\n`);
        try {
          const res = await fetch(`${BASE_URL}/v1/styles`, { signal: AbortSignal.timeout(2000) });
          if (res.ok) {
            _status = "running";
            if (!started) { started = true; resolve({ ok: true }); }
            return;
          }
        } catch { /* 아직 준비 안 됨 */ }
      }
      if (!started) {
        started = true;
        _status = "error";
        resolve({ ok: false, error: "서버 시작 타임아웃 (15분)" });
      }
    };

    serverProcess!.on("error", (e) => {
      _status = "error";
      if (!started) { started = true; resolve({ ok: false, error: e.message }); }
    });

    serverProcess!.on("close", (code) => {
      serverProcess = null;

      // 정상 동작 중 예기치 않게 종료된 경우 — 재기동 한도 내에서만 시도
      if (_status === "running") {
        _status = "stopped";
        if (canAutoRestart()) {
          onLog?.(`서버 종료됨 (code ${code}) → 재기동 중...\n`);
          setTimeout(() => void startServer(onLog), 2000);
        } else {
          _status = "error";
          onLog?.("자동 재기동 한도 초과 (1분 내 3회). 중단.\n");
        }
        return;
      }

      _status = "stopped";
      if (!started) {
        started = true;
        resolve({ ok: false, error: `프로세스 종료 (code ${code}). 포트 7788 점유 가능성 — netstat -ano | findstr 7788 확인` });
      }
    });

    void checkReady();
  });
}

export function stopServer(): void {
  if (serverProcess) {
    try { serverProcess.kill(); } catch { /* 이미 종료됨 */ }
    serverProcess = null;
  }
  _status = "stopped";
}

export interface TikketonicRequest {
  text: string;
  voice?: string;   // M1–M5, F1–F5 또는 커스텀 이름
  lang?: string;    // ISO 639-1 (ko, en, ja, ...)
  steps?: number;   // 5~12, 기본 8
  speed?: number;   // 0.7~2.0, 기본 1.0
}

export async function synthesize(req: TikketonicRequest): Promise<{ audioBase64?: string; error?: string }> {
  if (_status !== "running") return { error: "Tikketonic 서버가 실행 중이 아닙니다" };
  try {
    const res = await fetch(`${BASE_URL}/v1/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: req.text,
        voice: req.voice ?? "M1",
        lang: req.lang ?? "ko",
        steps: req.steps ?? 8,
        speed: req.speed ?? 1.0,
        response_format: "wav",
      }),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => "");
      return { error: `HTTP ${res.status}: ${msg}` };
    }
    const buf = await res.arrayBuffer();
    const audioBase64 = Buffer.from(buf).toString("base64");
    return { audioBase64 };
  } catch (e) {
    return { error: String(e) };
  }
}
