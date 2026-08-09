// step 수별 음질 비교용 WAV 샘플 생성 — 지연/품질 트레이드오프를 귀로 판정하기 위함
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { TikketonicEngine, type VoiceStyleInput } from "../../electron/services/tikketonic-engine";

const ROOT = join(process.env.APPDATA ?? "", "@tikke", "desktop", "tikketonic");
const ONNX = join(ROOT, "onnx");
const VOICES = join(ROOT, "voice_styles");
const OUT = process.argv[2] ?? join(process.cwd(), "tikketonic-samples");

function loadVoice(name: string): VoiceStyleInput {
  const j = JSON.parse(readFileSync(join(VOICES, `${name}.json`), "utf-8"));
  return {
    ttl: Float32Array.from((j.style_ttl.data as number[]).flat(Infinity) as number[]),
    ttlDims: j.style_ttl.dims,
    dp: Float32Array.from((j.style_dp.data as number[]).flat(Infinity) as number[]),
    dpDims: j.style_dp.dims,
  };
}

const TEXT = "형 오늘도 방송 재밌게 보고 있어요 항상 응원합니다";

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const engine = await TikketonicEngine.load({
    cfg: JSON.parse(readFileSync(join(ONNX, "tts.json"), "utf-8")),
    indexer: JSON.parse(readFileSync(join(ONNX, "unicode_indexer.json"), "utf-8")),
    dpPath: join(ONNX, "duration_predictor.onnx"),
    textEncPath: join(ONNX, "text_encoder.onnx"),
    vectorEstPath: join(ONNX, "vector_estimator.onnx"),
    vocoderPath: join(ONNX, "vocoder.onnx"),
  });
  const style = loadVoice("M1");
  await engine.synthesize("워밍업", "ko", style, 8, 1.05);

  for (const steps of [3, 4, 5, 8]) {
    const s = Date.now();
    const { wav } = await engine.synthesize(TEXT, "ko", style, steps, 1.05);
    const ms = Date.now() - s;
    const p = join(OUT, `step${String(steps).padStart(2, "0")}-${ms}ms.wav`);
    writeFileSync(p, wav);
    console.log(`${p} (합성 ${ms}ms)`);
  }
}

void main();
