# Qwen3-TTS 서버 진입점 - 환경변수 로드 후 uvicorn 실행
"""
사용:
    python run_tts_server.py
    python run_tts_server.py --port 18186 --reload
"""
import argparse
import os
import sys
import threading

# ── 부모 프로세스 watchdog ─────────────────────────────────────────────────────
# Electron 메인이 비정상 종료 (크래시/강제 kill) 시 자식 고아 → port 점유 좀비.
# 두 가지 방어:
#   1) stdin EOF 감지 — 부모 pipe 닫히면 OS가 EOF 발생 → 자살
#   2) 부모 PID 폴링 — TIKKE_PARENT_PID 환경변수의 프로세스 죽으면 자살

def _watchdog_stdin() -> None:
    """stdin이 닫히면 (부모 종료) 즉시 종료. cross-platform."""
    try:
        # blocking read — 부모 살아있으면 영원히 대기. 부모 죽으면 EOF 반환.
        sys.stdin.read()
    except Exception:
        pass
    print("[watchdog] 부모 stdin 닫힘 — 종료", flush=True)
    os._exit(0)


def _watchdog_pid(parent_pid: int) -> None:
    """부모 PID 5초마다 폴링. 죽었으면 종료. Windows에선 stdin watchdog 백업."""
    import time
    while True:
        time.sleep(5)
        try:
            if os.name == "nt":
                # Windows: OpenProcess 권한 없으면 polling 어려움 — psutil 폴백
                try:
                    import psutil  # type: ignore
                    if not psutil.pid_exists(parent_pid):
                        break
                except ImportError:
                    return  # psutil 없으면 stdin watchdog에 의존
            else:
                os.kill(parent_pid, 0)  # signal 0 = 존재 확인만
        except (ProcessLookupError, OSError):
            break
    print(f"[watchdog] 부모 PID {parent_pid} 사라짐 — 종료", flush=True)
    os._exit(0)


# stdin watchdog 시작 (모든 OS에서 동작)
threading.Thread(target=_watchdog_stdin, daemon=True).start()

# 부모 PID 환경변수 있으면 폴링 watchdog 추가 (이중 방어)
_parent_pid_env = os.environ.get("TIKKE_PARENT_PID")
if _parent_pid_env:
    try:
        threading.Thread(target=_watchdog_pid, args=(int(_parent_pid_env),), daemon=True).start()
    except ValueError:
        pass

# .env 로드 (python-dotenv 선택 설치)
try:
    from dotenv import load_dotenv  # type: ignore
    load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))
    print("[run] .env 로드됨")
except ImportError:
    print("[run] python-dotenv 없음 — 시스템 환경변수 사용")

# config/tts_config.json 로드 → 환경변수로 설정 (이미 설정된 값은 덮어쓰지 않음)
import json

_cfg_path = os.path.join(os.path.dirname(__file__), "config", "tts_config.json")
if os.path.exists(_cfg_path):
    with open(_cfg_path, encoding="utf-8-sig") as f:
        cfg = json.load(f)
    _env_map = {
        "model": "QWEN_TTS_MODEL",
        "device": "QWEN_TTS_DEVICE",
        "output_dir": "QWEN_TTS_OUTPUT_DIR",
        "cache_db": "QWEN_TTS_CACHE_DB",
        "max_text_length": "QWEN_TTS_MAX_TEXT",
        "default_voice_id": "QWEN_TTS_DEFAULT_VOICE",
        "port": "QWEN_TTS_PORT",
    }
    for k, env_k in _env_map.items():
        if k in cfg and env_k not in os.environ:
            os.environ[env_k] = str(cfg[k])
    print(f"[run] config 로드됨: {_cfg_path}")

parser = argparse.ArgumentParser(description="Qwen3-TTS FastAPI 서버")
parser.add_argument("--port", type=int, default=int(os.getenv("QWEN_TTS_PORT", "18186")))
parser.add_argument("--host", type=str, default="127.0.0.1")
parser.add_argument("--reload", action="store_true", help="개발 모드 (코드 변경 시 재시작)")
parser.add_argument("--log-level", type=str, default="info")
args = parser.parse_args()

# server.py 폴더를 sys.path에 추가
sys.path.insert(0, os.path.dirname(__file__))

import uvicorn  # type: ignore

print(f"[run] 서버 시작: http://{args.host}:{args.port}")
print(f"[run] 모델: {os.getenv('QWEN_TTS_MODEL', 'Qwen/Qwen3-TTS-0.6B')}")
print(f"[run] 디바이스: {os.getenv('QWEN_TTS_DEVICE', 'auto')}")

uvicorn.run(
    "server:app",
    host=args.host,
    port=args.port,
    reload=args.reload,
    log_level=args.log_level,
)
