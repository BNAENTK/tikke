# Qwen3-TTS 모델 로더 및 추론 래퍼
"""
서버 시작 시 1회 로드, 이후 요청마다 재사용.

모델 타입에 따라 메서드가 다름:
  custom_voice 모델 → generate_custom_voice(text, speaker, ...)
  base 모델          → generate_voice_clone(text, voice_clone_prompt=..., ...)

speed는 qwen-tts API에 없으므로 librosa.effects.time_stretch로 후처리.
"""
from __future__ import annotations

import logging
import os
import re
import sys
import time
from threading import Lock
from typing import Optional

import numpy as np
import torch

logger = logging.getLogger("qwen_tts.model")

# ── CUDA 최적화 (Ampere 이상) ──────────────────────────────────────────────────

torch.backends.cuda.matmul.allow_tf32 = True
torch.backends.cudnn.allow_tf32 = True
torch.backends.cudnn.benchmark = True
try:
    torch.backends.cuda.enable_flash_sdp(True)
    torch.backends.cuda.enable_mem_efficient_sdp(True)
except Exception:
    pass


# ── 전역 상태 ──────────────────────────────────────────────────────────────────

_model = None
_model_name: str = ""
_model_type: str = ""   # "custom_voice" | "base" | "unknown"
_device: str = "cpu"
_loaded: bool = False
_lock = Lock()


# ── 모델 로드 ──────────────────────────────────────────────────────────────────

def load_model(model_name: str, device: str = "auto") -> None:
    """서버 시작 시 1회 호출. 이후 _model 전역 사용."""
    global _model, _model_name, _model_type, _device, _loaded

    # device 결정
    if device in ("auto", ""):
        if torch.cuda.is_available():
            _device = "cuda"
        else:
            logger.warning(
                "CUDA 사용 불가 — CPU 모드로 실행합니다. "
                "추론이 매우 느릴 수 있습니다 (10-60x 이상)."
            )
            _device = "cpu"
    else:
        _device = device
        if "cuda" in device and not torch.cuda.is_available():
            logger.warning(f"CUDA 요청({device})이지만 사용 불가 — CPU fallback.")
            _device = "cpu"

    logger.info(f"모델 로딩 중: {model_name}  device={_device}")
    t0 = time.monotonic()

    try:
        from qwen_tts import Qwen3TTSModel  # type: ignore

        kwargs: dict = {}
        if _device.startswith("cuda"):
            kwargs["device_map"] = _device
            kwargs["dtype"] = torch.bfloat16
        else:
            kwargs["device_map"] = "cpu"

        _model = Qwen3TTSModel.from_pretrained(model_name, **kwargs)
        _model_name = model_name

        # 모델 타입 감지 (custom_voice vs base)
        try:
            tts_type = _model.model.tts_model_type
            _model_type = tts_type
            logger.info(f"모델 타입: {_model_type}")
        except Exception:
            _model_type = "unknown"
            logger.warning("모델 타입 감지 실패 — custom_voice로 시도")

        elapsed = time.monotonic() - t0
        logger.info(f"모델 로드 완료: {elapsed:.1f}s  type={_model_type}")
        _loaded = True

    except ImportError as e:
        logger.error(f"qwen-tts 패키지 없음. 설치: pip install qwen-tts  ({e})")
        sys.exit(1)
    except Exception as e:
        logger.error(f"모델 로드 실패 [{model_name}]: {e}", exc_info=True)
        sys.exit(1)


def is_loaded() -> bool:
    return _loaded


def get_device() -> str:
    return _device


def get_model_name() -> str:
    return _model_name


def get_model_type() -> str:
    return _model_type


def get_supported_speakers() -> list[str]:
    if not _model:
        return []
    try:
        speakers = _model.get_supported_speakers()
        return speakers or []
    except Exception:
        return []


# ── 속도 조절 (post-processing) ────────────────────────────────────────────────

def _apply_speed(audio: np.ndarray, speed: float) -> np.ndarray:
    """
    librosa.effects.time_stretch으로 속도 조절.
    speed=1.0이면 bypass. speed>1 빠름, speed<1 느림.
    librosa 없으면 경고 후 원본 반환.
    """
    if abs(speed - 1.0) < 0.02:
        return audio  # 거의 1.0이면 건너뜀

    try:
        import librosa  # type: ignore
        return librosa.effects.time_stretch(audio.astype(np.float32), rate=speed)
    except ImportError:
        logger.warning("librosa 없음 — speed 조절 건너뜀. pip install librosa")
        return audio
    except Exception as e:
        logger.warning(f"speed 조절 실패 ({e}) — 원본 반환")
        return audio


# ── 문장 분리 ──────────────────────────────────────────────────────────────────

_SENT_SPLIT = re.compile(r"(?<=[.!?。！？…])\s*")


def split_sentences(text: str, max_len: int = 150) -> list[str]:
    """
    문장 부호 기준 분리 → max_len 초과 시 추가 분리.
    너무 짧은 조각은 앞 문장에 병합.
    """
    raw = _SENT_SPLIT.split(text.strip())
    parts: list[str] = []
    buf = ""
    for p in raw:
        p = p.strip()
        if not p:
            continue
        candidate = (buf + " " + p) if buf else p
        if len(candidate) > max_len and buf:
            parts.append(buf)
            buf = p
        else:
            buf = candidate
    if buf:
        parts.append(buf)

    # 여전히 max_len 초과 시 강제 분리
    result: list[str] = []
    for p in parts:
        while len(p) > max_len:
            result.append(p[:max_len])
            p = p[max_len:]
        if p:
            result.append(p)
    return result or [text.strip()]


