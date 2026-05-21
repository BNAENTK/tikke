"""
Fish Speech 2.0 보이스 클로닝 — 참조 음성 저장 스크립트
Fish Speech 2.0은 참조 음성을 직접 사용 (사전 인코딩 불필요)
stdout: base64 인코딩된 numpy 데이터 (audio + sample_rate + name)
"""
import argparse
import base64
import io
import sys
import numpy as np
import soundfile as sf

parser = argparse.ArgumentParser()
parser.add_argument("--audio", required=True)
parser.add_argument("--name", default="voice")
parser.add_argument("--model-dir", default="C:/models/fish-speech-1.5")
args = parser.parse_args()

try:
    audio, sr = sf.read(args.audio)

    # 모노 변환
    if audio.ndim > 1:
        audio = audio.mean(axis=1)

    audio = audio.astype(np.float32)

    # 최대 30초
    max_samples = sr * 30
    if len(audio) > max_samples:
        audio = audio[:max_samples]

    data = {"audio": audio, "sample_rate": sr, "name": args.name}
    buf = io.BytesIO()
    np.save(buf, data)
    buf.seek(0)

    print(base64.b64encode(buf.read()).decode(), end="", flush=True)

except Exception as e:
    print(f"Error: {e}", file=sys.stderr)
    sys.exit(1)
