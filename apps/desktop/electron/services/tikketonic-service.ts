// Tikketonic 로컬 TTS — onnxruntime-node 인-프로세스 합성 (supertonic-3 모델, Python serve 제거)
import { app, net } from "electron";
import { createWriteStream, existsSync, mkdirSync, readFileSync, appendFileSync, statSync } from "fs";
import { Readable } from "stream";
import { join } from "path";
import type { TikketonicEngine, VoiceStyleInput } from "./tikketonic-engine";

const HF_BASE = "https://huggingface.co/Supertone/supertonic-3/resolve/main";
const ONNX_FILES = [
  "duration_predictor.onnx",
  "text_encoder.onnx",
  "vector_estimator.onnx",
  "vocoder.onnx",
  "tts.json",
  "unicode_indexer.json",
];
const PRESET_VOICES = ["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"];

function modelRoot(): string { return join(app.getPath("userData"), "tikketonic"); }
function onnxDir(): string { return join(modelRoot(), "onnx"); }
function voiceDir(): string { return join(modelRoot(), "voice_styles"); }

let engine: TikketonicEngine | null = null;
let _engineEP = "unknown"; // 로드된 ONNX 실행 프로바이더(GPU/CPU) — 지연 진단용
let _status: "stopped" | "starting" | "running" | "error" = "stopped";
let _installLog = "";
let _installing = false;
const INSTALL_LOG_CAP = 8 * 1024;
const _styleCache = new Map<string, VoiceStyleInput>();

// 파일 로그 — 크래시 후에도 남도록 sync append
let _logPath: string | null = null;
function getLogPath(): string {
  if (_logPath !== null) return _logPath;
  try {
    const dir = join(app.getPath("userData"), "logs");
    mkdirSync(dir, { recursive: true });
    _logPath = join(dir, "tikketonic.log");
  } catch { _logPath = ""; }
  return _logPath;
}
function flog(msg: string): void {
  try {
    const p = getLogPath(); if (!p) return;
    appendFileSync(p, `[${new Date().toISOString()}] ${msg}\n`, { encoding: "utf-8" });
  } catch { /* 로그 실패 무시 */ }
}
function appendInstallLog(line: string): void {
  _installLog += line;
  if (_installLog.length > INSTALL_LOG_CAP) _installLog = _installLog.slice(-INSTALL_LOG_CAP);
}

export function getLogFilePath(): string { return getLogPath(); }
export function getStatus(): "stopped" | "starting" | "running" | "error" { return _status; }
export function getInstallLog(): string { return _installLog; }
export function isInstalling(): boolean { return _installing; }

// 모델 + 프리셋 보이스 전부 존재하는지
export async function checkInstalled(): Promise<boolean> {
  for (const f of ONNX_FILES) if (!existsSync(join(onnxDir(), f))) return false;
  for (const v of PRESET_VOICES) if (!existsSync(join(voiceDir(), `${v}.json`))) return false;
  return true;
}

// 단일 파일 다운로드 (스트리밍 + 진행률)
async function downloadFile(url: string, dest: string, onLog: (line: string) => void): Promise<void> {
  const res = await net.fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36" },
  });
  if (!res.ok || !res.body) throw new Error(`다운로드 실패 ${res.status}: ${url}`);
  const total = Number(res.headers.get("content-length") ?? 0);
  const name = url.split("/").pop() ?? dest;
  let received = 0;
  let lastPct = -1;
  const fileStream = createWriteStream(dest);
  const nodeStream = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
  nodeStream.on("data", (chunk: Buffer) => {
    received += chunk.length;
    if (total > 0) {
      const pct = Math.floor((received / total) * 100);
      if (pct !== lastPct && pct % 10 === 0) { lastPct = pct; onLog(`  ${name} ${pct}%\n`); }
    }
  });
  await new Promise<void>((resolve, reject) => {
    nodeStream.pipe(fileStream);
    fileStream.on("finish", () => resolve());
    fileStream.on("error", reject);
    nodeStream.on("error", reject);
  });
  onLog(`✓ ${name} (${(received / 1e6).toFixed(1)}MB)\n`);
}

