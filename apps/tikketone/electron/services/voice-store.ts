// 보이스 모델 로컬 저장/관리
import { app } from "electron";
import { join, dirname } from "path";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync, statSync } from "fs";
import { createWriteStream } from "fs";
import { pipeline } from "stream/promises";
import { spawn } from "child_process";
import { randomBytes } from "crypto";

export interface VoiceEntry {
  id: string;
  name: string;
  engine: "qwen3" | "fish";
  embeddingPath: string;
  createdAt: number;
  size: number;
}

export class VoiceStore {
  private readonly dir: string;
  private readonly metaPath: string;

  constructor() {
    this.dir = join(app.getPath("userData"), "voices");
    this.metaPath = join(this.dir, "meta.json");
    if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
  }

  list(): VoiceEntry[] {
    try {
      if (!existsSync(this.metaPath)) return [];
      return JSON.parse(readFileSync(this.metaPath, "utf8")) as VoiceEntry[];
    } catch { return []; }
  }

  private save(entries: VoiceEntry[]): void {
    writeFileSync(this.metaPath, JSON.stringify(entries, null, 2));
  }

  delete(voiceId: string): { ok: boolean } {
    const entries = this.list();
    const entry = entries.find((e) => e.id === voiceId);
    if (entry?.embeddingPath && existsSync(entry.embeddingPath)) {
      rmSync(entry.embeddingPath, { force: true });
    }
    this.save(entries.filter((e) => e.id !== voiceId));
    return { ok: true };
  }

