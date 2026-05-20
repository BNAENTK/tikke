# Tikketone Qwen3-TTS 엔진 서버 — 로컬 HTTP 추론 서버
import argparse
import base64
import io
import json
import os
import sys
import torch
import soundfile as sf
from http.server import HTTPServer, BaseHTTPRequestHandler
from threading import Lock

# ── 모델 로드 ──────────────────────────────────────────────────────────────────

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=18184)
parser.add_argument("--engine", type=str, default="qwen3")
args = parser.parse_args()

print("[Qwen3-TTS] GPU 확인 중...", flush=True)
device = "cuda" if torch.cuda.is_available() else "cpu"
if device == "cpu":
    print("[ERROR] CUDA GPU가 필요합니다.", file=sys.stderr, flush=True)
    sys.exit(1)

print(f"[Qwen3-TTS] GPU: {torch.cuda.get_device_name(0)}", flush=True)
print("[Qwen3-TTS] 모델 로딩 중...", flush=True)

try:
    from transformers import AutoProcessor, Qwen2_5OmniForConditionalGeneration
    MODEL_ID = "Qwen/Qwen2.5-Omni-3B"  # Qwen3-TTS 공식 릴리즈 시 교체
    processor = AutoProcessor.from_pretrained(MODEL_ID)
    model = Qwen2_5OmniForConditionalGeneration.from_pretrained(
        MODEL_ID,
        torch_dtype=torch.bfloat16,
        device_map="auto",
    )
    model.eval()
    print("[Qwen3-TTS] 모델 로드 완료", flush=True)
except ImportError:
    # fallback: transformers 없으면 fish_speech로 교체 필요
    print("[ERROR] transformers 패키지 필요: pip install transformers", file=sys.stderr, flush=True)
    sys.exit(1)

# ── 보이스 상태 ────────────────────────────────────────────────────────────────

current_voice_id: str | None = None
current_voice_embedding: torch.Tensor | None = None
voice_lock = Lock()

def load_voice(voice_id: str, embedding_path: str) -> dict:
    global current_voice_id, current_voice_embedding
    try:
        import numpy as np
        data = np.load(embedding_path, allow_pickle=True).item()
        embedding = torch.tensor(data["embedding"], dtype=torch.bfloat16).to(device)
        with voice_lock:
            current_voice_id = voice_id
            current_voice_embedding = embedding
        return {"ok": True, "name": data.get("name", voice_id)}
    except Exception as e:
        return {"ok": False, "error": str(e)}

def synthesize(text: str) -> dict:
    try:
        with voice_lock:
            embedding = current_voice_embedding

        if embedding is None:
            return {"error": "목소리가 선택되지 않았습니다"}

        with torch.no_grad():
            inputs = processor(
                text=text,
                speaker_embeddings=embedding.unsqueeze(0),
                return_tensors="pt",
            ).to(device)

            output = model.generate(
                **inputs,
                max_new_tokens=2048,
                do_sample=True,
                temperature=0.7,
            )

        audio_np = output.cpu().float().numpy().squeeze()
        sample_rate = 24000

        buf = io.BytesIO()
        sf.write(buf, audio_np, sample_rate, format="WAV")
        buf.seek(0)
        audio_b64 = base64.b64encode(buf.read()).decode()
        duration = len(audio_np) / sample_rate

        return {"audioBase64": audio_b64, "duration": duration, "sampleRate": sample_rate}
    except Exception as e:
        return {"error": str(e)}

# ── HTTP 서버 ──────────────────────────────────────────────────────────────────

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args): pass  # 로그 억제

    def send_json(self, data: dict, code: int = 200):
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", 0))
        return json.loads(self.rfile.read(length)) if length > 0 else {}

    def do_GET(self):
        if self.path == "/health":
            self.send_json({"ok": True, "engine": "qwen3"})
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        body = self.read_json()

        if self.path == "/load_voice":
            voice_id = body.get("voice_id", "")
            embedding_path = body.get("embedding_path", "")
            result = load_voice(voice_id, embedding_path)
            self.send_json(result)

        elif self.path == "/synthesize":
            text = body.get("text", "")
            if not text.strip():
                self.send_json({"error": "text required"}, 400)
                return
            result = synthesize(text)
            self.send_json(result)

        else:
            self.send_json({"error": "not found"}, 404)

# ── 시작 ───────────────────────────────────────────────────────────────────────

server = HTTPServer(("127.0.0.1", args.port), Handler)
print(f"TIKKETONE_READY port={args.port}", flush=True)
server.serve_forever()