// HF에서 모델 + 프리셋 보이스 다운로드 (없는 것만)
export async function installSupertonic(onLog?: (line: string) => void): Promise<{ ok: boolean; log: string }> {
  _installing = true;
  _installLog = "";
  const log = (line: string): void => { appendInstallLog(line); flog(line.trim()); onLog?.(line); };
  try {
    mkdirSync(onnxDir(), { recursive: true });
    mkdirSync(voiceDir(), { recursive: true });
    log("Tikketonic 모델 다운로드 시작 (~398MB)\n");
    for (const f of ONNX_FILES) {
      const dest = join(onnxDir(), f);
      if (existsSync(dest) && statSync(dest).size > 0) { log(`= ${f} (이미 있음)\n`); continue; }
      await downloadFile(`${HF_BASE}/onnx/${f}`, dest, log);
    }
    for (const v of PRESET_VOICES) {
      const dest = join(voiceDir(), `${v}.json`);
      if (existsSync(dest) && statSync(dest).size > 0) continue;
      await downloadFile(`${HF_BASE}/voice_styles/${v}.json`, dest, log);
    }
    log("다운로드 완료\n");
    _installing = false;
    return { ok: true, log: _installLog };
  } catch (e) {
    _installing = false;
    log(`설치 실패: ${String(e)}\n`);
    return { ok: false, log: _installLog };
  }
}

// 엔진 로드 (필요 시 자동 다운로드). 서버 프로세스 없음 — 인-프로세스 ONNX 세션.
export async function startServer(onLog?: (line: string) => void): Promise<{ ok: boolean; error?: string }> {
  if (_status === "running") return { ok: true };
  if (_status === "starting") return { ok: false, error: "이미 시작 중" };
  _status = "starting";
  try {
    if (!(await checkInstalled())) {
      const { ok, log } = await installSupertonic(onLog);
      if (!ok) { _status = "stopped"; return { ok: false, error: `모델 다운로드 실패:\n${log.slice(-300)}` }; }
    }
    onLog?.("ONNX 세션 로딩 중...\n");
    const cfg = JSON.parse(readFileSync(join(onnxDir(), "tts.json"), "utf-8"));
    const indexer = JSON.parse(readFileSync(join(onnxDir(), "unicode_indexer.json"), "utf-8"));
    // onnxruntime 네이티브는 여기서 처음 로드 — 앱 시작 시 로드 안 함(DLL 실패해도 앱은 정상 기동)
    const { TikketonicEngine } = await import("./tikketonic-engine");
    engine = await TikketonicEngine.load({
      cfg,
      indexer,
      dpPath: join(onnxDir(), "duration_predictor.onnx"),
      textEncPath: join(onnxDir(), "text_encoder.onnx"),
      vectorEstPath: join(onnxDir(), "vector_estimator.onnx"),
      vocoderPath: join(onnxDir(), "vocoder.onnx"),
    });
    _status = "running";
    _engineEP = TikketonicEngine.activeEP;
    onLog?.(`Tikketonic 준비 완료 (ONNX EP: ${_engineEP})\n`);
    flog(`engine loaded, status=running, EP=${_engineEP}`);
    // 워밍업 — 첫 실합성 지연(콜드 ~600ms) 제거: 더미 1회로 ONNX 세션 데움(백그라운드, 비차단).
    void (async () => {
      try {
        const t0 = Date.now();
        await engine!.synthesize("워밍업", "ko", loadVoiceStyle("M1"), 5, 1.05);
        flog(`warmup done in ${Date.now() - t0}ms`);
      } catch (e) { flog(`warmup skip: ${String(e)}`); }
    })();
    return { ok: true };
  } catch (e) {
    _status = "error";
    flog(`start error: ${String(e)}`);
    return { ok: false, error: String(e) };
  }
}