  saveFromBuffer(voiceId: string, userId: string, data: Buffer): { ok: boolean; error?: string } {
    try {
      const destPath = join(this.dir, `${voiceId}.bin`);
      require("fs").writeFileSync(destPath, data);
      const entries = this.list().filter((e) => e.id !== voiceId);

      // numpy 파일에서 이름 추출 시도
      let name = voiceId;
      try {
        const decoded = JSON.parse(data.toString("utf8").replace(/[\x00-\x1F]/g, ""));
        if (decoded.name) name = decoded.name;
      } catch {}

      entries.push({
        id: voiceId,
        name,
        engine: "qwen3",
        embeddingPath: destPath,
        createdAt: Date.now(),
        size: data.length,
      });
      this.save(entries);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }

  /**
   * 로컬 오디오 파일에서 보이스 추가 — extract_embedding.py 호출
   * audioPath: 음성 파일 절대 경로 (wav/mp3/flac)
   * name: 표시 이름
   * transcript: 녹음 내용 (빈 값이면 Whisper 자동 전사)
   */
  async addFromAudio(audioPath: string, name: string, transcript: string): Promise<{ ok: boolean; error?: string; voiceId?: string }> {
    if (!existsSync(audioPath)) return { ok: false, error: "음성 파일을 찾을 수 없음" };

    const enginePath = app.isPackaged
      ? join(dirname(app.getPath("exe")), "engine", "qwen3", "extract_embedding.py")
      : join(__dirname, "../../engine/qwen3/extract_embedding.py");
    if (!existsSync(enginePath)) return { ok: false, error: `스크립트 없음: ${enginePath}` };

    const voiceId = `voice_${randomBytes(4).toString("hex")}`;
    const args = [enginePath, "--audio", audioPath, "--name", name];
    if (transcript.trim()) { args.push("--transcript", transcript.trim()); }

    return new Promise((resolve) => {
      const proc = spawn("py", args, { stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      proc.stdout?.on("data", (d: Buffer) => { stdout += d.toString(); });
      proc.stderr?.on("data", (d: Buffer) => { stderr += d.toString(); });
      proc.on("exit", (code) => {
        if (code !== 0) {
          resolve({ ok: false, error: stderr || `Python 종료 코드 ${code}` });
          return;
        }
        try {
          const binData = Buffer.from(stdout.trim(), "base64");
          const destPath = join(this.dir, `${voiceId}.bin`);
          writeFileSync(destPath, binData);
          const entries = this.list();
          entries.push({
            id: voiceId,
            name,
            engine: "qwen3",
            embeddingPath: destPath,
            createdAt: Date.now(),
            size: statSync(destPath).size,
          });
          this.save(entries);
          resolve({ ok: true, voiceId });
        } catch (err) {
          resolve({ ok: false, error: String(err) });
        }
      });
      setTimeout(() => { proc.kill(); resolve({ ok: false, error: "타임아웃 (3분)" }); }, 3 * 60 * 1000);
    });
  }

  /**
   * 녹음된 WAV 버퍼를 받아 보이스 추가
   * wavBytes: PCM WAV ArrayBuffer
   * saveFormat: 'wav' | 'mp3' (mp3 선택 시 pydub로 변환해 audio/ 폴더에도 저장)
   */
  async addFromBuffer(
    wavBytes: Uint8Array,
    name: string,
    transcript: string,
    saveFormat: "wav" | "mp3",
  ): Promise<{ ok: boolean; error?: string; voiceId?: string; audioPath?: string }> {
    const voiceId = `voice_${randomBytes(4).toString("hex")}`;
    const audioDir = join(this.dir, "audio");
    if (!existsSync(audioDir)) mkdirSync(audioDir, { recursive: true });

    const wavPath = join(audioDir, `${voiceId}.wav`);
    writeFileSync(wavPath, Buffer.from(wavBytes));

    // MP3 선택 시 변환
    let savedAudioPath = wavPath;
    if (saveFormat === "mp3") {
      const mp3Path = join(audioDir, `${voiceId}.mp3`);
      const convResult = await this.convertWavToMp3(wavPath, mp3Path);
      if (convResult.ok) {
        savedAudioPath = mp3Path;
        rmSync(wavPath, { force: true });
      }
    }

    // extract_embedding.py 호출 (저장된 파일 사용)
    const addResult = await this.addFromAudio(savedAudioPath, name, transcript);
    if (!addResult.ok) {
      return { ok: false, error: addResult.error };
    }
    return { ok: true, voiceId: addResult.voiceId, audioPath: savedAudioPath };
  }

  private async convertWavToMp3(wavPath: string, mp3Path: string): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      const script = `
import sys
try:
    from pydub import AudioSegment
    seg = AudioSegment.from_wav(r"${wavPath.replace(/\\/g, "\\\\")}")
    seg.export(r"${mp3Path.replace(/\\/g, "\\\\")}", format="mp3", bitrate="192k")
    print("OK")
except Exception as e:
    print(f"ERR: {e}", file=sys.stderr)
    sys.exit(1)
`;
      const proc = spawn("py", ["-c", script], { stdio: ["pipe", "pipe", "pipe"] });
      let stderr = "";
      proc.stderr?.on("data", (d: Buffer) => { stderr += d.toString(); });
      proc.on("exit", (code) => {
        resolve(code === 0 ? { ok: true } : { ok: false, error: stderr });
      });
      setTimeout(() => { proc.kill(); resolve({ ok: false, error: "변환 타임아웃" }); }, 60000);
    });
  }

  async download(voiceId: string, url: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(url);
      if (!res.ok) return { ok: false, error: `다운로드 실패 (${res.status})` };

      const destPath = join(this.dir, `${voiceId}.bin`);
      const writer = createWriteStream(destPath);
      await pipeline(res.body as unknown as NodeJS.ReadableStream, writer);

      const size = (await import("fs")).statSync(destPath).size;
      const entries = this.list().filter((e) => e.id !== voiceId);

      const meta = res.headers.get("x-tikketone-meta");
      const parsed = meta ? JSON.parse(meta) as { name?: string; engine?: string } : {};

      entries.push({
        id: voiceId,
        name: parsed.name ?? voiceId,
        engine: (parsed.engine as "qwen3" | "fish") ?? "qwen3",
        embeddingPath: destPath,
        createdAt: Date.now(),
        size,
      });
      this.save(entries);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }
}
