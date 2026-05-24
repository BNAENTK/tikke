// Tikketonic 로컬 TTS 서버 관리 — supertonic serve 프로세스 래핑
import { ChildProcess, spawn, execFile, exec } from "child_process";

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
    execFile("python3", ["--version"], (err) => {
      if (!err) { resolve("python3"); return; }
      execFile("python", ["--version"], (err2) => {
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
    execFile(py, ["-c", script], (err, stdout) => {
      if (err) { resolve(null); return; }
      const p = stdout.trim();
      resolve(p || null);
    });
  });
}

export async function checkInstalled(): Promise<boolean> {
  const py = await findPython();
  return new Promise((resolve) => {
    execFile(py, ["-c", "import supertonic"], (err) => resolve(!err));
  });
}

export async function installSupertonic(
  onLog?: (line: string) => void,
): Promise<{ ok: boolean; log: string }> {
  _installing = true;
  _installLog = "";
  const py = await findPython();
  return new Promise((resolve) => {
    // Windows 대괄호 이스케이프 문제 → python -m pip 사용, 패키지명 따옴표 불필요
    const p = spawn(py, ["-m", "pip", "install", "supertonic[serve]", "--progress-bar", "off"], {
      shell: false,
    });
    let log = "";
    const append = (d: Buffer) => {
      const line = d.toString();
      log += line;
      if (log.length > INSTALL_LOG_CAP * 4) log = log.slice(-INSTALL_LOG_CAP * 4);
      appendInstallLog(line);
      onLog?.(line);
    };
    p.stdout?.on("data", append);
    p.stderr?.on("data", append);
    p.on("close", (code) => { _installing = false; resolve({ ok: code === 0, log }); });
    p.on("error", (e) => { _installing = false; resolve({ ok: false, log: e.message }); });
  });
}

// 포트에 이미 supertonic 서버가 떠 있는지 확인
async function isPortAlreadyRunning(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE_URL}/v1/styles`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch { return false; }
}

// 포트 점유 프로세스 강제 종료 (Windows: netstat + taskkill)
function killPortProcess(port: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      exec(`netstat -ano | findstr :${port}`, (_err, stdout) => {
        const pids = [...new Set(
          stdout.split("\n")
            .map((l) => l.trim().split(/\s+/).pop() ?? "")
            .filter((p) => /^\d+$/.test(p) && p !== "0"),
        )];
        if (pids.length === 0) { resolve(); return; }
        exec(`taskkill /F /PID ${pids.join(" /PID ")}`, () => resolve());
      });
    } else {
      exec(`lsof -ti :${port} | xargs kill -9`, () => resolve());
    }
  });
}

export async function startServer(
  onLog?: (line: string) => void,
): Promise<{ ok: boolean; error?: string }> {
  if (_status === "running") return { ok: true };
  if (_status === "starting") return { ok: false, error: "이미 시작 중" };

  // 새 사이클 시작 시 로그/재기동 카운터 리셋
  _installLog = "";

  // 포트 이미 점유 중인 경우
  if (await isPortAlreadyRunning()) {
    _status = "running";
    return { ok: true };
  }

  // 이전 프로세스가 포트만 잡고 있는 경우 강제 종료
  await killPortProcess(PORT);
  await new Promise((r) => setTimeout(r, 500));

  // Python 사전 검사 — 없으면 즉시 중단 (auto-install 비활성화 시 더 안전)
  const pyCheck = await findPython();
  const pyOk = await new Promise<boolean>((resolve) => {
    execFile(pyCheck, ["--version"], (err) => resolve(!err));
  });
  if (!pyOk) {
    _status = "stopped";
    return { ok: false, error: "Python 미설치. python.org에서 Python 3.10+ 설치 후 재시도." };
  }

  // 미설치 시 자동 설치
  const installed = await checkInstalled();
  if (!installed) {
    _status = "starting";
    const { ok, log } = await installSupertonic(onLog);
    if (!ok) {
      _status = "stopped";
      return { ok: false, error: `설치 실패:\n${log.slice(-300)}` };
    }
  }

  _status = "starting";

  // supertonic CLI 실행 파일 탐색 (python -m supertonic은 __main__ 미지원)
  const exePath = await findSupertonicExe();
  const py = await findPython();

  try {
    if (exePath) {
      serverProcess = spawn(exePath, ["serve", "--host", HOST, "--port", String(PORT)], {
        shell: false, detached: false,
      });
    } else {
      // 폴백: supertonic 패키지 내부 serve 진입점 직접 호출
      serverProcess = spawn(py, [
        "-c",
        `from supertonic.cli import serve; serve(host="${HOST}", port=${PORT})`,
      ], { shell: false, detached: false });
    }
  } catch (spawnErr) {
    _status = "stopped";
    return { ok: false, error: `프로세스 실행 실패: ${String(spawnErr)}` };
  }
  if (!serverProcess) {
    _status = "stopped";
    return { ok: false, error: "프로세스 생성 실패" };
  }

  return new Promise((resolve) => {
    let started = false;
    let stderr = "";

    serverProcess!.stderr?.on("data", (d: Buffer) => {
      const line = d.toString();
      stderr += line;
      onLog?.(line);
    });
    serverProcess!.stdout?.on("data", (d: Buffer) => {
      onLog?.(d.toString());
    });

    const checkReady = async () => {
      // 첫 실행 시 모델 다운로드 가능 → 최대 10분 대기
      for (let i = 0; i < 600; i++) {
        await new Promise((r) => setTimeout(r, 1000));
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
        resolve({ ok: false, error: "서버 시작 타임아웃 (10분)" });
      }
    };

    serverProcess!.on("error", (e) => {
      _status = "error";
      if (!started) { started = true; resolve({ ok: false, error: e.message }); }
    });

    serverProcess!.on("close", async (code) => {
      serverProcess = null;

      // 포트 충돌 감지 → 자동으로 포트 킬 후 재시도
      if (!started && stderr.includes("10048")) {
        onLog?.("포트 충돌 감지 → 자동 재시작 중...\n");
        await killPortProcess(PORT);
        await new Promise((r) => setTimeout(r, 800));
        _status = "stopped";
        started = true;
        resolve(await startServer(onLog));
        return;
      }

      // 정상 종료 후 재기동 (running 상태 중 예기치 않게 종료된 경우)
      if (_status === "running") {
        _status = "stopped";
        if (canAutoRestart()) {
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
        resolve({ ok: false, error: `프로세스 종료 (code ${code})` });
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
