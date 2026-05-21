# Tikketone Fish Speech 엔진 서버
import argparse
import base64
import io
import json
import os
import sys
import torch
from http.server import HTTPServer, BaseHTTPRequestHandler
from threading import Lock

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=18184)
parser.add_argument("--engine", type=str, default="fish")
args = parser.parse_args()

print("[Fish-Speech] GPU 확인 중...", flush=True)
device = "cuda" if torch.cuda.is_available() else "cpu"
if device == "cpu":
    print("[ERROR] CUDA GPU가 필요합니다.", file=sys.stderr, flush=True)
    sys.exit(1)

print(f"[Fish-Speech] GPU: {torch.cuda.get_device_name(0)}", flush=True)
print("[Fish-Speech] 모델 로딩 중...", flush=True)

try:
    from fish_speech.models.text2semantic.inference import load_model as load_semantic
    from fish_speech.models.vqgan.inference import load_model as load_vqgan
    from fish_speech.inference import generate_tts

    MODEL_DIR = os.path.join(os.path.dirname(__file__), "models", "fish-speech-1.5")
    semantic_model = load_semantic(MODEL_DIR, device=device, precision=torch.bfloat16)
    vqgan_model = load_vqgan(MODEL_DIR, device=device)
    print("[Fish-Speech] 모델 로드 완료", flush=True)
except ImportError:
    print("[ERROR] fish_speech 패키지 필요: pip install fish-speech", file=sys.stderr, flush=True)
    sys.exit(1)
except Exception as e:
    print(f"[ERROR] 모델 로드 실패: {e}", file=sys.stderr, flush=True)
    sys.exit(1)

current_voice_id: str | None = None
current_prompt_tokens = None
voice_lock = Lock()

def load_voice(voice_id: str, embedding_path: str) -> dict:
    global current_voice_id, current_prompt_tokens
    try:
        import numpy as np
        data = np.load(embedding_path, allow_pickle=True).item()
        tokens = torch.tensor(data["tokens"], dtype=torch.long).to(device)
        with voice_lock:
            current_voice_id = voice_id
            current_prompt_tokens = tokens
        return {"ok": True, "name": data.get("name", voice_id)}
    except Exception as e:
        return {"ok": False, "error": str(e)}

def synthesize(text: str) -> dict:
    try:
        with voice_lock:
            prompt = current_prompt_tokens

        if prompt is None:
            return {"error": "목소리가 선택되지 않았습니다"}

        with torch.no_grad():
            audio, sr = generate_tts(
                text=text,
                semantic_model=semantic_model,
                vqgan_model=vqgan_model,
                prompt_tokens=prompt,
                device=device,
            )

        import soundfile as sf
        buf = io.BytesIO()
        sf.write(buf, audio.cpu().numpy(), sr, format="WAV")
        buf.seek(0)
        audio_b64 = base64.b64encode(buf.read()).decode()

        return {"audioBase64": audio_b64, "duration": len(audio) / sr, "sampleRate": sr}
    except Exception as e:
        return {"error": str(e)}

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args): pass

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
            self.send_json({"ok": True, "engine": "fish"})
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        body = self.read_json()

        if self.path == "/load_voice":
            result = load_voice(body.get("voice_id", ""), body.get("embedding_path", ""))
            self.send_json(result)

        elif self.path == "/synthesize":
            text = body.get("text", "")
            if not text.strip():
                self.send_json({"error": "text required"}, 400)
                return
            self.send_json(synthesize(text))

        else:
            self.send_json({"error": "not found"}, 404)

server = HTTPServer(("127.0.0.1", args.port), Handler)
print(f"TIKKETONE_READY port={args.port}", flush=True)
server.serve_forever()
