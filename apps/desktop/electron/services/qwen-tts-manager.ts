// Qwen3-TTS Python 서버 프로세스 관리 서비스
/**
 * apps/desktop/engine/qwen-tts/run_tts_server.py 를 자식 프로세스로 실행.
 * 앱 시작 시 자동 시작, 앱 종료 시 자동 종료.
 * Port: 18186
 */
import { ChildProcess, spawn, execSync } from "child_process";
import { app } from "electron";
import * as fs from "fs";
import * as path from "path";

const PORT = 18186;
const SERVER_URL = `http://127.0.0.1:${PORT}`;
const HEALTH_URL = `${SERVER_URL}/health`;
const VOICES_URL = `${SERVER_URL}/voices`;
const TTS_URL = `${SERVER_URL}/tts`;

let _proc: ChildProcess | null = null;
let _ready = false;
let _starting = false;

// ── 경로 해석 ──────────────────────────────────────────────────────────────────

function getEngineDir(): string {
  // 후보 순서대로 존재하는 첫 번째 경로 반환
  const candidates = [
    // 개발: app.getAppPath() = apps/desktop
    path.join(app.getAppPath(), "engine/qwen-tts"),
    // 개발: app.getAppPath() = apps/desktop/dist 등 한 단계 더 깊은 경우
    path.join(app.getAppPath(), "../engine/qwen-tts"),
    // 개발: __dirname = apps/desktop/out/main
    path.join(__dirname, "../../engine/qwen-tts"),
    path.join(__dirname, "../../../engine/qwen-tts"),
    // 패키징: extraResources
    path.join(process.resourcesPath ?? "", "engine/qwen-tts"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      console.log(`[qwen-tts] engineDir: ${c}`);
      return c;
    }
  }
  // 폴백: 마지막 후보 (존재 안 해도 에러 메시지에 경로 표시)
  console.warn("[qwen-tts] engineDir 후보 모두 없음:", candidates);
  return candidates[0];
}

function getPythonExecutable(): string {
  const engineDir = getEngineDir();
  // 로컬 .venv 우선 (services/qwen-tts/.venv 공유 가능)
  const candidates = [
    path.join(engineDir, ".venv", "Scripts", "python.exe"),
    path.join(
      __dirname,
      "../../../../services/qwen-tts/.venv/Scripts/python.exe"
    ),
    "py",
    "python3",
    "python",
  ];
  for (const c of candidates) {
    if (c.endsWith(".exe") && fs.existsSync(c)) return c;
    if (!c.endsWith(".exe")) return c;
  }
  return "python";
}

// ── 프로세스 관리 ──────────────────────────────────────────────────────────────

/**
 * Windows: netstat으로 PORT 점유 PID 찾아 taskkill /F.
 * 좀비 Python 프로세스 (이전 앱 종료 시 살아남은) 강제 정리.
 */
function killPortHolders(port: number): void {
  if (process.platform !== "win32") return;
  try {
    const out = execSync(`netstat -ano -p TCP | findstr ":${port}"`, {
      encoding: "utf-8",
      windowsHide: true,
    });
    const pids = new Set<string>();
    for (const line of out.split(/\r?\n/)) {
      // LISTENING 라인만 — ESTABLISHED PID는 클라이언트
      if (!line.includes("LISTENING")) continue;
      const m = line.match(/\s+(\d+)\s*$/);
      if (m && m[1] !== "0" && m[1] !== String(process.pid)) {
        pids.add(m[1]);
      }
    }
    for (const pid of pids) {
      try {
        execSync(`taskkill /F /PID ${pid}`, { windowsHide: true, stdio: "ignore" });
        console.log(`[qwen-tts] 포트 ${port} 점유 PID ${pid} 강제 종료`);
      } catch {
        // 권한 없음 / 이미 죽음 — 무시
      }
    }
  } catch {
    // netstat 출력 없음 = 점유자 없음
  }
}

