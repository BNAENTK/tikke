# Tikketone TTS 출력 타입 확인용 테스트 스크립트
import torch
import soundfile as sf
import numpy as np

print("transformers 로드 중...", flush=True)
from transformers import AutoModel, AutoTokenizer, AutoProcessor

model_id = "C:/models/tikketone-tts"
print("토크나이저 로드...", flush=True)
try:
    tokenizer = AutoProcessor.from_pretrained(model_id, trust_remote_code=True)
    print(f"processor type: {type(tokenizer)}", flush=True)
except Exception as e:
    print(f"processor 실패: {e}", flush=True)
    tokenizer = AutoTokenizer.from_pretrained(model_id, trust_remote_code=True)
    print(f"tokenizer type: {type(tokenizer)}", flush=True)

print("모델 로드...", flush=True)
model = AutoModel.from_pretrained(
    model_id, torch_dtype=torch.bfloat16, device_map="auto", trust_remote_code=True
)
print(f"model type: {type(model)}", flush=True)
model.eval()
print("모델 로드 완료", flush=True)

inputs = tokenizer(text="안녕하세요 테스트입니다", return_tensors="pt").to("cuda")
print("합성 중...", flush=True)
with torch.no_grad():
    output = model.generate(**inputs, max_new_tokens=2048)

print(f"output type: {type(output)}", flush=True)
if hasattr(output, "shape"):
    print(f"output shape: {output.shape}", flush=True)
elif hasattr(output, "waveform"):
    print(f"output.waveform shape: {output.waveform.shape}", flush=True)
elif isinstance(output, (list, tuple)):
    print(f"output len: {len(output)}, [0] type: {type(output[0])}", flush=True)
    if hasattr(output[0], "shape"):
        print(f"output[0] shape: {output[0].shape}", flush=True)
else:
    print(f"output: {output}", flush=True)

print("완료", flush=True)
