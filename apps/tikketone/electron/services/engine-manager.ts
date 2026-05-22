// TTS 엔진 관리 — Tikketone / Fish Speech 전환 및 합성 처리
import { spawn, ChildProcess } from "child_process";
import { join, dirname, basename } from "path";
import { app } from "electron";
import { existsSync, copyFileSync } from "fs";
import { tmpdir } from "os";

export type EngineType = "tikketone" | "fish";
export type EngineStatus = "idle" | "loading" | "ready" | "error";

interface SynthResult {
  audioBase64?: string;
  error?: string;
  duration?: number;
  sampleRate?: number;
  rtf?: number;
}

interface VoiceInfo {
  id: string;
  name: string;
  engine: EngineType;
}

export class EngineManager {
  private process: ChildProcess | null = null;
  private status: EngineStatus = "idle";
  private currentEngine: EngineType | null = null;
  private currentVoice: VoiceInfo | null = null;
  private enginePort = 18184;
  private pendingRequests = new Map<string, { resolve: (r: SynthResult) => void; reject: (e: Error) => void }>();

  getStatus(): { status: EngineStatus; engine: EngineType | null; voice: VoiceInfo | null } {
    return { status: this.status, engine: this.currentEngine, voice: this.currentVoice };
  }

  getCurrentVoiceInfo(): VoiceInfo | null {
    return this.currentVoice;
  }

  async getGpuInfo(): Promise<{ available: boolean; name?: string; vram?: number }> {
    try {
      const { execSync } = await import("child_process");
      const out = execSync("nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits", { timeout: 5000 }).toString().trim();
      const [name, vram] = out.split(",").map((s) => s.trim());
      return { available: true, name, vram: parseInt(vram) };
    } catch {
      return { available: false };
    }
  }

  async initialize(engineType: EngineType): Promise<{ ok: boolean; error?: string }> {
    if (this.status === "loading") return { ok: false, error: "이미 로딩 중" };

    this.status = "loading";
    this.currentEngine = engineType;

    try {
      await this.stopProcess();

      const engineDir = this.getEngineDir(engineType);
      const scriptPath = join(engineDir, "server.py");

      if (!existsSync(scriptPath)) {
        this.status = "error";
        return { ok: false, error: `엔진 스크립트 없음: ${scriptPath}` };
      }

      // 한글/비ASCII 경로에서 py 실행 시 인코딩 오류 방어 — tmpdir로 복사
      const safeScriptPath = /[^\x00-\x7F]/.test(scriptPath)
        ? (() => { const dst = join(tmpdir(), basename(scriptPath)); copyFileSync(scriptPath, dst); return dst; })()
        : scriptPath;
      await this.startPythonProcess(safeScriptPath, engineType);
      this.status = "ready";
      return { ok: true };
    } catch (err) {
      this.status = "error";
      return { ok: false, error: String(err) };
    }
  }

  private getEngineDir(engineType: EngineType): string {
    const base = app.isPackaged
      ? join(dirname(app.getPath("exe")), "engine")
      : join(__dirname, "../../engine");
    return join(base, engineType);
  }

  private async startPythonProcess(scriptPath: string, engine: EngineType): Promise<void> {
    return new Promise((resolve, reject) => {
      const modelDirMap: Record<EngineType, string> = {
        fish: "C:/models/fish-speech-1.5",
        tikketone: "C:/models/tikketone-base",
      };
      const modelDir = modelDirMap[engine];
      const scriptArgs = [scriptPath, "--port", String(this.enginePort), "--engine", engine, "--model-dir", modelDir];
      // fish: Python 3.12 사용 (3.14 metaclass 호환성 문제)
      const needsPy312 = engine === "fish";
      const [pythonCmd, pythonArgs] = process.platform === "win32"
        ? (needsPy312 ? ["py", ["-3.12", ...scriptArgs]] : ["py", scriptArgs])
        : ["python3", scriptArgs];
      this.process = spawn(pythonCmd, pythonArgs, {
        stdio: ["pipe", "pipe", "pipe"],
      });

      let ready = false;
      const timeout = setTimeout(() => {
        if (!ready) reject(new Error("엔진 시작 타임아웃 (30초)"));
      }, 30000);

      this.process.stdout?.on("data", (data: Buffer) => {
        const line = data.toString();
        console.log(`[engine:${engine}]`, line.trim());
        if (line.includes("TIKKETONE_READY") && !ready) {
          ready = true;
          clearTimeout(timeout);
          resolve();
        }
      });

      this.process.stderr?.on("data", (data: Buffer) => {
        console.error(`[engine:${engine}:err]`, data.toString().trim());
      });

      this.process.on("exit", (code) => {
        if (!ready) {
          clearTimeout(timeout);
          reject(new Error(`엔진 프로세스 종료 (code: ${code})`));
        }
        this.status = "idle";
      });
    });
  }

  async loadVoice(voiceId: string, embeddingPath: string): Promise<{ ok: boolean; error?: string }> {
    if (this.status !== "ready") return { ok: false, error: "엔진이 준비되지 않음" };

    try {
      const res = await fetch(`http://127.0.0.1:${this.enginePort}/load_voice`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice_id: voiceId, embedding_path: embeddingPath }),
      });
      const data = await res.json() as { ok: boolean; error?: string; name?: string };
      if (data.ok) {
        this.currentVoice = { id: voiceId, name: data.name ?? voiceId, engine: this.currentEngine! };
      }
      return data;
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }

  async synthesize(text: string, voiceId?: string, speed?: number): Promise<SynthResult> {
    if (this.status !== "ready") return { error: "엔진이 준비되지 않음" };

    try {
      const res = await fetch(`http://127.0.0.1:${this.enginePort}/synthesize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          voice_id: voiceId ?? this.currentVoice?.id,
          speed: speed ?? 1.0,
        }),
      });
      const data = await res.json() as SynthResult;
      return data;
    } catch (err) {
      return { error: String(err) };
    }
  }

  async stop(): Promise<{ ok: boolean }> {
    await this.stopProcess();
    this.status = "idle";
    this.currentEngine = null;
    this.currentVoice = null;
    return { ok: true };
  }

  private async stopProcess(): Promise<void> {
    if (this.process) {
      this.process.kill();
      this.process = null;
    }
  }

  shutdown(): void {
    void this.stopProcess();
  }
}
