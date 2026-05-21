# Tikketone Qwen3-TTS Base 엔진 서버 — 보이스 클로닝 TTS
import argparse, base64, io, json, os, sys, tempfile
import numpy as np
import soundfile as sf
import torch
from http.server import HTTPServer, BaseHTTPRequestHandler
from threading import Lock

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=18184)
parser.add_argument("--engine", type=str, default="qwen3")
parser.add_argument("--model-dir", type=str, default="C:/models/qwen3-base")
args = parser.parse_args()

MODEL_DIR = args.model_dir

print(f"[Qwen3-TTS] 모델 로딩: {MODEL_DIR}", flush=True)

try:
    from qwen_tts import Qwen3TTSModel

    tts = Qwen3TTSModel.from_pretrained(
        MODEL_DIR,
        device_map="cuda:0",
        dtype=torch.bfloat16,
    )
    print("[Qwen3-TTS] 모델 로드 완료", flush=True)

except ImportError as e:
    print(f"[ERROR] qwen-tts 설치 필요: pip install qwen-tts — {e}", file=sys.stderr, flush=True)
    sys.exit(1)
except Exception as e:
    print(f"[ERROR] 모델 로드 실패: {e}", file=sys.stderr, flush=True)
    sys.exit(1)

# ── 보이스 상태 ────────────────────────────────────────────────────────────────

current_voice_id: str | None = None
current_voice_prompt = None   # VoiceClonePromptItem list
current_voice_name: str = "unknown"
voice_lock = Lock()

def load_voice(voice_id: str, embedding_path: str) -> dict:
    global current_voice_id, current_voice_prompt, current_voice_name
    try:
        data = np.load(embedding_path, allow_pickle=True).item()
        audio = data.get("audio")
        sr = int(data.get("sample_rate", 16000))
        transcript = str(data.get("transcript", ""))
        name = str(data.get("name", voice_id))

        if audio is None:
            return {"ok": False, "error": "embedding 파일에 audio 없음"}

        audio = audio.astype(np.float32)

        # VoiceClonePromptItem 생성 (메모리 캐시)
        ref_audio = (audio, sr)
        if transcript:
            items = tts.create_voice_clone_prompt(
                ref_audio=ref_audio,
                ref_text=transcript,
                x_vector_only_mode=False,
            )
        else:
            # transcript 없으면 x-vector 모드 (품질 저하 있음)
            items = tts.create_voice_clone_prompt(
                ref_audio=ref_audio,
                x_vector_only_mode=True,
            )

        with voice_lock:
            current_voice_id = voice_id
            current_voice_prompt = items
            current_voice_name = name

        return {"ok": True, "name": name}
    except Exception as e:
        return {"ok": False, "error": str(e)}

def synthesize(text: str, fmt: str = "wav") -> dict:
    try:
        with voice_lock:
            prompt = current_voice_prompt

        if prompt is None:
            return {"error": "목소리가 선택되지 않았습니다. 보이스를 먼저 선택하세요."}

        wavs, sample_rate = tts.generate_voice_clone(
            text=text,
            language="Auto",
            voice_clone_prompt=prompt,
        )

        if not wavs:
            return {"error": "합성 실패: 오디오 생성되지 않음"}

        audio_np = wavs[0].astype(np.float32)

        buf = io.BytesIO()
        if fmt == "mp3":
            # WAV → MP3 변환
            try:
                from pydub import AudioSegment
                wav_buf = io.BytesIO()
                sf.write(wav_buf, audio_np, sample_rate, format="WAV")
                wav_buf.seek(0)
                seg = AudioSegment.from_wav(wav_buf)
                seg.export(buf, format="mp3", bitrate="192k")
                mime = "audio/mpeg"
            except Exception:
                # pydub/ffmpeg 없으면 WAV로 폴백
                sf.write(buf, audio_np, sample_rate, format="WAV")
                fmt = "wav"
                mime = "audio/wav"
        else:
            sf.write(buf, audio_np, sample_rate, format="WAV")
            mime = "audio/wav"

        buf.seek(0)
        audio_b64 = base64.b64encode(buf.read()).decode()
        duration = len(audio_np) / sample_rate

        return {
            "audioBase64": audio_b64,
            "duration": duration,
            "sampleRate": sample_rate,
            "format": fmt,
            "mimeType": mime,
        }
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
            self.send_json(load_voice(body.get("voice_id", ""), body.get("embedding_path", "")))
        elif self.path == "/synthesize":
            text = body.get("text", "").strip()
            if not text:
                self.send_json({"error": "text required"}, 400)
                return
            fmt = body.get("format", "wav").lower()
            self.send_json(synthesize(text, fmt))
        else:
            self.send_json({"error": "not found"}, 404)

# ── 시작 ───────────────────────────────────────────────────────────────────────

server = HTTPServer(("127.0.0.1", args.port), Handler)
print(f"TIKKETONE_READY port={args.port}", flush=True)
server.serve_forever()
