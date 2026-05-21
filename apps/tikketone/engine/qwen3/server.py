# Tikketone Qwen3-TTS 엔진 서버 — 로컬 HTTP 추론 서버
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
parser.add_argument("--engine", type=str, default="qwen3")
parser.add_argument("--model-dir", type=str, default="C:/models/qwen3-tts")
args = parser.parse_args()

print("[Qwen3-TTS] GPU 확인 중...", flush=True)
device = "cuda" if torch.cuda.is_available() else "cpu"
if device == "cpu":
    print("[ERROR] CUDA GPU가 필요합니다.", file=sys.stderr, flush=True)
    sys.exit(1)

print(f"[Qwen3-TTS] GPU: {torch.cuda.get_device_name(0)}", flush=True)
print("[Qwen3-TTS] 모델 로딩 중...", flush=True)

try:
    from transformers import Qwen3TtsForConditionalGeneration, AutoTokenizer
    MODEL_ID = args.model_dir
    tokenizer = AutoTokenizer.from_pretrained(MODEL_ID)
    model = Qwen3TtsForConditionalGeneration.from_pretrained(
        MODEL_ID,
        torch_dtype=torch.bfloat16,
        device_map="auto",
    )
    model.eval()
    print("[Qwen3-TTS] 모델 로드 완료", flush=True)
except ImportError as e:
    print(f"[ERROR] 패키지 필요: pip install transformers>=4.52.0 — {e}", file=sys.stderr, flush=True)
    sys.exit(1)

# ── 보이스 상태 ────────────────────────────────────────────────────────────────

current_voice_id: str | None = None
current_ref_audio: np.ndarray | None = None
current_ref_sr: int = 24000
voice_lock = Lock()
_tmp_dir = tempfile.mkdtemp(prefix="tikketone_")

def load_voice(voice_id: str, embedding_path: str) -> dict:
    global current_voice_id, current_ref_audio, current_ref_sr
    try:
        data = np.load(embedding_path, allow_pickle=True).item()
        audio = data.get("audio")
        sr = int(data.get("sample_rate", 24000))
        name = data.get("name", voice_id)
        if audio is None:
            return {"ok": False, "error": "embedding 파일에 audio 없음"}
        with voice_lock:
            current_voice_id = voice_id
            current_ref_audio = audio.astype(np.float32)
            current_ref_sr = sr
        return {"ok": True, "name": name}
    except Exception as e:
        return {"ok": False, "error": str(e)}

def synthesize(text: str) -> dict:
    try:
        with voice_lock:
            ref_audio = current_ref_audio
            ref_sr = current_ref_sr

        inputs = tokenizer(text=text, return_tensors="pt").to(device)

        gen_kwargs: dict = {"max_new_tokens": 4096, "do_sample": True, "temperature": 0.7}

        # 참조 음성이 있으면 보이스 클로닝
        if ref_audio is not None:
            tmp_path = os.path.join(_tmp_dir, "ref.wav")
            sf.write(tmp_path, ref_audio, ref_sr)
            try:
                from transformers import AutoFeatureExtractor
                feat_extractor = AutoFeatureExtractor.from_pretrained(MODEL_ID)
                audio_inputs = feat_extractor(
                    audios=[ref_audio], sampling_rate=ref_sr, return_tensors="pt"
                ).to(device)
                gen_kwargs.update(audio_inputs)
            except Exception:
                pass  # 참조 음성 실패 시 기본 TTS로 진행

        with torch.no_grad():
            output = model.generate(**inputs, **gen_kwargs)

        # Qwen3-TTS: generate() → 오디오 텐서 직접 반환
        if hasattr(output, "waveform"):
            audio_np = output.waveform[0].cpu().float().numpy()
            sample_rate = 24000
        elif isinstance(output, torch.Tensor):
            audio_np = output[0].cpu().float().numpy().squeeze()
            sample_rate = 24000
        else:
            # token ids → 오디오 디코딩 (모델 버전 따라 다를 수 있음)
            audio_np = output[0].cpu().float().numpy().squeeze()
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
            self.send_json({"ok": True, "engine": "qwen3"})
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