export function stopServer(): void {
  engine = null;
  _styleCache.clear();
  _status = "stopped";
}

// 프리셋/커스텀 보이스 JSON({style_ttl:{dims,data}, style_dp:{dims,data}}) → 텐서 입력으로 평탄화
function loadVoiceStyle(voice: string): VoiceStyleInput {
  const cached = _styleCache.get(voice);
  if (cached) return cached;
  const p = join(voiceDir(), `${voice}.json`);
  if (!existsSync(p)) throw new Error(`보이스 없음: ${voice}`);
  const j = JSON.parse(readFileSync(p, "utf-8"));
  const style = wrapStyle(
    (j.style_ttl.data as number[]).flat(Infinity) as number[], j.style_ttl.dims,
    (j.style_dp.data as number[]).flat(Infinity) as number[], j.style_dp.dims,
  );
  _styleCache.set(voice, style);
  return style;
}

// flat 배열 + dims → VoiceStyleInput (CDN 임베딩도 동일 경로)
function wrapStyle(ttl: number[], ttlDims: number[], dp: number[], dpDims: number[]): VoiceStyleInput {
  return {
    ttl: Float32Array.from(ttl),
    ttlDims: ttlDims as [number, number, number],
    dp: Float32Array.from(dp),
    dpDims: dpDims as [number, number, number],
  };
}

export interface TikketonicRequest {
  text: string;
  voice?: string;       // M1–M5, F1–F5 또는 커스텀 이름
  lang?: string;        // ISO 639-1 (ko, en, ja, ...)
  steps?: number;       // 5~12, 기본 8
  speed?: number;       // 0.7~2.0, 기본 1.05
  // Tikke voice — 매니페스트 voiceId. 있으면 토큰으로 임베딩 발급 후 합성.
  commercialVoiceId?: string;
  commercialStyle?: string;  // 감정 스타일명 (빈값 = 기본)
  supertoneToken?: string;   // 임베딩 발급용 Supertone 토큰
  // 정품 CDN 임베딩 직접 주입. 있으면 위보다 우선.
  styleTtl?: number[];
  styleDp?: number[];
}

const TTL_DIMS = [1, 50, 256];
const DP_DIMS = [1, 8, 16];
// 사전 베이크된 voice 매니페스트 — UI voice 목록(이름/스타일명)용. 임베딩 URL은 시한부 서명이라 런타임에 토큰으로 발급.
import VOICE_MANIFEST from "./tikke-voices.json";
const API_BASE = "https://play.voiceapi.net";

interface ManifestStyle { st: string; d: number; l: Record<string, string> }
interface ManifestVoice { n: string; s: ManifestStyle[] }
const MANIFEST = VOICE_MANIFEST as unknown as Record<string, ManifestVoice>;

// UI용 voice 목록 (id, 이름, 스타일명들)
export function getCommercialVoices(): Array<{ id: string; name: string; styles: string[] }> {
  return Object.entries(MANIFEST).map(([id, v]) => ({ id, name: v.n, styles: v.s.map((s) => s.st) }));
}

