# Tikketone TTS 엔진 서버 - 보이스 클로닝 TTS
import argparse, base64, io, json, os, re, sys, time
from socketserver import ThreadingMixIn
import numpy as np
import soundfile as sf
import torch
from http.server import HTTPServer, BaseHTTPRequestHandler
from threading import Lock

# ── CUDA 최적화 플래그 ─────────────────────────────────────────────────────────
# Ampere(RTX 30xx/40xx) TF32 - bfloat16 연산 ~15% 빠름
torch.backends.cuda.matmul.allow_tf32 = True
torch.backends.cudnn.allow_tf32 = True
# Flash Attention / Memory-efficient attention 활성화 - ~10% 빠름
torch.backends.cuda.enable_flash_sdp(True)
torch.backends.cuda.enable_mem_efficient_sdp(True)
# cuDNN 벤치마크 - 고정 입력 크기에서 최적 알고리즘 자동 선택
torch.backends.cudnn.benchmark = True

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=18184)
parser.add_argument("--engine", type=str, default="tikketone")
parser.add_argument("--model-dir", type=str, default="C:/models/tikketone-base")
args = parser.parse_args()

MODEL_DIR = args.model_dir

print(f"[Tikketone-TTS] 모델 로딩: {MODEL_DIR}", flush=True)

try:
    from qwen_tts import Qwen3TTSModel

    tts = Qwen3TTSModel.from_pretrained(
        MODEL_DIR,
        device_map="cuda:0",
        dtype=torch.bfloat16,
    )

    # torch.compile - reduce-overhead 모드, fullgraph 시도
    try:
        if hasattr(tts, "model"):
            tts.model = torch.compile(
                tts.model,
                mode="reduce-overhead",
                fullgraph=True,
            )
            print("[Tikketone-TTS] torch.compile(fullgraph=True) 적용됨", flush=True)
    except Exception:
        # fullgraph 실패 시 fallback
        try:
            if hasattr(tts, "model"):
                tts.model = torch.compile(tts.model, mode="reduce-overhead")
                print("[Tikketone-TTS] torch.compile(reduce-overhead) 적용됨", flush=True)
        except Exception as ce:
            print(f"[Tikketone-TTS] torch.compile 스킵 ({ce})", flush=True)

    print("[Tikketone-TTS] 모델 로드 완료", flush=True)

except ImportError as e:
    print(f"[ERROR] qwen-tts 설치 필요: pip install qwen-tts - {e}", file=sys.stderr, flush=True)
    sys.exit(1)
except Exception as e:
    print(f"[ERROR] 모델 로드 실패: {e}", file=sys.stderr, flush=True)
    sys.exit(1)

# ── 보이스 상태 ────────────────────────────────────────────────────────────────

current_voice_id: str | None = None
current_voice_prompt = None
current_voice_name: str = "unknown"
voice_lock = Lock()
warmup_done = False  # 첫 load_voice 후 워밍업 실행 여부

