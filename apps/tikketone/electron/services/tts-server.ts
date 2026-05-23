// Tikke ↔ Tikketone 연동 로컬 HTTP 서버 (port 18183)
import express from "express";
import type { Server } from "http";
import { EngineManager } from "./engine-manager";
import { VoiceStore } from "./voice-store";

export class TtsServer {
  private app = express();
  private server: Server | null = null;
  private engineManager: EngineManager | null = null;
  private voiceStore = new VoiceStore();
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

    // 클로닝된 보이스 목록 — Tikke TTSSettings에서 호출
    this.app.get("/voices", (_req, res) => {
      res.json({ voices: this.voiceStore.list() });
    });

    // TTS 합성 — Tikke가 호출
    this.app.post("/synthesize", async (req, res) => {
      this.lastTikkeCallAt = Date.now();
      const { text, voiceId, speed } = req.body as { text?: string; voiceId?: string; speed?: number };
      if (!text?.trim()) {
        res.status(400).json({ error: "text required" });
        return;
      }
      // 엔진 미준비 → 즉시 503 반환 (블로킹 방지)
      if (!this.engineManager || this.engineManager.getStatus().status !== "ready") {
        res.status(503).json({ error: "엔진이 준비되지 않았습니다. Tikketone에서 엔진을 시작하세요." });
        return;
      }
      try {
        await this._ensureVoiceLoaded(voiceId);
        const result = await this.engineManager?.synthesize(text, voiceId, speed);
        if (!result?.audioBase64) {
          res.status(500).json({ error: result?.error ?? "synthesis failed" });
          return;
        }
        res.json({
          audioBase64: result.audioBase64,
          sampleRate: result.sampleRate ?? 24000,
          duration: result.duration,
          rtf: result.rtf,
          rateApplied: true,
        });
      } catch (err) {
        res.status(500).json({ error: String(err) });
      }
    });

    // TTS 스트리밍 합성 (SSE) — 문장 단위로 청크 전송
    this.app.post("/synthesize_stream", async (req, res) => {
      this.lastTikkeCallAt = Date.now();
      const { text, voiceId, speed } = req.body as { text?: string; voiceId?: string; speed?: number };
      if (!text?.trim()) {
        res.status(400).json({ error: "text required" });
        return;
      }

      // 엔진 미준비 → SSE 헤더 전에 즉시 JSON 오류 반환
      if (!this.engineManager || this.engineManager.getStatus().status !== "ready") {
        res.status(503).json({ error: "엔진이 준비되지 않았습니다. Tikketone에서 엔진을 시작하세요." });
        return;
      }

      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders();

      try {
        await this._ensureVoiceLoaded(voiceId);

        if (!this.engineManager) {
          res.write(`data: ${JSON.stringify({ error: "엔진 미연결", done: true })}\n\n`);
          res.end();
          return;
        }

        // Python SSE → 클라이언트 SSE 파이프
        const upstream = await this.engineManager.synthesizeStream(text, speed);
        if (!upstream.body) {
          res.write(`data: ${JSON.stringify({ error: "스트림 없음" })}\n\n`);
          res.end();
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          // SSE 줄 단위로 그대로 포워딩
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            res.write(line + "\n");
          }
        }
        if (buf) res.write(buf);
        res.end();
      } catch (err) {
        res.write(`data: ${JSON.stringify({ error: String(err), done: true })}\n\n`);
        res.end();
      }
    });
  }

  private async _ensureVoiceLoaded(voiceId?: string): Promise<void> {
    if (!voiceId || !this.engineManager) return;
    const entry = this.voiceStore.list().find((v) => v.id === voiceId);
    if (entry?.embeddingPath) {
      await this.engineManager.loadVoice(voiceId, entry.embeddingPath);
    }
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
