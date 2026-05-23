# Qwen3-TTS FastAPI 서버 - 텍스트 → 음성 파일 변환 서비스
"""
시작 시 1회 모델 로드 → POST /tts 로 오디오 파일 생성.
GET /health, GET /voices, DELETE /cache 제공.
"""
from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from typing import Optional

import numpy as np
import soundfile as sf  # type: ignore
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

import cache as cache_mod
import model as model_mod
import voices_manager as voices_mod
from text_filter import clean_text, validate_text

# ── 로깅 설정 ──────────────────────────────────────────────────────────────────

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("qwen_tts.server")

# ── 설정 ───────────────────────────────────────────────────────────────────────

MODEL_NAME = os.getenv("QWEN_TTS_MODEL", "Qwen/Qwen3-TTS-0.6B")
DEVICE = os.getenv("QWEN_TTS_DEVICE", "auto")
OUTPUT_DIR = os.path.abspath(
    os.getenv("QWEN_TTS_OUTPUT_DIR", os.path.join(os.path.dirname(__file__), "outputs", "tts"))
)
CACHE_DB = os.path.abspath(
    os.getenv("QWEN_TTS_CACHE_DB", os.path.join(os.path.dirname(__file__), "outputs", "cache.db"))
)
MAX_TEXT_LENGTH = int(os.getenv("QWEN_TTS_MAX_TEXT", "500"))
DEFAULT_VOICE_ID = os.getenv("QWEN_TTS_DEFAULT_VOICE", "default")
PORT = int(os.getenv("QWEN_TTS_PORT", "18186"))

os.makedirs(OUTPUT_DIR, exist_ok=True)

# 블로킹 TTS 추론용 스레드풀 (단일 스레드 — GPU 동시접근 방지)
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="tts_worker")


# ── FastAPI lifespan ───────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("=== Qwen3-TTS 서버 시작 ===")
    logger.info(f"모델: {MODEL_NAME}")
    logger.info(f"디바이스: {DEVICE}")
    logger.info(f"출력 폴더: {OUTPUT_DIR}")

    # 모델 로드 (블로킹 → 별도 스레드)
    loop = asyncio.get_event_loop()
    await loop.run_in_executor(
        _executor, lambda: model_mod.load_model(MODEL_NAME, DEVICE)
    )

    # 목소리 설정 로드
    voices_mod.reload_voices()

    # 캐시 DB 초기화
    cache_mod.init_cache(CACHE_DB)

    logger.info("=== 서버 준비 완료 ===")
    yield
    logger.info("서버 종료")


app = FastAPI(title="Qwen3-TTS Server", version="1.0.0", lifespan=lifespan)


# ── 요청/응답 스키마 ───────────────────────────────────────────────────────────

class TTSRequest(BaseModel):
    text: str = Field(..., description="변환할 텍스트")
    voice_id: str = Field(default="default", description="목소리 ID")
    speed: float = Field(default=1.0, ge=0.5, le=2.0, description="말하기 속도")
    output_format: str = Field(default="wav", description="출력 형식: wav 또는 mp3")


class TTSResponse(BaseModel):
    success: bool
    audio_path: Optional[str] = None
    audio_url: Optional[str] = None
    duration: Optional[float] = None
    cached: bool = False
    error: Optional[str] = None


# ── 파일명 생성 ────────────────────────────────────────────────────────────────

def _make_filename(text: str, voice_id: str, speed: float, fmt: str) -> str:
    ts = int(time.time() * 1000)
    key = f"{text[:50]}|{voice_id}|{speed}"
    h = hashlib.md5(key.encode()).hexdigest()[:8]
    return f"{ts}_{h}.{fmt}"


# ── MP3 변환 ───────────────────────────────────────────────────────────────────

def _wav_to_mp3(wav_path: str) -> str:
    mp3_path = wav_path.replace(".wav", ".mp3")
    try:
        from pydub import AudioSegment  # type: ignore
        seg = AudioSegment.from_wav(wav_path)
        seg.export(mp3_path, format="mp3", bitrate="192k")
        os.remove(wav_path)
        return mp3_path
    except Exception as e:
        logger.warning(f"MP3 변환 실패, WAV 반환: {e}")
        return wav_path


# ── TTS 워커 (스레드풀 실행) ───────────────────────────────────────────────────

