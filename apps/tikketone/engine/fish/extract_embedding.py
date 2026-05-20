"""
Fish Speech 보이스 임베딩 추출 스크립트
stdout: base64 인코딩된 임베딩 바이너리
"""
import argparse
import base64
import io
import sys
import numpy as np
import torch
import soundfile as sf

parser = argparse.ArgumentParser()
parser.add_argument("--audio", required=True)
parser.add_argument("--name", default="voice")
args = parser.parse_args()

try:
    from fish_speech.models.vqgan.inference import load_model
    import os

    device = "cuda" if torch.cuda.is_available() else "cpu"
    if device == "cpu":
        print("CUDA 필요", file=sys.stderr)
        sys.exit(1)

    MODEL_DIR = os.path.join(os.path.dirname(__file__), "models", "fish-speech-1.5")
    vqgan = load_model(MODEL_DIR, device=device)
    vqgan.eval()

    # 오디오 로드
    audio, sr = sf.read(args.audio)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)

    audio_tensor = torch.tensor(audio, dtype=torch.float32).unsqueeze(0).to(device)

    with torch.no_grad():
        # VQ 토큰 추출 (speaker representation)
        _, tokens, _ = vqgan.encode(audio_tensor)
        tokens_np = tokens.cpu().numpy()

    data = {"tokens": tokens_np, "name": args.name}
    buf = io.BytesIO()
    np.save(buf, data)
    buf.seek(0)

    print(base64.b64encode(buf.read()).decode(), end="", flush=True)

except Exception as e:
    print(f"Error: {e}", file=sys.stderr)
    sys.exit(1)
