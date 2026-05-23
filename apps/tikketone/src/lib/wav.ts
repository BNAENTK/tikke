// AudioBuffer/Float32 → 16-bit PCM WAV 바이트 인코더
export function encodeWav(audioBuffer: AudioBuffer): Uint8Array {
  const numCh = 1;
  const sampleRate = audioBuffer.sampleRate;
  const samples = mixDownToMono(audioBuffer);
  const dataSize = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);            // PCM chunk size
  view.setUint16(20, 1, true);             // format = PCM
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numCh * 2, true); // byte rate
  view.setUint16(32, numCh * 2, true);     // block align
  view.setUint16(34, 16, true);            // bits per sample
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

function mixDownToMono(audio: AudioBuffer): Float32Array {
  if (audio.numberOfChannels === 1) return audio.getChannelData(0);
  const len = audio.length;
  const out = new Float32Array(len);
  for (let ch = 0; ch < audio.numberOfChannels; ch++) {
    const data = audio.getChannelData(ch);
    for (let i = 0; i < len; i++) out[i] += data[i];
  }
  for (let i = 0; i < len; i++) out[i] /= audio.numberOfChannels;
  return out;
}

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
}

/**
 * 여러 WAV Uint8Array를 하나로 합침 — 헤더 기준 PCM 데이터만 이어붙이고 새 헤더 생성
 */
export function concatenateWavBuffers(buffers: Uint8Array[]): Uint8Array {
  const valid = buffers.filter((b) => b.length > 44);
  if (valid.length === 0) return new Uint8Array(0);

  // 첫 버퍼에서 오디오 파라미터 읽기
  const view0 = new DataView(valid[0].buffer, valid[0].byteOffset);
  const numChannels = view0.getUint16(22, true);
  const sampleRate = view0.getUint32(24, true);
  const bitsPerSample = view0.getUint16(34, true);

  // 각 버퍼의 PCM 데이터(44바이트 이후) 추출
  const pcmParts = valid.map((b) => b.slice(44));
  const totalPcm = pcmParts.reduce((acc, p) => acc + p.length, 0);

  const out = new Uint8Array(44 + totalPcm);
  const dv = new DataView(out.buffer);

  const writeAscii4 = (offset: number, s: string) => {
    for (let i = 0; i < 4; i++) dv.setUint8(offset + i, s.charCodeAt(i));
  };

  writeAscii4(0, "RIFF");
  dv.setUint32(4, 36 + totalPcm, true);
  writeAscii4(8, "WAVE");
  writeAscii4(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, numChannels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * numChannels * (bitsPerSample / 8), true);
  dv.setUint16(32, numChannels * (bitsPerSample / 8), true);
  dv.setUint16(34, bitsPerSample, true);
  writeAscii4(36, "data");
  dv.setUint32(40, totalPcm, true);

  let offset = 44;
  for (const part of pcmParts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// 임의 오디오 Blob (webm/wav/mp3) → WAV Uint8Array
export async function blobToWav(blob: Blob): Promise<Uint8Array> {
  const arrayBuf = await blob.arrayBuffer();
  const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
  const audio = await ctx.decodeAudioData(arrayBuf);
  void ctx.close();
  return encodeWav(audio);
}
