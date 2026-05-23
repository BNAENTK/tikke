// Tikke ↔ Tikketone 연동 로컬 HTTP 서버 (port 18183)
import express from "express";
import type { Server } from "http";
import { EngineManager } from "./engine-manager";

export class TtsServer {
  private app = express();
  private server: Server | null = null;
  private engineManager: EngineManager | null = null;
  private lastTikkeCallAt: number | null = null;

  constructor(private readonly port: number) {
    this.app.use(express.json());
    this.setupRoutes();
  }

  getConnectionStatus(): { connected: boolean; lastCallAt: number | null } {
    const TIMEOUT_MS = 60_000;
    const connected = this.lastTikkeCallAt !== null && Date.now() - this.lastTikkeCallAt < TIMEOUT_MS;
    return { connected, lastCallAt: this.lastTikkeCallAt };
  }

  setEngineManager(em: EngineManager): void {
    this.engineManager = em;
  }

  private setupRoutes(): void {
    // Tikke가 Tikketone 감지용
    this.app.get("/health", (_req, res) => {
      res.json({ ok: true, app: "tikketone", version: "0.1.0" });
    });

    // Supabase OAuth 콜백 — access_token을 페이지에 그대로 노출
    this.app.get("/auth/callback", (req, res) => {
      res.send(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<script>
  // URL hash 또는 query에서 access_token 추출
  const hash = window.location.hash;
  const params = new URLSearchParams(hash.slice(1) || window.location.search.slice(1));
  const token = params.get('access_token');
  document.title = token ? '로그인 성공' : '처리 중...';
  if (token) {
    document.body.innerHTML = '<p style="font-family:sans-serif;color:#34d399;padding:24px">✓ 로그인 성공. 창이 자동으로 닫힙니다.</p>';
  }
</script>
</head><body style="background:#0a0a14;margin:0">
<p style="font-family:sans-serif;color:rgba(255,255,255,0.5);padding:24px">로그인 처리 중...</p>
</body></html>`);
    });

    // 현재 선택된 목소리 정보
    this.app.get("/voice", (_req, res) => {
      const info = this.engineManager?.getCurrentVoiceInfo() ?? null;
      res.json({ voice: info });
    });

    // TTS 합성 — Tikke가 호출
    this.app.post("/synthesize", async (req, res) => {
      this.lastTikkeCallAt = Date.now();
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
        res.json({ audioBase64: result.audioBase64, sampleRate: 24000, rateApplied: true });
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
      this.server.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE") {
          console.warn(`[tikketone-server] port ${this.port} already in use, skipping`);
          resolve();
        } else {
          console.error("[tikketone-server] error:", err);
          resolve();
        }
      });
    });
  }

  stop(): void {
    this.server?.close();
  }
}
