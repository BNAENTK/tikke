// Supertonic 3 로컬 TTS 서버 관리 — supertonic serve 프로세스 래핑
import { ChildProcess, spawn } from "child_process";

const PORT = 7788;
const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;

let serverProcess: ChildProcess | null = null;
let _status: "stopped" | "starting" | "running" | "error" = "stopped";

export function getStatus(): "stopped" | "starting" | "running" | "error" {
  return _status;
}

export async function checkInstalled(): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn("supertonic", ["--version"], { shell: true });
    p.on("error", () => resolve(false));
    p.on("close", (code) => resolve(code === 0));
  });
}

export async function installSupertonic(): Promise<{ ok: boolean; log: string }> {
  return new Promise((resolve) => {
    const p = spawn("pip", ["install", "supertonic[serve]"], { shell: true });
    let log = "";
    p.stdout?.on("data", (d: Buffer) => { log += d.toString(); });
    p.stderr?.on("data", (d: Buffer) => { log += d.toString(); });
    p.on("close", (code) => resolve({ ok: code === 0, log }));
    p.on("error", (e) => resolve({ ok: false, log: e.message }));
  });
}

export async function startServer(): Promise<{ ok: boolean; error?: string }> {
  if (_status === "running") return { ok: true };
  if (_status === "starting") return { ok: false, error: "이미 시작 중" };

  const installed = await checkInstalled();
  if (!installed) return { ok: false, error: "supertonic 미설치. pip install supertonic[serve] 필요" };

  _status = "starting";
  serverProcess = spawn("supertonic", ["serve", "--host", HOST, "--port", String(PORT)], {
    shell: true,
    detached: false,
  });

  return new Promise((resolve) => {
    let started = false;

    const checkReady = async () => {
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        try {
          const res = await fetch(`${BASE_URL}/v1/styles`);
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
        resolve({ ok: false, error: "서버 시작 타임아웃 (30초)" });
      }
    };

    serverProcess!.on("error", (e) => {
      _status = "error";
      if (!started) { started = true; resolve({ ok: false, error: e.message }); }
    });

    serverProcess!.on("close", (code) => {
      _status = "stopped";
      serverProcess = null;
      if (!started) { started = true; resolve({ ok: false, error: `프로세스 종료 (code ${code})` }); }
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

export interface Supertonic3Request {
  text: string;
  voice?: string;   // M1–M5, F1–F5 또는 커스텀 이름
  lang?: string;    // ISO 639-1 (ko, en, ja, ...)
  steps?: number;   // 5~12, 기본 8
  speed?: number;   // 0.7~2.0, 기본 1.0
}

export async function synthesize(req: Supertonic3Request): Promise<{ audioBase64?: string; error?: string }> {
  if (_status !== "running") return { error: "Supertonic 3 서버가 실행 중이 아닙니다" };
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
