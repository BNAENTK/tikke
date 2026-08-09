// tikketonic diffusion step 수별 합성 지연 측정 — 첫 발화 지연 단축 여지 판정용
import { readFileSync } from "fs";
import { join } from "path";
import { TikketonicEngine, type VoiceStyleInput } from "../../electron/services/tikketonic-engine";

const ROOT = join(process.env.APPDATA ?? "", "@tikke", "desktop", "tikketonic");
const ONNX = join(ROOT, "onnx");
const VOICES = join(ROOT, "voice_styles");

function loadVoice(name: string): VoiceStyleInput {
  const j = JSON.parse(readFileSync(join(VOICES, `${name}.json`), "utf-8"));
  return {
    ttl: Float32Array.from((j.style_ttl.data as number[]).flat(Infinity) as number[]),
    ttlDims: j.style_ttl.dims,
    dp: Float32Array.from((j.style_dp.data as number[]).flat(Infinity) as number[]),
    dpDims: j.style_dp.dims,
  };
}

const TEXT = "형 오늘도 방송 재밌어요";

async function main(): Promise<void> {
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
  console.log("");

  for (const steps of [2, 3, 4, 5, 6, 8, 10, 12]) {
    const runs: number[] = [];
    let dur = 0;
    for (let i = 0; i < 3; i++) {
      const s = Date.now();
      const r = await engine.synthesize(TEXT, "ko", style, steps, 1.05);
      runs.push(Date.now() - s);
      dur = r.duration;
    }
    runs.sort((a, b) => a - b);
    console.log(`[steps] ${String(steps).padStart(2)} → 합성 ${String(runs[1]).padStart(4)}ms (오디오 ${dur.toFixed(2)}s, RTF ${(runs[1] / 1000 / dur).toFixed(3)})`);
  }
}

void main();
