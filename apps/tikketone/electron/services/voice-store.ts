// 보이스 모델 로컬 저장/관리
import { app } from "electron";
import { join } from "path";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync } from "fs";
import { createWriteStream } from "fs";
import { pipeline } from "stream/promises";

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