export function startQwenTTSServer(): void {
  if (_proc || _starting) return;
  _starting = true;

  // 좀비 프로세스 정리
  killPortHolders(PORT);

  const engineDir = getEngineDir();
  const serverScript = path.join(engineDir, "run_tts_server.py");

  if (!fs.existsSync(serverScript)) {
    console.error(`[qwen-tts] run_tts_server.py 없음: ${serverScript}`);
    _starting = false;
    return;
  }

  const python = getPythonExecutable();
  console.log(`[qwen-tts] 서버 시작: ${python} ${serverScript}`);

  // 부모 PID 환경변수로 전달 → child Python watchdog가 부모 죽으면 자살
  _proc = spawn(python, [serverScript], {
    cwd: engineDir,
    env: { ...process.env, TIKKE_PARENT_PID: String(process.pid) },
    stdio: ["ignore", "pipe", "pipe"],
  });

  _proc.stdout?.on("data", (d: Buffer) => {
    const line = d.toString().trim();
    if (line) console.log(`[qwen-tts] ${line}`);
    if (line.includes("Application startup complete")) {
      _ready = true;
      _starting = false;
      console.log("[qwen-tts] 서버 준비 완료");
    }
  });

  _proc.stderr?.on("data", (d: Buffer) => {
    const line = d.toString().trim();
    if (line && !line.includes("sox") && !line.includes("flash-attn") && !line.includes("Warning")) {
      console.error(`[qwen-tts-err] ${line}`);
    }
  });

  // 핸들러가 모듈 전역 _proc를 무조건 지우면, 정지→재시작 후 옛 프로세스의 exit가
  // 새 프로세스의 핸들을 지운다. 그러면 종료 시 kill을 건너뛰어 파이썬이 포트를
  // 잡은 채 좀비로 남는다. 등록 시점의 프로세스를 잡아 동일할 때만 상태를 정리한다.
  const proc = _proc;
  const clearIfCurrent = (): void => {
    if (_proc !== proc) return;
    _proc = null;
    _ready = false;
    _starting = false;
  };

  proc.on("exit", (code) => {
    console.log(`[qwen-tts] 프로세스 종료: code=${code}`);
    clearIfCurrent();
  });

  proc.on("error", (err) => {
    console.error(`[qwen-tts] 프로세스 에러: ${err.message}`);
    clearIfCurrent();
  });
}

export function stopQwenTTSServer(): void {
  if (_proc) {
    // Windows: kill('SIGTERM')은 TerminateProcess 호출 → 강제 종료
    _proc.kill("SIGTERM");
    _proc = null;
    _ready = false;
    // 워밍업 중(_starting=true) 정지하면 이 플래그가 남아 다음 start가 가드에서
    // 조용히 반환하고 서버가 내려간 채 방치된다.
    _starting = false;
  }
}

/**
 * 프로세스 완전 종료 대기 (포트 해제 보장).
 * exit 이벤트 받거나 timeout(8초) 후 resolve.
 */
async function stopAndWait(): Promise<void> {
  if (!_proc) return;
  const proc = _proc;
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      console.warn("[qwen-tts] 종료 타임아웃 — 강제 진행");
      resolve();
    }, 8000);
    proc.once("exit", () => {
      clearTimeout(timer);
      console.log("[qwen-tts] 프로세스 완전 종료 확인");
      // 포트 해제 여유시간
      setTimeout(() => resolve(), 500);
    });
    try {
      proc.kill("SIGTERM");
    } catch {
      clearTimeout(timer);
      resolve();
    }
    _proc = null;
    _ready = false;
    _starting = false;
  });
}

export function isQwenTTSReady(): boolean {
  return _ready;
}

// ── API 호출 ───────────────────────────────────────────────────────────────────

export async function qwenTTSHealth(): Promise<{
  ok: boolean;
  model_loaded: boolean;
  model_type: string;
  device: string;
  error?: string;
}> {
  try {
    const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(3000) });
    return (await res.json()) as Awaited<ReturnType<typeof qwenTTSHealth>>;
  } catch (e) {
    return { ok: false, model_loaded: false, model_type: "", device: "", error: String(e) };
  }
}

export async function qwenTTSVoices(): Promise<{
  voices?: { voice_id: string; display_name: string; type: string }[];
  supported_speakers?: string[];
  error?: string;
}> {
  try {
    const res = await fetch(VOICES_URL, { signal: AbortSignal.timeout(5000) });
    return (await res.json()) as Awaited<ReturnType<typeof qwenTTSVoices>>;
  } catch (e) {
    return { error: String(e) };
  }
}

