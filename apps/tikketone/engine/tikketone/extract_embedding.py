# Tikketone TTS 보이스 클로닝 — 참조 음성 추출
# Whisper 자동 전사 포함, numpy .bin 포맷 저장
import argparse, base64, io, sys
import numpy as np
import soundfile as sf

parser = argparse.ArgumentParser()
parser.add_argument("--audio", required=True)
parser.add_argument("--name", default="voice")
parser.add_argument("--transcript", default="")
parser.add_argument("--transcribe-only", action="store_true", help="Whisper 전사 결과만 stdout(JSON)으로 출력")
args = parser.parse_args()

# 전사 전용 모드 — .bin 생성 없이 텍스트만 반환
if args.transcribe_only:
    import json
    try:
        import whisper
        print("Whisper 전사 중...", file=sys.stderr, flush=True)
        model = whisper.load_model("base")
        result = model.transcribe(args.audio, language=None)
        text = result["text"].strip()
        print(json.dumps({"ok": True, "text": text}, ensure_ascii=False), end="", flush=True)
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False), end="", flush=True)
    sys.exit(0)

try:
    audio, sr = sf.read(args.audio)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    audio = audio.astype(np.float32)

    # 최대 30초
    if len(audio) > sr * 30:
        audio = audio[:sr * 30]

    transcript = args.transcript.strip()
    if not transcript:
        try:
            import whisper
            print("Whisper 전사 중...", file=sys.stderr, flush=True)
            model = whisper.load_model("base")
            result = model.transcribe(args.audio, language=None)
            transcript = result["text"].strip()
            print(f"전사: {transcript[:60]}", file=sys.stderr, flush=True)
        except Exception as e:
            print(f"Whisper 실패: {e}", file=sys.stderr, flush=True)

    data = {"audio": audio, "sample_rate": sr, "transcript": transcript, "name": args.name}
    buf = io.BytesIO()
    np.save(buf, data)
    buf.seek(0)
    print(base64.b64encode(buf.read()).decode(), end="", flush=True)

except Exception as e:
    print(f"Error: {e}", file=sys.stderr)
    sys.exit(1)