// 토큰으로 임베딩 서명 URL 발급 → fetch + 캐시. (CDN 임베딩은 시한부 서명이라 매번 발급 필요)
interface EmbItem { model?: string; language?: string; public_url?: string }
interface EmbStyle { style?: string; is_default?: boolean; embeddings?: EmbItem[] }
async function fetchCommercialStyle(voiceId: string, lang: string, token: string, styleName?: string): Promise<VoiceStyleInput> {
  const key = `${voiceId}:${styleName ?? "_def"}:${lang}`;
  const cached = _styleCache.get(key);
  if (cached) return cached;
  if (!token) throw new Error("Supertone 로그인 필요 — TTS 설정에서 로그인");

  // 1) 토큰으로 voice 임베딩 메타(서명 URL) 발급
  const res = await net.fetch(`${API_BASE}/voice/get-supertonic-embeddings-by-ids`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ voiceIds: [voiceId] }),
  });
  if (!res.ok) throw new Error(`임베딩 API ${res.status}${res.status === 401 ? " — 로그인 만료" : ""}`);
  const data = await res.json() as { items?: Array<{ id: string; styles?: EmbStyle[] }> };
  const item = data.items?.[0];
  if (!item) throw new Error(`voice 없음: ${voiceId}`);
  const styles = item.styles ?? [];
  const st = (styleName ? styles.find((s) => s.style === styleName) : undefined) ?? styles.find((s) => s.is_default) ?? styles[0];
  if (!st) throw new Error(`스타일 없음: ${voiceId}`);
  // v3(sona-speech-3t)만 — 로컬 ONNX 엔진이 v3 임베딩 기대
  const embs = (st.embeddings ?? []).filter((e) => e.model === "sona-speech-3t");
  // 요청 언어 → ko → 첫 가용 순 폴백
  const emb = embs.find((e) => e.language === lang) ?? embs.find((e) => e.language === "ko") ?? embs[0];
  if (!emb?.public_url) throw new Error(`임베딩 URL 없음: ${voiceId}/${st.style}`);

  // 2) 서명 URL fetch (그대로 사용 — 가공 금지)
  const cdn = await net.fetch(emb.public_url, { headers: { "Accept": "application/json, */*;q=0.9" } });
  if (!cdn.ok) throw new Error(`CDN ${cdn.status}`);
  const e = await cdn.json() as { style_ttl: number[]; style_dp: number[] };
  const wrapped = wrapStyle(
    (e.style_ttl as number[]).flat(Infinity) as number[], TTL_DIMS,
    (e.style_dp as number[]).flat(Infinity) as number[], DP_DIMS,
  );
  _styleCache.set(key, wrapped);
  return wrapped;
}

export async function synthesize(req: TikketonicRequest): Promise<{ audioBase64?: string; error?: string }> {
  // 자동 로드 — 시작 버튼 없이 첫 합성 시 엔진 로드 (모델 다운로드 완료된 경우만)
  if (_status !== "running" || !engine) {
    if (_status === "starting") return { error: "엔진 로딩 중. 잠시 후 다시 시도" };
    if (!(await checkInstalled())) return { error: "모델 미설치 — TTS 설정에서 모델 다운로드 필요" };
    const s = await startServer();
    if (!s.ok || !engine) return { error: s.error ?? "엔진 시작 실패" };
  }
  try {
    const lang = req.lang ?? "ko";
    const style = req.styleTtl && req.styleDp
      ? wrapStyle(req.styleTtl, TTL_DIMS, req.styleDp, DP_DIMS)
      : req.commercialVoiceId
        ? await fetchCommercialStyle(req.commercialVoiceId, lang, req.supertoneToken ?? "", req.commercialStyle || undefined)
        : loadVoiceStyle(req.voice ?? "M1");
    const _t0 = Date.now();
    const { wav, duration } = await engine.synthesize(
      req.text,
      lang,
      style,
      req.steps ?? 8,
      req.speed ?? 1.05,
    );
    // 지연 진단 — RTF(합성시간/오디오길이). GPU면 보통 <0.5, CPU면 ~1 이상.
    const _ms = Date.now() - _t0;
    const _rtf = duration > 0 ? (_ms / 1000) / duration : 0;
    flog(`synth: ${_ms}ms, audio ${duration.toFixed(2)}s, RTF ${_rtf.toFixed(2)}, EP ${_engineEP}, steps ${req.steps ?? 8}`);
    return { audioBase64: wav.toString("base64") };
  } catch (e) {
    flog(`synth error: ${String(e)}`);
    return { error: String(e) };
  }
}
