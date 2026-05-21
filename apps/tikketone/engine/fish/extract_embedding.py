"""
Fish Speech 1.5 보이스 클로닝 — 참조 음성에서 VQ 토큰 추출
stdout: base64 인코딩된 numpy 데이터 (tokens + name)
"""
import argparse
import base64
import io
import os
import sys
import numpy as np
import torch
import soundfile as sf

parser = argparse.ArgumentParser()
parser.add_argument("--audio", required=True)
parser.add_argument("--name", default="voice")
parser.add_argument("--model-dir", default="C:/models/fish-speech-1.5")
args = parser.parse_args()

try:
    from fish_speech.models.vqgan.inference import load_model

    device = "cuda" if torch.cuda.is_available() else "cpu"
    if device == "cpu":
        print("CUDA 필요", file=sys.stderr)
        sys.exit(1)

    vqgan = load_model(args.model_dir, device=device)
    vqgan.eval()

    audio, sr = sf.read(args.audio)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)

    audio = audio.astype(np.float32)
    audio_tensor = torch.tensor(audio).unsqueeze(0).to(device)

    with torch.no_grad():
        _, indices, _ = vqgan.encode(audio_tensor)
        tokens_np = indices.cpu().numpy()

    data = {"tokens": tokens_np, "name": args.name}
    buf = io.BytesIO()
    np.save(buf, data)
    buf.seek(0)

    print(base64.b64encode(buf.read()).decode(), end="", flush=True)

except ImportError as e:
    print(f"Error: fish-speech 패키지 필요 — {e}", file=sys.stderr)
    sys.exit(1)
except Exception as e:
    print(f"Error: {e}", file=sys.stderr)
    sys.exit(1)
