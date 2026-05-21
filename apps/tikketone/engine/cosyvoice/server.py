# Tikketone CosyVoice 2 엔진 서버 — 한국어 특화 보이스 클로닝 TTS
import argparse
import base64
import io
import json
import os
import sys
import tempfile
import numpy as np
import soundfile as sf
import torch
from http.server import HTTPServer, BaseHTTPRequestHandler
from threading import Lock

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=18184)
parser.add_argument("--engine", type=str, default="cosyvoice")
parser.add_argument("--model-dir", type=str, default="C:/models/cosyvoice2-0.5b")
args = parser.parse_args()

MODEL_DIR = args.model_dir
SAMPLE_RATE = 24000
REF_SAMPLE_RATE = 16000

print("[CosyVoice2] 모델 로딩 중...", flush=True)

try:
    sys.path.insert(0, MODEL_DIR)
    from cosyvoice.cli.cosyvoice import CosyVoice2
    from cosyvoice.utils.file_utils import load_wav

    cosyvoice = CosyVoice2(MODEL_DIR, load_jit=False, load_trt=False, fp16=False)
    print("[CosyVoice2] 모델 로드 완료", flush=True)

except ImportError as e:
    print(f"[ERROR] cosyvoice 패키지 필요: {e}", file=sys.stderr, flush=True)
    print("[ERROR] requirements.txt 참고하여 설치하세요.", file=sys.stderr, flush=True)
    sys.exit(1)
except Exception as e:
    print(f"[ERROR] 모델 로드 실패: {e}", file=sys.stderr, flush=True)
    sys.exit(1)

# ── 보이스 상태 ────────────────────────────────────────────────────────────────

current_voice_id: str | None = None
current_ref_audio: np.ndarray | None = None
current_transcript: str = ""
current_voice_name: str = "unknown"
voice_lock = Lock()

def load_voice(voice_id: str, embedding_path: str) -> dict:
    global current_voice_id, current_ref_audio, current_transcript, current_voice_name
    try:
        data = np.load(embedding_path, allow_pickle=True).item()
        audio = data.get("audio")
        sr = int(data.get("sample_rate", REF_SAMPLE_RATE))
        transcript = str(data.get("transcript", ""))
        name = str(data.get("name", voice_id))

        if audio is None:
            return {"ok": False, "error": "embedding 파일에 audio 없음"}

        # 16kHz로 리샘플
        if sr != REF_SAMPLE_RATE:
            import torchaudio
            audio_t = torch.tensor(audio).unsqueeze(0)
            audio_t = torchaudio.functional.resample(audio_t, sr, REF_SAMPLE_RATE)
            audio = audio_t.squeeze().numpy()

        with voice_lock:
            current_voice_id = voice_id
            current_ref_audio = audio.astype(np.float32)
            current_transcript = transcript
            current_voice_name = name

        return {"ok": True, "name": name}
    except Exception as e:
        return {"ok": False, "error": str(e)}

def synthesize(text: str) -> dict:
    try:
        with voice_lock:
            ref_audio = current_ref_audio
            transcript = current_transcript

        if ref_audio is None:
            return {"error": "목소리가 선택되지 않았습니다. 보이스를 먼저 선택하세요."}

        ref_tensor = torch.tensor(ref_audio).unsqueeze(0)

        segments = []
        for result in cosyvoice.inference_zero_shot(
            tts_text=text,
            prompt_text=transcript,
            prompt_speech_16k=ref_tensor,
            stream=False,
        ):
            audio_chunk = result["tts_speech"]
            if isinstance(audio_chunk, torch.Tensor):
                segments.append(audio_chunk.squeeze().cpu().numpy())

        if not segments:
            return {"error": "합성 실패: 오디오 생성되지 않음"}

        audio_np = np.concatenate(segments, axis=0).astype(np.float32)
        duration = len(audio_np) / SAMPLE_RATE

        buf = io.BytesIO()
        sf.write(buf, audio_np, SAMPLE_RATE, format="WAV")
        buf.seek(0)
        audio_b64 = base64.b64encode(buf.read()).decode()

        return {"audioBase64": audio_b64, "duration": duration, "sampleRate": SAMPLE_RATE}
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
            self.send_json({"ok": True, "engine": "cosyvoice"})
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        body = self.read_json()
        if self.path == "/load_voice":
            self.send_json(load_voice(body.get("voice_id", ""), body.get("embedding_path", "")))
        elif self.path == "/synthesize":
            text = body.get("text", "").strip()
            if not text:
                self.send_json({"error": "text required"}, 400)
                return
            self.send_json(synthesize(text))
        else:
            self.send_json({"error": "not found"}, 404)

# ── 시작 ───────────────────────────────────────────────────────────────────────

server = HTTPServer(("127.0.0.1", args.port), Handler)
print(f"TIKKETONE_READY port={args.port}", flush=True)
server.serve_forever()
