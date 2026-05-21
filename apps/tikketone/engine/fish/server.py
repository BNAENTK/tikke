# Tikketone Fish Speech 1.5 엔진 서버 — 보이스 클로닝 TTS
import argparse
import base64
import io
import json
import os
import sys
import tempfile
import torch
import numpy as np
import soundfile as sf
from http.server import HTTPServer, BaseHTTPRequestHandler
from threading import Lock

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=18184)
parser.add_argument("--model-dir", type=str, default="C:/models/fish-speech-1.5")
args = parser.parse_args()

MODEL_DIR = args.model_dir

print("[Fish-Speech] GPU 확인 중...", flush=True)
device = "cuda" if torch.cuda.is_available() else "cpu"
if device == "cpu":
    print("[ERROR] CUDA GPU가 필요합니다.", file=sys.stderr, flush=True)
    sys.exit(1)

print(f"[Fish-Speech] GPU: {torch.cuda.get_device_name(0)}", flush=True)
print(f"[Fish-Speech] 모델 디렉토리: {MODEL_DIR}", flush=True)
print("[Fish-Speech] 모델 로딩 중...", flush=True)

try:
    from fish_speech.models.vqgan.inference import load_model as load_vqgan
    from fish_speech.models.text2semantic.inference import load_model as load_semantic

    vqgan = load_vqgan(MODEL_DIR, device=device)
    vqgan.eval()

    semantic_model, decode_one_token = load_semantic(
        MODEL_DIR, device=device, precision=torch.bfloat16
    )
    semantic_model.eval()

    print("[Fish-Speech] 모델 로드 완료", flush=True)

except ImportError as e:
    print(f"[ERROR] fish-speech 패키지 필요: pip install fish-speech — {e}", file=sys.stderr, flush=True)
    sys.exit(1)
except Exception as e:
    print(f"[ERROR] 모델 로드 실패: {e}", file=sys.stderr, flush=True)
    sys.exit(1)

# ── 보이스 상태 ────────────────────────────────────────────────────────────────

current_voice_id: str | None = None
current_prompt_tokens: torch.Tensor | None = None
voice_lock = Lock()
_tmp_dir = tempfile.mkdtemp(prefix="tikketone_fish_")

def load_voice(voice_id: str, embedding_path: str) -> dict:
    global current_voice_id, current_prompt_tokens
    try:
        data = np.load(embedding_path, allow_pickle=True).item()
        tokens = data.get("tokens")
        name = data.get("name", voice_id)
        if tokens is None:
            return {"ok": False, "error": "embedding 파일에 tokens 없음"}
        with voice_lock:
            current_voice_id = voice_id
            current_prompt_tokens = torch.tensor(tokens, dtype=torch.long).to(device)
        return {"ok": True, "name": name}
    except Exception as e:
        return {"ok": False, "error": str(e)}

def synthesize(text: str) -> dict:
    try:
        with voice_lock:
            prompt = current_prompt_tokens

        if prompt is None:
            return {"error": "목소리가 선택되지 않았습니다. 먼저 보이스를 선택하세요."}

        from fish_speech.models.text2semantic.inference import InferenceEngine, IterationConfig

        engine = InferenceEngine(
            model=semantic_model,
            decode_one_token=decode_one_token,
        )

        request = {
            "text": text,
            "prompt_tokens": prompt,
            "max_new_tokens": 2048,
            "temperature": 0.7,
            "top_p": 0.9,
            "repetition_penalty": 1.2,
        }

        codes = None
        for result in engine.inference(request):
            if result.action == "final":
                codes = result.codes
                break

        if codes is None:
            return {"error": "합성 실패: 코드 생성 오류"}

        with torch.no_grad():
            audio = vqgan.decode(codes.to(device))

        audio_np = audio.cpu().float().numpy().squeeze()
        sample_rate = 44100  # Fish Speech 기본 샘플레이트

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

# ── 시작 ───────────────────────────────────────────────────────────────────────

server = HTTPServer(("127.0.0.1", args.port), Handler)
print(f"TIKKETONE_READY port={args.port}", flush=True)
server.serve_forever()