def load_voice(voice_id: str, embedding_path: str) -> dict:
    global current_voice_id, current_voice_prompt, current_voice_name, warmup_done
    try:
        ext = os.path.splitext(embedding_path)[1].lower()

        if ext in (".wav", ".mp3", ".flac", ".ogg", ".m4a"):
            # 오디오 파일 직접 읽기
            audio, sr = sf.read(embedding_path, dtype="float32")
            if audio.ndim > 1:
                audio = audio.mean(axis=1)  # 스테레오 → 모노
            transcript = ""
            # 같은 이름 .lab 파일에 텍스트가 있으면 사용
            lab_path = os.path.splitext(embedding_path)[0] + ".lab"
            if os.path.exists(lab_path):
                with open(lab_path, encoding="utf-8") as f:
                    transcript = f.read().strip()
            name = os.path.splitext(os.path.basename(embedding_path))[0]
        elif ext == ".npy":
            data = np.load(embedding_path, allow_pickle=True).item()
            audio = data.get("audio")
            sr = int(data.get("sample_rate", 16000))
            transcript = str(data.get("transcript", ""))
            name = str(data.get("name", voice_id))
            if audio is None:
                return {"ok": False, "error": "embedding 파일에 audio 없음"}
            audio = audio.astype(np.float32)
        else:
            return {"ok": False, "error": f"지원하지 않는 파일 형식: {ext}"}

        ref_audio = (audio, sr)

        if transcript:
            items = tts.create_voice_clone_prompt(
                ref_audio=ref_audio,
                ref_text=transcript,
                x_vector_only_mode=False,
            )
        else:
            items = tts.create_voice_clone_prompt(
                ref_audio=ref_audio,
                x_vector_only_mode=True,
            )

        with voice_lock:
            current_voice_id = voice_id
            current_voice_prompt = items
            current_voice_name = name

        # 첫 load_voice 후 백그라운드에서 워밍업 (torch.compile 그래프 컴파일)
        # 블로킹 방지 - HTTP 응답 먼저 반환 후 워밍업 진행
        if not warmup_done:
            warmup_done = True
            import threading
            threading.Thread(target=_warmup_synthesis, daemon=True).start()

        return {"ok": True, "name": name}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def _warmup_synthesis() -> None:
    """첫 load_voice 후 실제 합성 경로 워밍업 - torch.compile 그래프 초기화."""
    print("[Tikketone-TTS] 합성 경로 워밍업 중...", flush=True)
    try:
        with voice_lock:
            prompt = current_voice_prompt
        if prompt is None:
            return
        with torch.inference_mode():
            try:
                tts.generate_voice_clone(
                    text="안녕",
                    language="Auto",
                    voice_clone_prompt=prompt,
                    speed=1.0,
                )
            except TypeError:
                tts.generate_voice_clone(
                    text="안녕",
                    language="Auto",
                    voice_clone_prompt=prompt,
                )
        print("[Tikketone-TTS] 워밍업 완료", flush=True)
    except Exception as e:
        print(f"[Tikketone-TTS] 워밍업 스킵 ({e})", flush=True)


# ── 문장 분리 ──────────────────────────────────────────────────────────────────

_SENT_RE = re.compile(r"(?<=[.!?。！？])\s+|(?<=[.!?。！？])$")

def split_sentences(text: str, min_len: int = 8) -> list[str]:
    """한국어/영어 문장 분리. 너무 짧은 조각은 다음 문장에 병합."""
    parts = _SENT_RE.split(text.strip())
    result: list[str] = []
    buf = ""
    for p in parts:
        p = p.strip()
        if not p:
            continue
        if buf:
            buf += " " + p
        else:
            buf = p
        if len(buf) >= min_len:
            result.append(buf)
            buf = ""
    if buf:
        result.append(buf)
    return result or [text.strip()]


# ── 핵심 합성 함수 ─────────────────────────────────────────────────────────────

def _synthesize_text(text: str, prompt, speed: float) -> tuple[np.ndarray, int]:
    """단일 텍스트 → (audio_np, sample_rate). torch.inference_mode 적용."""
    with torch.inference_mode():
        try:
            wavs, sample_rate = tts.generate_voice_clone(
                text=text,
                language="Auto",
                voice_clone_prompt=prompt,
                speed=speed,
            )
        except TypeError:
            wavs, sample_rate = tts.generate_voice_clone(
                text=text,
                language="Auto",
                voice_clone_prompt=prompt,
            )
    if not wavs:
        raise RuntimeError("합성 실패: 오디오 생성되지 않음")
    return wavs[0].astype(np.float32), sample_rate


def synthesize(text: str, fmt: str = "wav", speed: float = 1.0) -> dict:
    try:
        with voice_lock:
            prompt = current_voice_prompt

        if prompt is None:
            return {"error": "목소리가 선택되지 않았습니다. 보이스를 먼저 선택하세요."}

        speed = max(0.5, min(2.0, float(speed)))
        t0 = time.monotonic()

        audio_np, sample_rate = _synthesize_text(text, prompt, speed)

        elapsed = time.monotonic() - t0
        duration = len(audio_np) / sample_rate
        rtf = elapsed / max(duration, 0.001)
        print(
            f"[Tikketone-TTS] 합성 완료 - {duration:.2f}s 오디오, "
            f"{elapsed:.2f}s 소요, RTF={rtf:.2f}",
            flush=True,
        )

        buf = io.BytesIO()
        if fmt == "mp3":
            try:
                from pydub import AudioSegment
                wav_buf = io.BytesIO()
                sf.write(wav_buf, audio_np, sample_rate, format="WAV")
                wav_buf.seek(0)
                seg = AudioSegment.from_wav(wav_buf)
                seg.export(buf, format="mp3", bitrate="192k")
                mime = "audio/mpeg"
            except Exception:
                sf.write(buf, audio_np, sample_rate, format="WAV")
                fmt = "wav"
                mime = "audio/wav"
        else:
            sf.write(buf, audio_np, sample_rate, format="WAV")
            mime = "audio/wav"

        buf.seek(0)
        audio_b64 = base64.b64encode(buf.read()).decode()

        return {
            "audioBase64": audio_b64,
            "duration": duration,
            "sampleRate": sample_rate,
            "format": fmt,
            "mimeType": mime,
            "rtf": rtf,
        }
    except Exception as e:
        return {"error": str(e)}


