# Tikketone Fish Speech 2.0 엔진 서버 — 보이스 클로닝 TTS
import argparse
import base64
import io
import json
import os
import sys
import numpy as np
import soundfile as sf
import torch
from http.server import HTTPServer, BaseHTTPRequestHandler
from threading import Lock

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=18184)
parser.add_argument("--engine", type=str, default="fish")
parser.add_argument("--model-dir", type=str, default="C:/models/fish-speech-1.5")
args = parser.parse_args()

MODEL_DIR = args.model_dir
CODEC_PATH = os.path.join(MODEL_DIR, "firefly-gan-vq-fsq-8x1024-21hz-generator.pth")

print("[Fish-Speech] GPU 확인 중...", flush=True)
device = "cuda" if torch.cuda.is_available() else "cpu"
if device == "cpu":
    print("[ERROR] CUDA GPU가 필요합니다.", file=sys.stderr, flush=True)
    sys.exit(1)

print(f"[Fish-Speech] GPU: {torch.cuda.get_device_name(0)}", flush=True)
print(f"[Fish-Speech] 모델 경로: {MODEL_DIR}", flush=True)

try:
    from fish_speech.models.text2semantic.inference import (
        launch_thread_safe_queue,
        load_codec_model,
    )
    from fish_speech.inference_engine import TTSInferenceEngine
    from fish_speech.utils.schema import ServeTTSRequest, ServeReferenceAudio

    print("[Fish-Speech] 코덱 모델 로딩...", flush=True)
    codec = load_codec_model(CODEC_PATH, device=device, precision=torch.bfloat16)

    print("[Fish-Speech] 언어 모델 로딩 (백그라운드 스레드)...", flush=True)
    llama_queue = launch_thread_safe_queue(
        checkpoint_path=MODEL_DIR,
        device=device,
        precision=torch.bfloat16,
        compile=False,
    )

    engine = TTSInferenceEngine(
        llama_queue=llama_queue,
        decoder_model=codec,
        precision=torch.bfloat16,
        compile=False,
    )

    print("[Fish-Speech] 모델 로드 완료", flush=True)

except ImportError as e:
    print(f"[ERROR] 패키지 누락: {e}", file=sys.stderr, flush=True)
    print("[ERROR] py -m pip install loguru torchaudio hydra-core omegaconf pydantic", file=sys.stderr, flush=True)
    sys.exit(1)
except Exception as e:
    print(f"[ERROR] 모델 로드 실패: {e}", file=sys.stderr, flush=True)
    sys.exit(1)

# ── 보이스 상태 ────────────────────────────────────────────────────────────────

current_voice_id: str | None = None
current_voice_wav_bytes: bytes | None = None
current_voice_name: str = "unknown"
voice_lock = Lock()

def load_voice(voice_id: str, embedding_path: str) -> dict:
    global current_voice_id, current_voice_wav_bytes, current_voice_name
    try:
        data = np.load(embedding_path, allow_pickle=True).item()
        audio = data.get("audio")
        sr = int(data.get("sample_rate", 44100))
        name = data.get("name", voice_id)

        if audio is None:
            return {"ok": False, "error": "embedding 파일에 audio 없음"}

        buf = io.BytesIO()
        sf.write(buf, audio.astype(np.float32), sr, format="WAV")
        wav_bytes = buf.getvalue()

        with voice_lock:
            current_voice_id = voice_id
            current_voice_wav_bytes = wav_bytes
            current_voice_name = name

        return {"ok": True, "name": name}
    except Exception as e:
        return {"ok": False, "error": str(e)}

def synthesize(text: str) -> dict:
    try:
        with voice_lock:
            wav_bytes = current_voice_wav_bytes

        if wav_bytes is None:
            return {"error": "목소리가 선택되지 않았습니다. 먼저 보이스를 선택하세요."}

        request = ServeTTSRequest(
            text=text,
            references=[ServeReferenceAudio(audio=wav_bytes, text="")],
            max_new_tokens=1024,
            temperature=0.8,
            top_p=0.8,
            repetition_penalty=1.1,
            streaming=False,
        )

        audio_np = None
        sample_rate = 44100

        for result in engine.inference(request):
            if result.code == "final":
                sample_rate, audio_np = result.audio
                break
            elif result.code == "error":
                raise result.error

        if audio_np is None:
            return {"error": "합성 실패: 오디오 생성되지 않음"}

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
