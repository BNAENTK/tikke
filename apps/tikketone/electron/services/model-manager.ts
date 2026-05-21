// 모델 다운로드 및 Python 환경 관리
import { app } from "electron";
import { join } from "path";
import { existsSync, mkdirSync, createWriteStream, statSync } from "fs";
import { execSync, spawn } from "child_process";
import { pipeline } from "stream/promises";
import { net } from "electron";

export interface ModelInfo {
  engine: "qwen3" | "fish" | "cosyvoice";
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
  cosyvoice: "C:/models/cosyvoice2-0.5b",
  fish: "C:/models/fish-speech-1.5",
  qwen3: "C:/models/qwen3-tts",
};

function modelDir(engine: string): string {
  if (FIXED_MODEL_DIRS[engine]) return FIXED_MODEL_DIRS[engine];
  return join(app.getPath("userData"), "models", engine);
}

let _pythonCache: PythonStatus | null = null;

export function checkPython(): PythonStatus {
  if (_pythonCache) return _pythonCache;
  const cmds = ["py", "python", "python3"];
  for (const cmd of cmds) {
    try {
      const version = execSync(`${cmd} --version`, { timeout: 2000 }).toString().trim();
      if (version.includes("3.")) {
        const packages = checkPythonPackages(cmd);
        _pythonCache = { available: true, version, path: cmd, packagesInstalled: packages };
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

export function installPythonPackages(
  engine: "qwen3" | "fish" | "cosyvoice",
  onLog: (line: string) => void
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const reqPath = join(engineDir(engine), "requirements.txt");
    if (!existsSync(reqPath)) {
      resolve({ ok: false, error: "requirements.txt 없음" });
      return;
    }

    const python = checkPython();
    if (!python.available) {
      resolve({ ok: false, error: "Python 3.x가 필요합니다. python.org에서 설치하세요." });
      return;
    }

    const proc = spawn(python.path!, ["pip", "install", "-r", reqPath, "--progress-bar", "off"], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    proc.stdout?.on("data", (d: Buffer) => onLog(d.toString().trim()));
    proc.stderr?.on("data", (d: Buffer) => onLog(d.toString().trim()));
    proc.on("exit", (code) => {
      resolve(code === 0 ? { ok: true } : { ok: false, error: `pip 종료 코드: ${code}` });
    });
    setTimeout(() => { proc.kill(); resolve({ ok: false, error: "설치 타임아웃 (10분)" }); }, 10 * 60 * 1000);
  });
}

export function getModelInfo(engine: "qwen3" | "fish" | "cosyvoice"): ModelInfo {
  const dir = modelDir(engine);
  const nameMap = { qwen3: "Qwen3-TTS", fish: "Fish Speech 1.5", cosyvoice: "CosyVoice 2 (0.5B)" };
  const sizeMap = { qwen3: 2.1, fish: 0.5, cosyvoice: 1.5 };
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
  engine: "qwen3" | "fish" | "cosyvoice",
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
      qwen3: "Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice",
      fish: "fishaudio/fish-speech-1.5",
      cosyvoice: "FunAudioLLM/CosyVoice2-0.5B",
    };
    const modelId = modelIdMap[engine] ?? "FunAudioLLM/CosyVoice2-0.5B";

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

    const proc = spawn(python.path!, ["-c", script], { stdio: ["pipe", "pipe", "pipe"] });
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
