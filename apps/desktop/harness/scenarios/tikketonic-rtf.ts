// tikketonic(supertonic-3 ONNX) 실측 벤치 — EP(GPU/CPU) 판정 + 채팅 길이별 RTF 측정
import { readFileSync, existsSync } from "fs";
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

// 실제 채팅 길이 분포에 맞춘 샘플
const SAMPLES = [
  "안녕하세요",
  "형 오늘도 방송 재밌어요",
  "신규시청자님 안녕하세요 처음 왔어요",
  "오늘 방송 진짜 재밌게 보고 있어요 항상 응원합니다 화이팅",
];

async function main(): Promise<void> {
  for (const f of ["duration_predictor.onnx", "text_encoder.onnx", "vector_estimator.onnx", "vocoder.onnx", "tts.json", "unicode_indexer.json"]) {
    if (!existsSync(join(ONNX, f))) { console.error(`모델 없음: ${join(ONNX, f)}`); process.exit(1); }
  }

  const t0 = Date.now();
  const engine = await TikketonicEngine.load({
    cfg: JSON.parse(readFileSync(join(ONNX, "tts.json"), "utf-8")),
    indexer: JSON.parse(readFileSync(join(ONNX, "unicode_indexer.json"), "utf-8")),
    dpPath: join(ONNX, "duration_predictor.onnx"),
    textEncPath: join(ONNX, "text_encoder.onnx"),
    vectorEstPath: join(ONNX, "vector_estimator.onnx"),
    vocoderPath: join(ONNX, "vocoder.onnx"),
  });
  console.log(`[bench] 엔진 로드 ${Date.now() - t0}ms`);
  console.log(`[bench] EP: ${TikketonicEngine.activeEP}`);

  const style = loadVoice("M1");

  const w0 = Date.now();
  await engine.synthesize("워밍업", "ko", style, 8, 1.05);
  console.log(`[bench] 워밍업 ${Date.now() - w0}ms\n`);

  const rows: { text: string; ms: number; audio: number; rtf: number }[] = [];
  for (const text of SAMPLES) {
    // 같은 문장 3회 → 중앙값으로 노이즈 제거
    const runs: { ms: number; duration: number }[] = [];
    for (let i = 0; i < 3; i++) {
      const s = Date.now();
      const { duration } = await engine.synthesize(text, "ko", style, 8, 1.05);
      runs.push({ ms: Date.now() - s, duration });
    }
    runs.sort((a, b) => a.ms - b.ms);
    const mid = runs[1];
    const rtf = mid.ms / 1000 / mid.duration;
    rows.push({ text, ms: mid.ms, audio: mid.duration, rtf });
    console.log(`[bench] "${text.slice(0, 20)}${text.length > 20 ? "…" : ""}" → 합성 ${mid.ms}ms, 오디오 ${mid.duration.toFixed(2)}s, RTF ${rtf.toFixed(3)}`);
  }

  const avgRtf = rows.reduce((a, r) => a + r.rtf, 0) / rows.length;
  console.log(`\n[bench] 평균 RTF ${avgRtf.toFixed(3)} → ${avgRtf <= 0.15 ? "GPU 가동 추정" : "CPU 추정(GPU 미가동)"}`);
  console.log(`[bench] 무음 상태 첫 발화 예상 지연: ${Math.round(rows[1].ms)}ms (짧은 채팅 기준)`);
}

void main();
