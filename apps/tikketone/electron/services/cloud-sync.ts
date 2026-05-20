// 클라우드 보이스 동기화 — tikke.kr에서 pending 작업 폴링 + 임베딩 추출 + 업로드
import { net, app } from "electron";
import { join } from "path";
import { existsSync, mkdirSync, createWriteStream, writeFileSync } from "fs";
import { pipeline } from "stream/promises";
import { spawn } from "child_process";

const WORKER = "https://api.tikke.kr";
const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

let _userId: string | null = null;
let _syncInterval: ReturnType<typeof setInterval> | null = null;
let _processing = false;

export function setCloudUser(userId: string): void {
  _userId = userId;
}

export function startCloudSync(): void {
  if (_syncInterval) return;
  _syncInterval = setInterval(syncPendingVoices, 10000);
  void syncPendingVoices();
}

export function stopCloudSync(): void {
  if (_syncInterval) { clearInterval(_syncInterval); _syncInterval = null; }
}

async function syncPendingVoices(): Promise<void> {
  if (!_userId || _processing) return;
  _processing = true;
  try {
    const res = await net.fetch(`${WORKER}/voices/list?user_id=${encodeURIComponent(_userId)}`);
    if (!res.ok) return;
    const voices = await res.json() as Array<{ id: string; name: string; engine: string; status: string; audio_r2_key?: string }>;

    const pending = voices.filter((v) => v.status === "pending" && v.audio_r2_key);
    for (const voice of pending) {
      await processVoice(voice);
    }
  } catch (err) {
    console.error("[cloud-sync] error:", err);
  } finally {
    _processing = false;
  }
}

async function processVoice(voice: { id: string; name: string; engine: string; audio_r2_key?: string }): Promise<void> {
  console.log(`[cloud-sync] processing voice: ${voice.name}`);

  // 상태 → processing
  await updateStatus(voice.id, "processing");

  try {
    // 1. 오디오 다운로드
    const audioPath = await downloadAudio(voice.id, voice.audio_r2_key!);
    if (!audioPath) throw new Error("오디오 다운로드 실패");

    // 2. 임베딩 추출 (Python)
    const embedding = await extractEmbedding(audioPath, voice.engine, voice.name);
    if (!embedding) throw new Error("임베딩 추출 실패");

    // 3. 임베딩 업로드
    const embeddingB64 = Buffer.from(embedding).toString("base64");
    const uploadRes = await net.fetch(`${WORKER}/voices/embedding-upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        voice_id: voice.id,
        user_id: _userId,
        embedding_b64: embeddingB64,
        name: voice.name,
      }),
    });

    if (!uploadRes.ok) throw new Error(`임베딩 업로드 실패 (${uploadRes.status})`);
    console.log(`[cloud-sync] voice ready: ${voice.name}`);

  } catch (err) {
    console.error(`[cloud-sync] voice processing failed: ${err}`);
    await updateStatus(voice.id, "error", String(err));
  }
}

async function downloadAudio(voiceId: string, audioKey: string): Promise<string | null> {
  try {
    // Supabase Storage signed URL
    const signRes = await net.fetch(`${SB_URL}/storage/v1/object/sign/tikketone-voices/${audioKey}`, {
      method: "POST",
      headers: { "apikey": SB_KEY, "Authorization": `Bearer ${SB_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: 600 }),
    });
    if (!signRes.ok) return null;
    const { signedURL } = await signRes.json() as { signedURL?: string };
    if (!signedURL) return null;

    const downloadUrl = `${SB_URL}/storage/v1${signedURL}`;
    const audioRes = await net.fetch(downloadUrl);
    if (!audioRes.ok) return null;

    const tmpDir = join(app.getPath("temp"), "tikketone");
    if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });
    const audioPath = join(tmpDir, `${voiceId}.wav`);
    const writer = createWriteStream(audioPath);
    await pipeline(audioRes.body as unknown as NodeJS.ReadableStream, writer);
    return audioPath;
  } catch (err) {
    console.error("[cloud-sync] download error:", err);
    return null;
  }
}

async function extractEmbedding(audioPath: string, engine: string, voiceName: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const engineDir = app.isPackaged
      ? join(process.execPath, "../engine", engine)
      : join(__dirname, "../../engine", engine);

    const scriptPath = join(engineDir, "extract_embedding.py");
    if (!existsSync(scriptPath)) {
      console.error(`[cloud-sync] extract script not found: ${scriptPath}`);
      resolve(null);
      return;
    }

    const python = spawn("python", [scriptPath, "--audio", audioPath, "--name", voiceName], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    python.stdout?.on("data", (d: Buffer) => { stdout += d.toString(); });
    python.stderr?.on("data", (d: Buffer) => { stderr += d.toString(); });

    python.on("exit", (code) => {
      if (code !== 0) {
        console.error("[cloud-sync] extract failed:", stderr);
        resolve(null);
        return;
      }
      try {
        // stdout = base64 encoded embedding
        const embedding = Buffer.from(stdout.trim(), "base64");
        resolve(embedding);
      } catch {
        resolve(null);
      }
    });

    setTimeout(() => { python.kill(); resolve(null); }, 60000);
  });
}

async function updateStatus(id: string, status: string, errorMessage?: string): Promise<void> {
  try {
    await net.fetch(`${WORKER}/voices/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status, ...(errorMessage ? { error_message: errorMessage } : {}) }),
    });
  } catch {}
}
