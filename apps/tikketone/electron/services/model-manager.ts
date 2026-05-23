// 모델 다운로드 및 Python 환경 관리
import { app } from "electron";
import { join } from "path";
import { existsSync, mkdirSync, createWriteStream, statSync } from "fs";
import { execSync, spawn } from "child_process";
import { pipeline } from "stream/promises";
import { net } from "electron";

export interface ModelInfo {
  engine: "tikketone";
  name: string;
  sizeGB: number;
  downloaded: boolean;
  downloadPath: string;
}

export interface PythonStatus {
  available: boolean;
  version?: string;
  path?: string;
  packagesInstalled: Record<string, boolean>;
}

function engineDir(engine: string): string {
  const base = app.isPackaged
    ? join(process.execPath, "../engine")
    : join(__dirname, "../../engine");
  return join(base, engine);
}

const FIXED_MODEL_DIRS: Record<string, string> = {
  tikketone: "C:/models/tikketone-base",
};

function modelDir(engine: string): string {
  if (FIXED_MODEL_DIRS[engine]) return FIXED_MODEL_DIRS[engine];
  return join(app.getPath("userData"), "models", engine);
}

let _pythonCache: PythonStatus | null = null;

export function checkPython(): PythonStatus {
  if (_pythonCache) return _pythonCache;
  // py -3.12 우선 (엔진 실행과 동일 버전 사용)
  const cmds = [
    { cmd: "py", args: ["-3.12"] },
    { cmd: "py", args: [] },
    { cmd: "python3", args: [] },
    { cmd: "python", args: [] },
  ];
  for (const { cmd, args } of cmds) {
    try {
      const fullCmd = [cmd, ...args, "--version"].join(" ");
      const version = execSync(fullCmd, { timeout: 2000 }).toString().trim();
      if (version.includes("3.")) {
        const path = args.length ? `${cmd} ${args.join(" ")}` : cmd;
        const packages = checkPythonPackages(path);
        _pythonCache = { available: true, version, path, packagesInstalled: packages };
        return _pythonCache;
      }
    } catch {}
  }
  _pythonCache = { available: false, packagesInstalled: {} };
  return _pythonCache;
}

function checkPythonPackages(pythonCmd: string): Record<string, boolean> {
  const packages = ["torch", "transformers", "soundfile", "numpy", "accelerate"];
  const result: Record<string, boolean> = {};
  for (const pkg of packages) {
    try {
      execSync(`${pythonCmd} -c "import ${pkg}"`, { timeout: 2000 });
      result[pkg] = true;
    } catch {
      result[pkg] = false;
    }
  }
  return result;
}

function runPip(
  python: PythonStatus,
  args: string[],
  onLog: (line: string) => void,
  timeoutMs = 10 * 60 * 1000,
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    // "py -3.12" 형태 분리
    const [pyExe, ...pyExtraArgs] = (python.path ?? "python").split(" ");
    const proc = spawn(pyExe, [...pyExtraArgs, "-m", "pip", ...args], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    proc.stdout?.on("data", (d: Buffer) => onLog(d.toString().trim()));
    proc.stderr?.on("data", (d: Buffer) => onLog(d.toString().trim()));
    proc.on("exit", (code) => {
      resolve(code === 0 ? { ok: true } : { ok: false, error: `pip 종료 코드: ${code}` });
    });
    setTimeout(() => { proc.kill(); resolve({ ok: false, error: "설치 타임아웃" }); }, timeoutMs);
  });
}

export async function installPythonPackages(
  engine: "tikketone",
  onLog: (line: string) => void
): Promise<{ ok: boolean; error?: string }> {
  const reqPath = join(engineDir(engine), "requirements.txt");
  if (!existsSync(reqPath)) {
    return { ok: false, error: "requirements.txt 없음" };
  }

  const python = checkPython();
  if (!python.available) {
    return { ok: false, error: "Python 3.x가 필요합니다. python.org에서 설치하세요." };
  }

  onLog("패키지 설치 중...");
  const pipArgs = ["install", "-r", reqPath, "-q"];
  const base = await runPip(python, pipArgs, onLog);
  if (!base.ok) return base;

  return { ok: true };
}

export function getModelInfo(engine: "tikketone"): ModelInfo {
  const dir = modelDir(engine);
  const nameMap = { tikketone: "Tikketone-TTS (0.6B)" };
  const sizeMap = { tikketone: 2.0 };
  const name = nameMap[engine];
  const sizeGB = sizeMap[engine];

  let downloaded = false;
  if (existsSync(dir)) {
    try {
      const files = require("fs").readdirSync(dir);
      downloaded = files.length > 0;
    } catch {}
  }

  return { engine, name, sizeGB, downloaded, downloadPath: dir };
}

export function downloadModel(
  engine: "tikketone",
  onProgress: (pct: number, msg: string) => void
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const python = checkPython();
    if (!python.available) {
      resolve({ ok: false, error: "Python 필요" });
      return;
    }

    const dir = modelDir(engine);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

    const modelIdMap: Record<string, string> = {
      tikketone: "Qwen/Qwen3-TTS-12Hz-0.6B-Base",
    };
    const modelId = modelIdMap[engine] ?? "Qwen/Qwen3-TTS-12Hz-0.6B-Base";

    onProgress(0, `${modelId} 다운로드 시작...`);

    const script = `
import sys
from huggingface_hub import snapshot_download
import os

model_id = "${modelId}"
local_dir = r"${dir.replace(/\\/g, "\\\\")}"
os.makedirs(local_dir, exist_ok=True)

print(f"Downloading {model_id}...", flush=True)
snapshot_download(
    repo_id=model_id,
    local_dir=local_dir,
    ignore_patterns=["*.gguf", "*.bin.index.json"],
)
print("DOWNLOAD_COMPLETE", flush=True)
`;

    const [dlPyExe, ...dlPyArgs] = (python.path ?? "python").split(" ");
    const proc = spawn(dlPyExe, [...dlPyArgs, "-c", script], { stdio: ["pipe", "pipe", "pipe"] });
    let pct = 0;

    proc.stdout?.on("data", (d: Buffer) => {
      const line = d.toString().trim();
      if (line === "DOWNLOAD_COMPLETE") {
        onProgress(100, "완료");
        proc.kill();
        resolve({ ok: true });
      } else {
        pct = Math.min(pct + 2, 95);
        onProgress(pct, line.slice(0, 80));
      }
    });

    proc.stderr?.on("data", (d: Buffer) => {
      const line = d.toString().trim();
      if (line) onProgress(pct, line.slice(0, 80));
    });

    proc.on("exit", (code) => {
      if (code !== 0) resolve({ ok: false, error: `다운로드 실패 (코드: ${code})` });
    });

    setTimeout(() => {
      proc.kill();
      resolve({ ok: false, error: "다운로드 타임아웃 (60분)" });
    }, 60 * 60 * 1000);
  });
}
