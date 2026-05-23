// 보이스 모델 로컬 저장/관리 — supertonic-3 기반 (참조 음성 .wav 저장)
import { app } from "electron";
import { join } from "path";
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync, statSync, copyFileSync } from "fs";
import { createWriteStream } from "fs";
import { pipeline } from "stream/promises";
import { spawn } from "child_process";
import { randomBytes } from "crypto";

export interface VoiceEntry {
  id: string;
  name: string;
  engine: "tikketone";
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
        engine: "tikketone",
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
   * 로컬 오디오 파일에서 보이스 추가 — 파일 복사 후 메타 등록 (supertonic은 합성 시 직접 .wav 경로 사용)
   */
  async addFromAudio(audioPath: string, name: string, _transcript: string): Promise<{ ok: boolean; error?: string; voiceId?: string }> {
    if (!existsSync(audioPath)) return { ok: false, error: "음성 파일을 찾을 수 없음" };

    const voiceId = `voice_${randomBytes(4).toString("hex")}`;
    const audioDir = join(this.dir, "audio");
    if (!existsSync(audioDir)) mkdirSync(audioDir, { recursive: true });

    // 확장자 유지하며 voices/audio 디렉터리로 복사
    const ext = audioPath.split(".").pop() ?? "wav";
    const destPath = join(audioDir, `${voiceId}.${ext}`);
    try {
      copyFileSync(audioPath, destPath);
      const entries = this.list();
      entries.push({
        id: voiceId,
        name,
        engine: "tikketone",
        embeddingPath: destPath, // 참조 음성 .wav 경로
        createdAt: Date.now(),
        size: statSync(destPath).size,
      });
      this.save(entries);
      return { ok: true, voiceId };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }

  /**
   * 녹음된 WAV 버퍼를 받아 보이스 추가 — .wav 저장 후 메타 등록
   */
  async addFromBuffer(
    wavBytes: Uint8Array,
    name: string,
    _transcript: string,
    _saveFormat: "wav" | "mp3",
  ): Promise<{ ok: boolean; error?: string; voiceId?: string; audioPath?: string }> {
    const voiceId = `voice_${randomBytes(4).toString("hex")}`;
    const audioDir = join(this.dir, "audio");
    if (!existsSync(audioDir)) mkdirSync(audioDir, { recursive: true });

    const wavPath = join(audioDir, `${voiceId}.wav`);
    try {
      writeFileSync(wavPath, Buffer.from(wavBytes));
      const entries = this.list();
      entries.push({
        id: voiceId,
        name,
        engine: "tikketone",
        embeddingPath: wavPath, // 참조 음성 경로
        createdAt: Date.now(),
        size: statSync(wavPath).size,
      });
      this.save(entries);
      return { ok: true, voiceId, audioPath: wavPath };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }

  /**
   * 오디오 버퍼 → Whisper 전사 (텍스트만 반환)
   */
  async transcribe(audioBytes: Uint8Array, format: "wav" | "webm" = "wav"): Promise<{ ok: boolean; text?: string; error?: string }> {
    const tmpDir = join(this.dir, "tmp");
    if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });
    const tmpPath = join(tmpDir, `transcribe_${randomBytes(4).toString("hex")}.${format}`);
    writeFileSync(tmpPath, Buffer.from(audioBytes));

    const script = `
import sys, json
try:
    import whisper
    model = whisper.load_model("base")
    result = model.transcribe(r"${tmpPath.replace(/\\/g, "\\\\")}", language=None)
    print(json.dumps({"ok": True, "text": result["text"].strip()}, ensure_ascii=False), end="", flush=True)
except Exception as e:
    print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False), end="", flush=True)
`.trim();

    return new Promise((resolve) => {
      const proc = spawn("py", ["-c", script], { stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      proc.stdout?.on("data", (d: Buffer) => { stdout += d.toString(); });
      proc.on("exit", () => {
        rmSync(tmpPath, { force: true });
        try {
          resolve(JSON.parse(stdout.trim()) as { ok: boolean; text?: string; error?: string });
        } catch {
          resolve({ ok: false, error: "전사 결과 파싱 실패" });
        }
      });
      setTimeout(() => { proc.kill(); rmSync(tmpPath, { force: true }); resolve({ ok: false, error: "타임아웃 (2분)" }); }, 2 * 60 * 1000);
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
        engine: "tikketone",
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
