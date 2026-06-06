// supertonic-3 ONNX 추론 엔진 — helper.js를 인-프로세스 TS로 포팅 (Python serve 대체)
import * as ort from "onnxruntime-node";
import * as os from "os";

const AVAILABLE_LANGS = ["en", "ko", "ja", "ar", "bg", "cs", "da", "de", "el", "es", "et", "fi", "fr", "hi", "hr", "hu", "id", "it", "lt", "lv", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "tr", "uk", "vi", "na"];

export interface VoiceStyleInput {
  // CDN/프리셋 공통: flat 배열 + shape. 프리셋 JSON은 {dims,data} 중첩 → 서비스에서 평탄화해 전달.
  ttl: Float32Array;
  ttlDims: [number, number, number]; // [1,50,256]
  dp: Float32Array;
  dpDims: [number, number, number];  // [1,8,16]
}

interface TtsCfg {
  ae: { sample_rate: number; base_chunk_size: number };
  ttl: { latent_dim: number; chunk_compress_factor: number };
}

// 유니코드 텍스트 전처리 — 정규화 + 언어 태그 래핑 + indexer 매핑
class UnicodeProcessor {
  private indexer: Record<string, number>;
  constructor(indexer: Record<string, number>) {
    this.indexer = indexer;
  }

  private preprocessText(text: string, lang: string): string {
    text = text.normalize("NFKD");
    const emojiPattern = /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu;
    text = text.replace(emojiPattern, "");
    const replacements: Record<string, string> = {
      "–": "-", "‑": "-", "—": "-", "_": " ",
      "“": '"', "”": '"', "‘": "'", "’": "'",
      "´": "'", "`": "'", "[": " ", "]": " ", "|": " ", "/": " ", "#": " ", "→": " ", "←": " ",
    };
    for (const [k, v] of Object.entries(replacements)) text = text.split(k).join(v);
    text = text.replace(/[♥☆♡©\\]/g, "");
    const exprReplacements: Record<string, string> = { "@": " at ", "e.g.,": "for example, ", "i.e.,": "that is, " };
    for (const [k, v] of Object.entries(exprReplacements)) text = text.split(k).join(v);
    text = text.replace(/ ,/g, ",").replace(/ \./g, ".").replace(/ !/g, "!").replace(/ \?/g, "?").replace(/ ;/g, ";").replace(/ :/g, ":").replace(/ '/g, "'");
    while (text.includes('""')) text = text.replace('""', '"');
    while (text.includes("''")) text = text.replace("''", "'");
    while (text.includes("``")) text = text.replace("``", "`");
    text = text.replace(/\s+/g, " ").trim();
    if (!/[.!?;:,'")\]}…。」』】〉》›»]$/.test(text)) text += ".";
    if (!AVAILABLE_LANGS.includes(lang)) throw new Error(`Invalid language: ${lang}. Available: ${AVAILABLE_LANGS.join(", ")}`);
    return `<${lang}>${text}</${lang}>`;
  }

  call(textList: string[], langList: string[]): { textIds: number[][]; textMask: number[][][] } {
    const processedTexts = textList.map((t, i) => this.preprocessText(t, langList[i]));
    const textIdsLengths = processedTexts.map((t) => t.length);
    const maxLen = Math.max(...textIdsLengths);
    const textIds: number[][] = [];
    for (let i = 0; i < processedTexts.length; i++) {
      const row = new Array(maxLen).fill(0);
      const chars = Array.from(processedTexts[i]);
      for (let j = 0; j < chars.length; j++) row[j] = this.indexer[chars[j].charCodeAt(0)] ?? 0;
      textIds.push(row);
    }
    const textMask = lengthToMask(textIdsLengths);
    return { textIds, textMask };
  }
}

function lengthToMask(lengths: number[], maxLen?: number): number[][][] {
  const ml = maxLen ?? Math.max(...lengths);
  const mask: number[][][] = [];
  for (let i = 0; i < lengths.length; i++) {
    const row: number[] = [];
    for (let j = 0; j < ml; j++) row.push(j < lengths[i] ? 1.0 : 0.0);
    mask.push([row]);
  }
  return mask;
}

function getLatentMask(wavLengths: number[], baseChunkSize: number, chunkCompressFactor: number): number[][][] {
  const latentSize = baseChunkSize * chunkCompressFactor;
  const latentLengths = wavLengths.map((len) => Math.floor((len + latentSize - 1) / latentSize));
  return lengthToMask(latentLengths);
}

function arrayToTensor(array: unknown[], dims: number[]): ort.Tensor {
  const flat = (array as number[]).flat(Infinity) as number[];
  return new ort.Tensor("float32", Float32Array.from(flat), dims);
}

function intArrayToTensor(array: number[][], dims: number[]): ort.Tensor {
  const flat = array.flat(Infinity) as number[];
  return new ort.Tensor("int64", BigInt64Array.from(flat.map((x) => BigInt(x))), dims);
}

// 문장 청킹 — ko/ja 120자, 기타 300자
function chunkText(text: string, maxLen = 300): string[] {
  const paragraphs = text.trim().split(/\n\s*\n+/).filter((p) => p.trim());
  const chunks: string[] = [];
  for (let paragraph of paragraphs) {
    paragraph = paragraph.trim();
    if (!paragraph) continue;
    const sentences = paragraph.split(/(?<!Mr\.|Mrs\.|Ms\.|Dr\.|Prof\.|Sr\.|Jr\.|Ph\.D\.|etc\.|e\.g\.|i\.e\.|vs\.|Inc\.|Ltd\.|Co\.|Corp\.|St\.|Ave\.|Blvd\.)(?<!\b[A-Z]\.)(?<=[.!?])\s+/);
    let current = "";
    for (const sentence of sentences) {
      if (current.length + sentence.length + 1 <= maxLen) current += (current ? " " : "") + sentence;
      else { if (current) chunks.push(current.trim()); current = sentence; }
    }
    if (current) chunks.push(current.trim());
  }
  return chunks.length ? chunks : [text.trim()];
}

// 16-bit PCM mono WAV 버퍼 인코딩
function encodeWav(audioData: number[], sampleRate: number): Buffer {
  const bitsPerSample = 16, numChannels = 1;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = (audioData.length * bitsPerSample) / 8;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < audioData.length; i++) {
    const sample = Math.max(-1, Math.min(1, audioData[i]));
    buffer.writeInt16LE(Math.floor(sample * 32767), 44 + i * 2);
  }
  return buffer;
}

export class TikketonicEngine {
  // 실제 로드된 ONNX 실행 프로바이더 — 지연 진단용(GPU/CPU)
  static activeEP = "unknown";
  private cfg: TtsCfg;
  private textProcessor: UnicodeProcessor;
  private dpOrt: ort.InferenceSession;
  private textEncOrt: ort.InferenceSession;
  private vectorEstOrt: ort.InferenceSession;
  private vocoderOrt: ort.InferenceSession;
  readonly sampleRate: number;

  private constructor(cfg: TtsCfg, tp: UnicodeProcessor, dp: ort.InferenceSession, te: ort.InferenceSession, ve: ort.InferenceSession, voc: ort.InferenceSession) {
    this.cfg = cfg;
    this.textProcessor = tp;
    this.dpOrt = dp;
    this.textEncOrt = te;
    this.vectorEstOrt = ve;
    this.vocoderOrt = voc;
    this.sampleRate = cfg.ae.sample_rate;
  }

  static async load(paths: {
    cfg: TtsCfg;
    indexer: Record<string, number>;
    dpPath: string;
    textEncPath: string;
    vectorEstPath: string;
    vocoderPath: string;
  }): Promise<TikketonicEngine> {
    const base: ort.InferenceSession.SessionOptions = {
      graphOptimizationLevel: "all",
      executionMode: "parallel",
      intraOpNumThreads: Math.max(1, os.cpus().length),
    };
    const mk = (p: string, o: ort.InferenceSession.SessionOptions) => ort.InferenceSession.create(p, o);
    const all = (o: ort.InferenceSession.SessionOptions) => Promise.all([
      mk(paths.dpPath, o), mk(paths.textEncPath, o), mk(paths.vectorEstPath, o), mk(paths.vocoderPath, o),
    ]);
    let dp: ort.InferenceSession, te: ort.InferenceSession, ve: ort.InferenceSession, voc: ort.InferenceSession;
    try {
      // DirectML(GPU) 우선 + CPU 폴백(op별 혼합). 성능 위해 혼합 유지 — 실제 GPU 가동 여부는 RTF로 판정.
      [dp, te, ve, voc] = await all({ ...base, executionProviders: ["dml", "cpu"] as unknown as string[] });
      TikketonicEngine.activeEP = "dml+cpu(혼합, RTF로 GPU 판정)";
    } catch (e) {
      console.warn("[tikketonic] DirectML EP 사용 불가 → CPU 전용 폴백:", e instanceof Error ? e.message : e);
      [dp, te, ve, voc] = await all(base);
      TikketonicEngine.activeEP = "cpu(DML 로드 실패)";
    }
    console.log(`[tikketonic] ONNX EP: ${TikketonicEngine.activeEP}`);
    return new TikketonicEngine(paths.cfg, new UnicodeProcessor(paths.indexer), dp, te, ve, voc);
  }

  // batch=1 기준 flat Float32Array 생성 — diffusion 루프 JS 오버헤드 제거용
  private sampleNoisyLatent(duration: number[]): { latentData: Float32Array; latentDim: number; latentLen: number; latentMaskData: Float32Array } {
    const wavLenMax = Math.max(...duration) * this.sampleRate;
    const wavLengths = duration.map((d) => Math.floor(d * this.sampleRate));
    const chunkSize = this.cfg.ae.base_chunk_size * this.cfg.ttl.chunk_compress_factor;
    const latentLen = Math.floor((wavLenMax + chunkSize - 1) / chunkSize);
    const latentDim = this.cfg.ttl.latent_dim * this.cfg.ttl.chunk_compress_factor;
    const maskRow = getLatentMask(wavLengths, this.cfg.ae.base_chunk_size, this.cfg.ttl.chunk_compress_factor)[0][0];
    const latentMaskData = Float32Array.from(maskRow);
    const latentData = new Float32Array(latentDim * latentLen);
    const eps = 1e-10;
    for (let d = 0; d < latentDim; d++) {
      const base = d * latentLen;
      for (let t = 0; t < latentLen; t++) {
        const u1 = Math.max(eps, Math.random());
        const u2 = Math.random();
        latentData[base + t] = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2) * maskRow[t];
      }
    }
    return { latentData, latentDim, latentLen, latentMaskData };
  }

  private async infer(text: string, lang: string, style: VoiceStyleInput, totalStep: number, speed: number): Promise<{ wav: number[]; duration: number }> {
    const ttlTensor = new ort.Tensor("float32", style.ttl, style.ttlDims);
    const dpTensor = new ort.Tensor("float32", style.dp, style.dpDims);

    const { textIds, textMask } = this.textProcessor.call([text], [lang]);
    const textIdsShape = [1, textIds[0].length];
    const textMaskShape = [1, 1, textMask[0][0].length];
    const textMaskTensor = arrayToTensor(textMask, textMaskShape);

    const dpResult = await this.dpOrt.run({
      text_ids: intArrayToTensor(textIds, textIdsShape),
      style_dp: dpTensor,
      text_mask: textMaskTensor,
    });
    const durOnnx = (Array.from(dpResult.duration.data as Float32Array)).map((d) => d / speed);

    const textEncResult = await this.textEncOrt.run({
      text_ids: intArrayToTensor(textIds, textIdsShape),
      style_ttl: ttlTensor,
      text_mask: textMaskTensor,
    });
    const textEmbTensor = textEncResult.text_emb;

    const { latentData, latentDim, latentLen, latentMaskData } = this.sampleNoisyLatent(durOnnx);
    const latentShape = [1, latentDim, latentLen];
    const latentMaskTensor = new ort.Tensor("float32", latentMaskData, [1, 1, latentLen]);
    const totalStepTensor = new ort.Tensor("float32", Float32Array.from([totalStep]), [1]);

    for (let step = 0; step < totalStep; step++) {
      const vectorEstResult = await this.vectorEstOrt.run({
        noisy_latent: new ort.Tensor("float32", latentData, latentShape),
        text_emb: textEmbTensor,
        style_ttl: ttlTensor,
        text_mask: textMaskTensor,
        latent_mask: latentMaskTensor,
        total_step: totalStepTensor,
        current_step: new ort.Tensor("float32", Float32Array.from([step]), [1]),
      });
      latentData.set(vectorEstResult.denoised_latent.data as Float32Array);
    }

    const vocoderResult = await this.vocoderOrt.run({ latent: new ort.Tensor("float32", latentData, latentShape) });
    const wav = Array.from(vocoderResult.wav_tts.data as Float32Array);
    return { wav, duration: durOnnx[0] };
  }

  // 단일 화자 합성 → WAV 버퍼. 긴 텍스트는 청킹 후 무음으로 이어붙임.
  async synthesize(text: string, lang: string, style: VoiceStyleInput, totalStep = 8, speed = 1.05, silenceDuration = 0.3): Promise<{ wav: Buffer; duration: number }> {
    const maxLen = lang === "ko" || lang === "ja" ? 120 : 300;
    const chunks = chunkText(text, maxLen);
    let wavCat: number[] | null = null;
    let durCat = 0;
    for (const chunk of chunks) {
      const { wav, duration } = await this.infer(chunk, lang, style, totalStep, speed);
      if (wavCat === null) { wavCat = wav; durCat = duration; }
      else {
        const silence = new Array(Math.floor(silenceDuration * this.sampleRate)).fill(0);
        wavCat = [...wavCat, ...silence, ...wav];
        durCat += duration + silenceDuration;
      }
    }
    const wavLen = Math.floor(this.sampleRate * durCat);
    const trimmed = (wavCat ?? []).slice(0, wavLen);
    return { wav: encodeWav(trimmed, this.sampleRate), duration: durCat };
  }
}

export { AVAILABLE_LANGS };
