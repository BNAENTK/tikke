"""
Qwen3-TTS 보이스 임베딩 추출 스크립트
stdout: base64 인코딩된 임베딩 바이너리 (numpy .npy 형식)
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
    from transformers import AutoProcessor, Qwen2_5OmniForConditionalGeneration

    device = "cuda" if torch.cuda.is_available() else "cpu"
    if device == "cpu":
        print("CUDA 필요", file=sys.stderr)
        sys.exit(1)

    MODEL_ID = "Qwen/Qwen2.5-Omni-3B"
    processor = AutoProcessor.from_pretrained(MODEL_ID)
    model = Qwen2_5OmniForConditionalGeneration.from_pretrained(
        MODEL_ID, torch_dtype=torch.bfloat16, device_map="auto"
    )
    model.eval()

    # 오디오 로드
    audio, sr = sf.read(args.audio)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)

    # 인코더로 speaker embedding 추출
    with torch.no_grad():
        inputs = processor(audios=[audio], sampling_rate=sr, return_tensors="pt").to(device)
        # Qwen3-TTS speaker embedding 추출 (모델 구조에 따라 조정 필요)
        audio_features = model.get_audio_features(**inputs)
        # 평균 풀링으로 임베딩 생성
        embedding = audio_features.mean(dim=1).cpu().float().numpy()

    # numpy 형식으로 직렬화
    data = {"embedding": embedding, "name": args.name}
    buf = io.BytesIO()
    np.save(buf, data)
    buf.seek(0)

    # base64로 stdout 출력
    print(base64.b64encode(buf.read()).decode(), end="", flush=True)

except Exception as e:
    print(f"Error: {e}", file=sys.stderr)
    sys.exit(1)
