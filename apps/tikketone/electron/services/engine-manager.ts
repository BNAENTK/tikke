// Tikketone Python TTS 엔진 프로세스 관리 — qwen3 엔진
import { spawn, ChildProcess, execFile } from "child_process";
import * as path from "path";
import { app } from "electron";

export type EngineType = "tikketone";
export type EngineStatus = "idle" | "loading" | "ready" | "error";

const ENGINE_PORT = 18184;
const ENGINE_HOST = "127.0.0.1";
const ENGINE_BASE = `http://${ENGINE_HOST}:${ENGINE_PORT}`;

const ENGINE_SCRIPT: Record<EngineType, string> = {
  tikketone: "engine/tikketone/server.py",
};

const ENGINE_MODEL_DIR: Record<EngineType, string> = {
  tikketone: "C:/models/tikketone-base",
};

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

  getStatus(): { status: EngineStatus; engine: EngineType | null; voice: VoiceInfo | null } {
    return { status: this.status, engine: this.currentEngine, voice: this.currentVoice };
  }

  getCurrentVoiceInfo(): VoiceInfo | null {
    return this.currentVoice;
  }

  async getGpuInfo(): Promise<{ available: boolean; name?: string; vram?: number }> {
    try {
      const { execSync } = await import("child_process");
      const out = execSync(
        "nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits",
        { timeout: 5000 },
      ).toString().trim();
      const [name, vram] = out.split(",").map((s) => s.trim());
      return { available: true, name, vram: parseInt(vram) };
    } catch {
      return { available: false };
    }
  }

  private findPython(): Promise<string> {
    // sys.executable로 실제 경로 반환 — spawn shell:false 호환
    const candidates: Array<{ cmd: string; args: string[] }> = [
      { cmd: "py", args: ["-3.12"] },
      { cmd: "py", args: [] },
      { cmd: "python3", args: [] },
      { cmd: "python", args: [] },
    ];
    return new Promise((resolve) => {
      const tryNext = (i: number) => {
        if (i >= candidates.length) { resolve("python"); return; }
        const { cmd, args } = candidates[i];
        execFile(cmd, [...args, "-c", "import sys; print(sys.executable)"], (err, stdout) => {
          if (!err && stdout.trim()) resolve(stdout.trim());
          else tryNext(i + 1);
        });
      };
      tryNext(0);
    });
  }

  /** Python 엔진 프로세스 시작. stdout에서 TIKKETONE_READY 신호 대기. */
  async initialize(
    engineType: EngineType,
    onLog?: (line: string) => void,
  ): Promise<{ ok: boolean; error?: string }> {
    if (this.status === "loading") return { ok: false, error: "이미 로딩 중" };

    // 이미 같은 엔진 준비 상태라면 재사용
    if (this.status === "ready" && this.currentEngine === engineType) {
      return { ok: true };
    }

    this.status = "loading";
    this.currentEngine = engineType;

    try {
      await this._stopProcess();
      // 포트에 잔존 프로세스 있으면 강제 종료 후 새 서버 시작
      // (재사용 금지 — 코드 변경 반영 안 될 수 있음)

      const scriptPath = this._resolveScriptPath(engineType);
      const modelDir = ENGINE_MODEL_DIR[engineType];
      const pyCmd = await this.findPython();

      onLog?.(`[engine] 시작: ${pyCmd} ${scriptPath}\n`);
      onLog?.(`[engine] 모델: ${modelDir}\n`);

      // pyCmd = 실제 python.exe 전체 경로
      const cmdArgs = [
        scriptPath,
        "--port", String(ENGINE_PORT),
        "--engine", engineType,
        "--model-dir", modelDir,
      ];

      this.process = spawn(pyCmd, cmdArgs, {
        shell: false,
        cwd: this._appRoot(),
        env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
      });

      return await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        let resolved = false;
        const timeout = setTimeout(() => {
          if (!resolved) {
            resolved = true;
            this.status = "error";
            resolve({ ok: false, error: "엔진 시작 타임아웃 (5분)" });
          }
        }, 5 * 60 * 1000);

        const done = (ok: boolean, error?: string) => {
          if (resolved) return;
          resolved = true;
          clearTimeout(timeout);
          if (ok) this.status = "ready";
          else this.status = "error";
          resolve(ok ? { ok: true } : { ok: false, error });
        };

        this.process!.stdout?.on("data", (d: Buffer) => {
          const line = d.toString();
          onLog?.(line);
          if (line.includes("TIKKETONE_READY")) done(true);
        });

        this.process!.stderr?.on("data", (d: Buffer) => {
          const line = d.toString();
          onLog?.(line);
          // GPU 없음 오류 감지
          if (line.includes("[ERROR]")) done(false, line.trim());
        });

        this.process!.on("error", (e) => done(false, e.message));

        this.process!.on("close", (code) => {
          if (!resolved) done(false, `프로세스 종료 (code ${code})`);
        });
      });
    } catch (err) {
      this.status = "error";
      return { ok: false, error: String(err) };
    }
  }

  async loadVoice(
    voiceId: string,
    embeddingPath: string,
  ): Promise<{ ok: boolean; error?: string; name?: string }> {
    if (this.status !== "ready") return { ok: false, error: "엔진 준비 안 됨" };

    try {
      const res = await fetch(`${ENGINE_BASE}/load_voice`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice_id: voiceId, embedding_path: embeddingPath }),
        signal: AbortSignal.timeout(120000), // 첫 로드 시 워밍업 포함 최대 2분
      });
      const data = await res.json() as { ok?: boolean; error?: string; name?: string };
      if (data.ok) {
        this.currentVoice = {
          id: voiceId,
          name: data.name ?? voiceId,
          engine: this.currentEngine ?? "tikketone",
        };
      }
      return data.ok
        ? { ok: true, name: data.name }
        : { ok: false, error: data.error };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }

  async synthesize(
    text: string,
    _voiceId?: string,
    speed?: number,
  ): Promise<SynthResult> {
    if (this.status !== "ready") return { error: "엔진이 준비되지 않음" };

    try {
      const res = await fetch(`${ENGINE_BASE}/synthesize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, speed: speed ?? 1.0, format: "wav" }),
        signal: AbortSignal.timeout(60000),
      });
      const data = await res.json() as SynthResult & { error?: string };
      if (data.error) return { error: data.error };
      return {
        audioBase64: data.audioBase64,
        duration: data.duration,
        sampleRate: data.sampleRate,
        rtf: data.rtf,
      };
    } catch (err) {
      return { error: String(err) };
    }
  }

  /**
   * 문장 단위 스트리밍 합성.
   * SSE 스트림을 Node.js ReadableStream으로 반환.
   * tts-server.ts에서 클라이언트에 그대로 파이프.
   */
  async synthesizeStream(
    text: string,
    speed?: number,
  ): Promise<Response> {
    if (this.status !== "ready") {
      return new Response(
        JSON.stringify({ error: "엔진이 준비되지 않음" }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    }
    // Python SSE 스트림 그대로 반환 — tts-server.ts에서 파이프
    return fetch(`${ENGINE_BASE}/synthesize_stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, speed: speed ?? 1.0 }),
      signal: AbortSignal.timeout(120000),
    });
  }

  async stop(): Promise<{ ok: boolean }> {
    await this._stopProcess();
    this.status = "idle";
    this.currentEngine = null;
    this.currentVoice = null;
    return { ok: true };
  }

  shutdown(): void {
    void this._stopProcess();
  }

  // ── private helpers ─────────────────────────────────────────────────────────

  private async _stopProcess(): Promise<void> {
    if (this.process) {
      try { this.process.kill(); } catch { /* 이미 종료됨 */ }
      this.process = null;
    }
  }

  private async _isPortReady(): Promise<boolean> {
    try {
      const res = await fetch(`${ENGINE_BASE}/health`, {
        signal: AbortSignal.timeout(1500),
      });
      return res.ok;
    } catch { return false; }
  }

  private _appRoot(): string {
    // electron-vite dev: __dirname = out/main/ → ../.. = apps/tikketone/
    // 패키징: process.resourcesPath 기준
    if (app.isPackaged) return process.resourcesPath;
    return path.resolve(__dirname, "../..");
  }

  private _resolveScriptPath(engineType: EngineType): string {
    const rel = ENGINE_SCRIPT[engineType];
    return path.resolve(this._appRoot(), rel);
  }
}
