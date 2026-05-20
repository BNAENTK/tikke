// Tikke ↔ Tikketone 연동 로컬 HTTP 서버 (port 18183)
import express from "express";
import type { Server } from "http";
import { EngineManager } from "./engine-manager";

export class TtsServer {
  private app = express();
  private server: Server | null = null;
  private engineManager: EngineManager | null = null;

  constructor(private readonly port: number) {
    this.app.use(express.json());
    this.setupRoutes();
  }

  setEngineManager(em: EngineManager): void {
    this.engineManager = em;
  }

  private setupRoutes(): void {
    // Tikke가 Tikketone 감지용
    this.app.get("/health", (_req, res) => {
      res.json({ ok: true, app: "tikketone", version: "0.1.0" });
    });

    // 현재 선택된 목소리 정보
    this.app.get("/voice", (_req, res) => {
      const info = this.engineManager?.getCurrentVoiceInfo() ?? null;
      res.json({ voice: info });
    });

    // TTS 합성 — Tikke가 호출
    this.app.post("/synthesize", async (req, res) => {
      const { text, voiceId } = req.body as { text?: string; voiceId?: string };
      if (!text?.trim()) {
        res.status(400).json({ error: "text required" });
        return;
      }
      try {
        const result = await this.engineManager?.synthesize(text, voiceId);
        if (!result?.audioBase64) {
          res.status(500).json({ error: result?.error ?? "synthesis failed" });
          return;
        }
        res.json({ audioBase64: result.audioBase64, sampleRate: 24000 });
      } catch (err) {
        res.status(500).json({ error: String(err) });
      }
    });
  }

  async start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = this.app.listen(this.port, "127.0.0.1", () => {
        console.log(`[tikketone-server] listening on port ${this.port}`);
        resolve();
      });
    });
  }

  stop(): void {
    this.server?.close();
  }
}