export async function qwenTTSSynthesize(
  text: string,
  voiceId: string = "default",
  speed: number = 1.0,
  outputFormat: "wav" | "mp3" = "wav"
): Promise<{ audioBase64?: string; error?: string }> {
  try {
    // POST /tts → 파일 경로 반환 → 파일 읽어서 base64 변환
    const res = await fetch(TTS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        voice_id: voiceId,
        speed,
        output_format: outputFormat,
      }),
      signal: AbortSignal.timeout(60000),
    });

    if (!res.ok) {
      const err = (await res.json().catch(() => ({ detail: "unknown" }))) as { detail?: string };
      return { error: err.detail ?? `HTTP ${res.status}` };
    }

    const data = (await res.json()) as { success: boolean; audio_path?: string; error?: string };
    if (!data.success) return { error: data.error ?? "합성 실패" };
    if (!data.audio_path) return { error: "audio_path 없음" };

    // 파일을 읽어서 base64 반환 (렌더러에서 재생 가능)
    const buf = fs.readFileSync(data.audio_path);
    // playBase64Audio expects raw base64 without data: prefix
    const b64 = buf.toString("base64");
    return { audioBase64: b64 };
  } catch (e) {
    return { error: String(e) };
  }
}

// ── 모델 전환 ──────────────────────────────────────────────────────────────────

/** config/tts_config.json 읽기 */
export function getQwenConfig(): { model: string; device: string; [key: string]: unknown } | null {
  try {
    const cfgPath = path.join(getEngineDir(), "config", "tts_config.json");
    if (!fs.existsSync(cfgPath)) return null;
    let raw = fs.readFileSync(cfgPath, "utf-8");
    // BOM 제거
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    return JSON.parse(raw) as { model: string; device: string; [key: string]: unknown };
  } catch (e) {
    console.error("[qwen-tts] getQwenConfig 실패:", e);
    return null;
  }
}

/**
 * config/tts_config.json의 model 경로를 변경하고 서버를 재시작.
 * type: "custom_voice" | "base"
 */
export async function switchQwenModel(modelPath: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const cfgPath = path.join(getEngineDir(), "config", "tts_config.json");
    if (!fs.existsSync(cfgPath)) return { ok: false, error: "tts_config.json 없음" };

    let raw = fs.readFileSync(cfgPath, "utf-8");
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    const cfg = JSON.parse(raw) as Record<string, unknown>;
    cfg.model = modelPath;
    // BOM 없이 저장 (Python utf-8 안전)
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), { encoding: "utf-8" });
    console.log(`[qwen-tts] 모델 전환: ${modelPath}`);

    // 서버 재시작 — 이전 프로세스 완전 종료 대기 후 새 프로세스 spawn
    await stopAndWait();
    startQwenTTSServer();

    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// ── 보이스 클로닝 관리 ─────────────────────────────────────────────────────────

/**
 * 녹음된 WAV ArrayBuffer를 voices/prompts/에 저장하고
 * voices/custom/ 에 voice JSON 생성.
 */
export async function saveVoicePrompt(opts: {
  voiceId: string;        // 영문/숫자/언더스코어, 중복 시 덮어씀
  displayName: string;
  refText: string;
  wavBuffer: ArrayBuffer; // renderer에서 WAV 인코딩된 버퍼
}): Promise<{ ok: boolean; voiceId: string; error?: string }> {
  try {
    const engineDir = getEngineDir();
    const promptsDir = path.join(engineDir, "voices", "prompts");
    const customDir = path.join(engineDir, "voices", "custom");
    fs.mkdirSync(promptsDir, { recursive: true });
    fs.mkdirSync(customDir, { recursive: true });

    // voice_id sanitize
    const safeId = opts.voiceId.replace(/[^a-zA-Z0-9_가-힣]/g, "_").slice(0, 40) || "my_voice";
    const wavPath = path.join(promptsDir, `${safeId}_ref.wav`);
    const jsonPath = path.join(customDir, `${safeId}.json`);

    // WAV 파일 저장
    fs.writeFileSync(wavPath, Buffer.from(opts.wavBuffer));

    // voice JSON 생성 (relative path from engineDir)
    const voiceConfig = {
      voice_id: safeId,
      display_name: opts.displayName || safeId,
      type: "clone",
      speaker_name: null,
      ref_audio_path: `voices/prompts/${safeId}_ref.wav`,
      ref_text: opts.refText,
      language: "Auto",
    };
    fs.writeFileSync(jsonPath, JSON.stringify(voiceConfig, null, 2), "utf-8");

    // 서버에 voices reload + 옛 wav 캐시 무효화 (같은 voice_id 덮어쓰기 케이스)
    await reloadServerVoices().catch(() => null);
    await invalidateVoiceCache(safeId);

    return { ok: true, voiceId: safeId };
  } catch (e) {
    return { ok: false, voiceId: opts.voiceId, error: String(e) };
  }
}