def _run_tts(
    text: str,
    voice_id: str,
    speed: float,
    output_format: str,
) -> TTSResponse:
    """블로킹 TTS 처리. _executor 에서 실행됨."""
    logger.info(f"[TTS] voice={voice_id} speed={speed} len={len(text)}")

    # 목소리 조회
    voice = voices_mod.get_voice(voice_id)
    if voice is None:
        return TTSResponse(
            success=False,
            error=f"존재하지 않는 voice_id: {voice_id}. GET /voices 로 목록 확인.",
        )

    # 모델 타입 ↔ 보이스 타입 호환성 검증
    model_type = model_mod.get_model_type()
    if voice.type == "preset" and model_type == "base":
        return TTSResponse(
            success=False,
            error=f"'{voice_id}'는 프리셋 보이스 — 현재 base(클로닝) 모델 로드됨. 클론 보이스를 선택하거나 프리셋 모델로 전환하세요.",
        )
    if voice.type == "clone" and model_type == "custom_voice":
        return TTSResponse(
            success=False,
            error=f"'{voice_id}'는 클론 보이스 — 현재 custom_voice(프리셋) 모델 로드됨. 프리셋 보이스를 선택하거나 클로닝 모델로 전환하세요.",
        )

    # 캐시 확인
    cached_path = cache_mod.get_cached(text, voice_id, speed, MODEL_NAME)
    if cached_path:
        duration = len(sf.read(cached_path)[0]) / sf.info(cached_path).samplerate
        logger.info(f"[TTS] 캐시 히트: {cached_path}")
        return TTSResponse(
            success=True,
            audio_path=cached_path,
            duration=duration,
            cached=True,
        )

    # 문장 분리
    segments = model_mod.split_sentences(text, max_len=MAX_TEXT_LENGTH // 2)
    logger.info(f"[TTS] 세그먼트 {len(segments)}개")

    # clone 목소리면 prompt 로드
    clone_prompt = None
    if voice.type == "clone":
        try:
            clone_prompt = voices_mod.get_clone_prompt(voice)
        except Exception as e:
            return TTSResponse(success=False, error=f"clone prompt 로드 실패: {e}")

    # 합성
    t0 = time.monotonic()
    try:
        audio_np, sample_rate = model_mod.synthesize_segments(
            segments=segments,
            speaker=voice.speaker_name,
            voice_clone_prompt=clone_prompt,
            speed=speed,
        )
    except Exception as e:
        logger.error(f"[TTS] 합성 실패: {e}", exc_info=True)
        return TTSResponse(success=False, error=f"합성 실패: {e}")

    elapsed = time.monotonic() - t0
    duration = len(audio_np) / sample_rate
    logger.info(
        f"[TTS] 합성 완료: {duration:.2f}s 오디오, "
        f"{elapsed:.2f}s 소요, RTF={elapsed/max(duration,0.001):.2f}"
    )

    # 파일 저장 (항상 wav로 먼저 저장)
    fname = _make_filename(text, voice_id, speed, "wav")
    wav_path = os.path.join(OUTPUT_DIR, fname)
    try:
        sf.write(wav_path, audio_np, sample_rate)
    except Exception as e:
        return TTSResponse(success=False, error=f"파일 저장 실패: {e}")

    # mp3 요청 시 변환
    final_path = wav_path
    if output_format == "mp3":
        final_path = _wav_to_mp3(wav_path)

    # 캐시 저장
    cache_mod.set_cached(text, voice_id, speed, MODEL_NAME, final_path, duration)

    return TTSResponse(
        success=True,
        audio_path=final_path,
        duration=duration,
        cached=False,
    )


# ── 엔드포인트 ─────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {
        "ok": True,
        "model_loaded": model_mod.is_loaded(),
        "model_name": model_mod.get_model_name(),
        "model_type": model_mod.get_model_type(),
        "device": model_mod.get_device(),
    }


@app.get("/voices")
async def get_voices():
    voices = voices_mod.list_voices()
    # custom_voice 모델이면 지원 스피커 목록도 함께 반환
    supported_speakers = model_mod.get_supported_speakers() if model_mod.is_loaded() else []
    return {
        "voices": voices,
        "model_type": model_mod.get_model_type(),
        "supported_speakers": supported_speakers,
    }


@app.post("/tts", response_model=TTSResponse)
async def tts(req: TTSRequest):
    if not model_mod.is_loaded():
        raise HTTPException(503, "모델 로딩 중입니다. 잠시 후 다시 시도하세요.")

    # 텍스트 검증
    cleaned = clean_text(req.text)
    err = validate_text(cleaned, MAX_TEXT_LENGTH)
    if err:
        raise HTTPException(400, err)

    fmt = req.output_format.lower()
    if fmt not in ("wav", "mp3"):
        raise HTTPException(400, "output_format은 wav 또는 mp3만 지원합니다.")

    # 블로킹 추론을 스레드풀에서 실행
    loop = asyncio.get_event_loop()
    result = await loop.run_in_executor(
        _executor,
        lambda: _run_tts(cleaned, req.voice_id, req.speed, fmt),
    )

    if not result.success:
        raise HTTPException(500, result.error)

    return result


@app.post("/voices/reload")
async def reload_voices():
    """voices/ 폴더를 다시 스캔해 목록 갱신 (서버 재시작 없이)."""
    voices_mod.reload_voices()
    return {"ok": True, "count": len(voices_mod.list_voices())}


@app.delete("/cache/voice/{voice_id}")
async def invalidate_voice_cache(voice_id: str):
    """특정 voice_id 캐시 무효화. 보이스 ref_audio 덮어쓰기 후 호출."""
    deleted = cache_mod.invalidate_voice(voice_id, OUTPUT_DIR)
    # 메모리에 캐시된 clone prompt도 무효화 — 다음 합성 시 재생성
    v = voices_mod.get_voice(voice_id)
    if v is not None:
        v._clone_prompt = None
    return {"ok": True, "voice_id": voice_id, "deleted": deleted}


@app.delete("/cache")
async def delete_cache(max_age_hours: int = 24):
    """max_age_hours 이상 오래된 캐시 파일과 DB 항목 삭제."""
    deleted = cache_mod.delete_old_cache(max_age_hours, OUTPUT_DIR)
    return {"deleted": deleted, "max_age_hours": max_age_hours}
