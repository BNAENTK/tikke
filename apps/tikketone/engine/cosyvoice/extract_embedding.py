"""
CosyVoice 2 보이스 클로닝 — 참조 음성 추출 스크립트
Whisper로 자동 전사 (transcript 수동 입력 불필요)
stdout: base64 인코딩된 numpy 데이터 (audio + sample_rate + transcript + name)
"""
import argparse
import base64
import io
import sys
import numpy as np
import soundfile as sf

parser = argparse.ArgumentParser()
parser.add_argument("--audio", required=True)
parser.add_argument("--name", default="voice")
parser.add_argument("--transcript", default="")  # 제공 시 Whisper 건너뜀
args = parser.parse_args()

try:
    audio, sr = sf.read(args.audio)

    # 모노 변환
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    audio = audio.astype(np.float32)

    # 최대 30초
    max_samples = sr * 30
    if len(audio) > max_samples:
        audio = audio[:max_samples]

    # transcript — 제공됐으면 사용, 없으면 Whisper로 자동 전사
    transcript = args.transcript.strip()
    if not transcript:
        try:
            import whisper
            print("Whisper로 자동 전사 중...", file=sys.stderr, flush=True)
            model = whisper.load_model("base")
            result = model.transcribe(args.audio, language=None)
            transcript = result["text"].strip()
            print(f"전사 완료: {transcript[:50]}...", file=sys.stderr, flush=True)
        except ImportError:
            print("Whisper 없음 — transcript 빈 값으로 진행", file=sys.stderr, flush=True)
        except Exception as e:
            print(f"Whisper 오류: {e} — transcript 빈 값으로 진행", file=sys.stderr, flush=True)

    data = {"audio": audio, "sample_rate": sr, "transcript": transcript, "name": args.name}
    buf = io.BytesIO()
    np.save(buf, data)
    buf.seek(0)

    print(base64.b64encode(buf.read()).decode(), end="", flush=True)

except Exception as e:
    print(f"Error: {e}", file=sys.stderr)
    sys.exit(1)