def synthesize_stream(text: str, speed: float = 1.0):
    """
    문장 단위 스트리밍 합성. generator → (sentence, audio_b64, sample_rate, is_last) yield.
    SSE 엔드포인트에서 사용.
    """
    with voice_lock:
        prompt = current_voice_prompt

    if prompt is None:
        yield None, None, None, True
        return

    speed = max(0.5, min(2.0, float(speed)))
    sentences = split_sentences(text)
    total = len(sentences)

    for i, sent in enumerate(sentences):
        is_last = (i == total - 1)
        try:
            t0 = time.monotonic()
            audio_np, sample_rate = _synthesize_text(sent, prompt, speed)
            elapsed = time.monotonic() - t0
            duration = len(audio_np) / sample_rate
            rtf = elapsed / max(duration, 0.001)
            print(
                f"[Tikketone-TTS] 청크 {i+1}/{total} - "
                f"{duration:.2f}s 오디오, {elapsed:.2f}s 소요, RTF={rtf:.2f}",
                flush=True,
            )
            buf = io.BytesIO()
            sf.write(buf, audio_np, sample_rate, format="WAV")
            buf.seek(0)
            audio_b64 = base64.b64encode(buf.read()).decode()
            yield sent, audio_b64, sample_rate, is_last
        except Exception as e:
            print(f"[Tikketone-TTS] 청크 {i+1} 실패: {e}", flush=True)
            yield sent, None, None, is_last


# ── HTTP 서버 (멀티스레드) ─────────────────────────────────────────────────────

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args): pass

    def send_json(self, data: dict, code: int = 200):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", 0))
        return json.loads(self.rfile.read(length)) if length > 0 else {}

    def do_GET(self):
        if self.path == "/health":
            self.send_json({"ok": True, "engine": "tikketone"})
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
            speed = body.get("speed", 1.0)
            self.send_json(synthesize(text, fmt, speed))

        elif self.path == "/synthesize_stream":
            # SSE - 문장별 청크를 순서대로 전송
            text = body.get("text", "").strip()
            if not text:
                self.send_json({"error": "text required"}, 400)
                return
            speed = float(body.get("speed", 1.0))

            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()

            try:
                with voice_lock:
                    has_voice = current_voice_prompt is not None

                if not has_voice:
                    payload = json.dumps({"error": "목소리가 선택되지 않았습니다."}, ensure_ascii=False)
                    self.wfile.write(f"data: {payload}\n\n".encode())
                    self.wfile.flush()
                    return

                for sent, audio_b64, sample_rate, is_last in synthesize_stream(text, speed):
                    if audio_b64 is None:
                        payload = json.dumps(
                            {"error": f"청크 합성 실패: {sent}", "done": is_last},
                            ensure_ascii=False,
                        )
                    else:
                        payload = json.dumps(
                            {
                                "sentence": sent,
                                "audioBase64": audio_b64,
                                "sampleRate": sample_rate,
                                "done": is_last,
                            },
                            ensure_ascii=False,
                        )
                    self.wfile.write(f"data: {payload}\n\n".encode())
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                pass  # 클라이언트 연결 끊김

        else:
            self.send_json({"error": "not found"}, 404)


class ThreadedHTTPServer(ThreadingMixIn, HTTPServer):
    daemon_threads = True


# ── 시작 ───────────────────────────────────────────────────────────────────────

server = ThreadedHTTPServer(("127.0.0.1", args.port), Handler)
print(f"TIKKETONE_READY port={args.port}", flush=True)
server.serve_forever()