# ── 합성 내부 함수 ─────────────────────────────────────────────────────────────

def _ensure_terminal_punct(text: str) -> str:
    """
    텍스트 끝에 종결 문장부호 없으면 마침표 추가.
    EOS 토큰 디코딩 안정화 → 마지막 음소 절단 방지.
    """
    t = text.rstrip()
    if not t:
        return text
    if t[-1] not in ".!?。！？…,，":
        t += "."
    # 트레일링 공백 — 모델 EOS 더 안정적으로 생성
    return t + " "


def _synth_custom_voice(text: str, speaker: Optional[str]) -> tuple[np.ndarray, int]:
    """custom_voice 모델용 합성. generate_custom_voice() 사용."""
    if not speaker:
        speakers = get_supported_speakers()
        speaker = speakers[0] if speakers else "Chelsie"
        logger.warning(f"speaker_name 없음 — fallback: {speaker}")

    text = _ensure_terminal_punct(text)

    with torch.inference_mode():
        wavs, sr = _model.generate_custom_voice(
            text=text,
            speaker=speaker,
            language="Auto",
            non_streaming_mode=True,
        )

    audio = wavs[0] if wavs else np.array([], dtype=np.float32)
    return np.asarray(audio, dtype=np.float32), int(sr)


def _synth_voice_clone(text: str, voice_clone_prompt) -> tuple[np.ndarray, int]:
    """base 모델용 합성. generate_voice_clone() 사용."""
    text = _ensure_terminal_punct(text)

    with torch.inference_mode():
        wavs, sr = _model.generate_voice_clone(
            text=text,
            language="Auto",
            voice_clone_prompt=voice_clone_prompt,
            non_streaming_mode=True,
        )

    audio = wavs[0] if wavs else np.array([], dtype=np.float32)
    return np.asarray(audio, dtype=np.float32), int(sr)


# ── 공개 합성 함수 ─────────────────────────────────────────────────────────────

def synthesize_segments(
    segments: list[str],
    speaker: Optional[str],
    voice_clone_prompt,
    speed: float,
) -> tuple[np.ndarray, int]:
    """
    여러 문장 세그먼트 순서대로 합성 후 이어붙임.
    voice_clone_prompt 있으면 clone 모드, 없으면 custom_voice 모드.
    반환값: (audio_np 전체, sample_rate)
    """
    if not _model:
        raise RuntimeError("모델 미로드")

    use_clone = voice_clone_prompt is not None
    all_audio: list[np.ndarray] = []
    sample_rate = 22050

    with _lock:
        for i, seg in enumerate(segments):
            logger.debug(f"  세그먼트 {i+1}/{len(segments)}: {seg[:40]}")
            try:
                if use_clone:
                    audio, sr = _synth_voice_clone(seg, voice_clone_prompt)
                else:
                    audio, sr = _synth_custom_voice(seg, speaker)

                all_audio.append(audio)
                sample_rate = sr
                logger.debug(f"  → {len(audio)/sr:.2f}s")
            except Exception as e:
                logger.error(f"  세그먼트 {i+1} 합성 실패: {e}", exc_info=True)
                raise RuntimeError(f"세그먼트 {i+1}/{len(segments)} 합성 실패: {e}") from e

    if not all_audio:
        raise RuntimeError("합성된 오디오 없음")

    # 세그먼트 간 묵음(0.25초) 삽입 후 연결
    silence = np.zeros(int(sample_rate * 0.25), dtype=np.float32)
    merged: list[np.ndarray] = []
    for i, a in enumerate(all_audio):
        merged.append(a)
        if i < len(all_audio) - 1:
            merged.append(silence)

    audio_combined = np.concatenate(merged)

    # 끝 음소 절단 방지 — 0.3초 무음 패딩 추가
    tail_padding = np.zeros(int(sample_rate * 0.3), dtype=np.float32)
    audio_combined = np.concatenate([audio_combined, tail_padding])

    # 속도 조절 (후처리)
    if abs(speed - 1.0) >= 0.02:
        audio_combined = _apply_speed(audio_combined, speed)

    return audio_combined, sample_rate


def build_voice_clone_prompt(ref_audio_path: str, ref_text: str = ""):
    """ref_audio 파일로부터 voice clone prompt 생성."""
    if not _model:
        raise RuntimeError("모델 미로드")

    import soundfile as sf  # type: ignore

    audio, sr = sf.read(ref_audio_path, dtype="float32")
    if audio.ndim > 1:
        audio = audio.mean(axis=1)

    ref_audio_tuple = (audio, int(sr))

    if ref_text:
        prompt = _model.create_voice_clone_prompt(
            ref_audio=ref_audio_tuple,
            ref_text=ref_text,
            x_vector_only_mode=False,
        )
    else:
        prompt = _model.create_voice_clone_prompt(
            ref_audio=ref_audio_tuple,
            x_vector_only_mode=True,
        )
    return prompt
