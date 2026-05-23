# 로컬 TTS 서버 테스트 스크립트
"""
사용:
    python scripts/test_tts_request.py
    python scripts/test_tts_request.py --text "안녕하세요" --voice male --speed 1.2
"""
import argparse
import json
import os
import sys
import time
import urllib.request

BASE_URL = os.getenv("TTS_SERVER_URL", "http://127.0.0.1:18186")


def check_health():
    print("[1] 서버 상태 확인...")
    try:
        with urllib.request.urlopen(f"{BASE_URL}/health", timeout=5) as r:
            data = json.loads(r.read())
            print(f"    ok={data.get('ok')}  model_loaded={data.get('model_loaded')}")
            print(f"    model={data.get('model_name')}  device={data.get('device')}")
            return data.get("model_loaded", False)
    except Exception as e:
        print(f"    ERROR: {e}")
        print("    서버가 실행 중인지 확인하세요: python run_tts_server.py")
        return False


def list_voices():
    print("\n[2] 사용 가능한 목소리...")
    try:
        with urllib.request.urlopen(f"{BASE_URL}/voices", timeout=5) as r:
            data = json.loads(r.read())
            for v in data.get("voices", []):
                print(f"    {v['voice_id']:15s} | {v['display_name']:20s} | {v['type']:7s} | {v.get('speaker_name','')}")
    except Exception as e:
        print(f"    ERROR: {e}")


def request_tts(text: str, voice_id: str, speed: float, output_format: str):
    print(f"\n[3] TTS 요청...")
    print(f"    text:   {text[:60]}")
    print(f"    voice:  {voice_id}")
    print(f"    speed:  {speed}")
    print(f"    format: {output_format}")

    payload = json.dumps({
        "text": text,
        "voice_id": voice_id,
        "speed": speed,
        "output_format": output_format,
    }).encode()

    req = urllib.request.Request(
        f"{BASE_URL}/tts",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    t0 = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            data = json.loads(r.read())
    except urllib.error.HTTPError as e:
        body = e.read().decode()
        print(f"    HTTP {e.code}: {body}")
        return
    except Exception as e:
        print(f"    ERROR: {e}")
        return

    elapsed = time.monotonic() - t0

    if data.get("success"):
        print(f"\n    ✅ 성공!")
        print(f"    파일 경로:  {data.get('audio_path')}")
        print(f"    오디오 길이: {data.get('duration', 0):.2f}초")
        print(f"    캐시 사용:  {data.get('cached')}")
        print(f"    요청 소요:  {elapsed:.2f}초")

        path = data.get("audio_path", "")
        if path and os.path.exists(path):
            size_kb = os.path.getsize(path) / 1024
            print(f"    파일 크기:  {size_kb:.1f} KB")
            print(f"\n    파일이 outputs/tts/ 에 저장되었습니다.")
        else:
            print(f"\n    ⚠️  파일 경로가 반환됐지만 존재하지 않습니다: {path}")
    else:
        print(f"\n    ❌ 실패: {data.get('error')}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--text", default="안녕하세요! TikTok 라이브 방송에 오신 걸 환영합니다.")
    parser.add_argument("--voice", default="default")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--format", default="wav", dest="output_format")
    parser.add_argument("--url", default=BASE_URL)
    args = parser.parse_args()

    BASE_URL = args.url

    ok = check_health()
    if not ok:
        print("\n모델이 아직 로딩 중이거나 서버가 시작되지 않았습니다.")
        sys.exit(1)

    list_voices()
    request_tts(args.text, args.voice, args.speed, args.output_format)