/**
 * 클론 보이스 삭제. JSON 파일명이 아닌 내부 voice_id 필드로 매칭.
 * (파일명 ≠ voice_id 케이스 지원: 예: example_clone.json 안에 voice_id=my_voice)
 */
export async function deleteCloneVoice(voiceId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const engineDir = getEngineDir();
    const customDir = path.join(engineDir, "voices", "custom");
    const rootVoicesDir = path.join(engineDir, "voices");

    if (!fs.existsSync(customDir) && !fs.existsSync(rootVoicesDir)) {
      return { ok: false, error: "voices 폴더 없음" };
    }

    // custom/ 우선 검색 → 없으면 루트 voices/도 검색 (둘 다 클론 가능)
    const dirs = [customDir, rootVoicesDir].filter((d) => fs.existsSync(d));
    let targetJson: string | null = null;
    let targetCfg: { voice_id: string; type?: string; ref_audio_path?: string } | null = null;

    for (const dir of dirs) {
      for (const fname of fs.readdirSync(dir)) {
        if (!fname.endsWith(".json")) continue;
        const fpath = path.join(dir, fname);
        try {
          let raw = fs.readFileSync(fpath, "utf-8");
          if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
          const cfg = JSON.parse(raw) as { voice_id: string; type?: string; ref_audio_path?: string };
          if (cfg.voice_id === voiceId) {
            targetJson = fpath;
            targetCfg = cfg;
            break;
          }
        } catch {
          // 파싱 실패 무시
        }
      }
      if (targetJson) break;
    }

    if (!targetJson || !targetCfg) {
      return { ok: false, error: `voice_id "${voiceId}" 매칭되는 JSON 없음` };
    }

    // 안전장치: preset 타입은 삭제 거부 (모델 내장 스피커 — 사용자가 만든 게 아님)
    if (targetCfg.type === "preset") {
      return { ok: false, error: `프리셋 보이스는 삭제할 수 없음: ${voiceId}` };
    }

    // ref_audio WAV 삭제
    if (targetCfg.ref_audio_path) {
      const wavAbsPath = path.isAbsolute(targetCfg.ref_audio_path)
        ? targetCfg.ref_audio_path
        : path.join(engineDir, targetCfg.ref_audio_path);
      if (fs.existsSync(wavAbsPath)) {
        try { fs.unlinkSync(wavAbsPath); } catch { /* 파일 잠금 무시 */ }
      }
    }

    // JSON 삭제
    fs.unlinkSync(targetJson);
    console.log(`[qwen-tts] 클론 보이스 삭제: ${voiceId} (${targetJson})`);

    // 서버 메모리 재로드 + 해당 voice 캐시 무효화 (재등록 시 옛 캐시 hit 방지)
    await reloadServerVoices().catch((e) => console.warn("[qwen-tts] reload 실패:", e));
    await invalidateVoiceCache(voiceId);

    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

/** Python 서버에 voices reload 요청 (서버 재시작 없이 목록 갱신) */
export async function reloadServerVoices(): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${SERVER_URL}/voices/reload`, {
      method: "POST",
      signal: AbortSignal.timeout(3000),
    });
    return { ok: res.ok };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

/** voice_id 캐시 무효화 — ref_audio 변경 후 호출 (옛 wav 캐시 hit 방지) */
export async function invalidateVoiceCache(voiceId: string): Promise<void> {
  try {
    await fetch(`${SERVER_URL}/cache/voice/${encodeURIComponent(voiceId)}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // 서버 미실행이면 무시
  }
}
