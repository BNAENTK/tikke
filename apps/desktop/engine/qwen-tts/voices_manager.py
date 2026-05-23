# 목소리 설정 로더 및 관리 모듈
"""
voices/ 폴더의 JSON 파일을 읽어서 voice_id → VoiceConfig 딕셔너리 제공.
런타임에 reload_voices()로 재로드 가능.
"""
from __future__ import annotations

import json
import logging
import os
from dataclasses import dataclass, field
from typing import Optional

logger = logging.getLogger("qwen_tts.voices")

VOICES_DIR = os.path.join(os.path.dirname(__file__), "voices")


@dataclass
class VoiceConfig:
    voice_id: str
    display_name: str
    type: str  # "preset" | "clone"
    speaker_name: Optional[str] = None    # preset 전용: 모델 내 스피커 이름
    prompt_path: Optional[str] = None     # clone 전용: .npy 저장된 prompt (선택)
    ref_audio_path: Optional[str] = None  # clone 전용: 참조 오디오 파일
    ref_text: Optional[str] = None        # clone 전용: 참조 오디오 전사 텍스트
    language: str = "Auto"

    # 런타임에 build_voice_clone_prompt() 결과를 캐시
    _clone_prompt: object = field(default=None, repr=False)


_voices: dict[str, VoiceConfig] = {}


def _load_json_file(path: str) -> Optional[VoiceConfig]:
    try:
        with open(path, encoding="utf-8-sig") as f:
            d = json.load(f)
        return VoiceConfig(
            voice_id=d["voice_id"],
            display_name=d.get("display_name", d["voice_id"]),
            type=d.get("type", "preset"),
            speaker_name=d.get("speaker_name"),
            prompt_path=d.get("prompt_path"),
            ref_audio_path=d.get("ref_audio_path"),
            ref_text=d.get("ref_text"),
            language=d.get("language", "Auto"),
        )
    except Exception as e:
        logger.warning(f"목소리 파일 로드 실패 [{path}]: {e}")
        return None


def reload_voices() -> None:
    """voices/ 및 voices/custom/ 폴더의 JSON 파일을 (재)로드."""
    global _voices
    new_voices: dict[str, VoiceConfig] = {}

    # 루트 voices/*.json
    for fname in os.listdir(VOICES_DIR):
        if not fname.endswith(".json"):
            continue
        v = _load_json_file(os.path.join(VOICES_DIR, fname))
        if v:
            new_voices[v.voice_id] = v
            logger.debug(f"  목소리 로드: {v.voice_id} ({v.type})")

    # voices/custom/*.json
    custom_dir = os.path.join(VOICES_DIR, "custom")
    if os.path.isdir(custom_dir):
        for fname in os.listdir(custom_dir):
            if not fname.endswith(".json"):
                continue
            v = _load_json_file(os.path.join(custom_dir, fname))
            if v:
                new_voices[v.voice_id] = v
                logger.debug(f"  커스텀 목소리 로드: {v.voice_id}")

    _voices = new_voices
    logger.info(f"목소리 {len(_voices)}개 로드됨: {list(_voices.keys())}")


def get_voice(voice_id: str) -> Optional[VoiceConfig]:
    return _voices.get(voice_id)


def list_voices() -> list[dict]:
    return [
        {
            "voice_id": v.voice_id,
            "display_name": v.display_name,
            "type": v.type,
            "speaker_name": v.speaker_name,
        }
        for v in _voices.values()
    ]


def get_clone_prompt(voice: VoiceConfig):
    """
    clone 목소리의 prompt 반환. 없으면 ref_audio로부터 생성 후 캐시.
    첫 요청 시 느릴 수 있음.
    """
    if voice._clone_prompt is not None:
        return voice._clone_prompt

    from model import build_voice_clone_prompt  # type: ignore

    if not voice.ref_audio_path or not os.path.exists(voice.ref_audio_path):
        raise FileNotFoundError(
            f"ref_audio_path 없음 또는 파일 미존재: {voice.ref_audio_path}"
        )

    logger.info(f"voice clone prompt 생성 중: {voice.voice_id}")
    prompt = build_voice_clone_prompt(
        voice.ref_audio_path,
        voice.ref_text or "",
    )
    voice._clone_prompt = prompt
    return prompt
