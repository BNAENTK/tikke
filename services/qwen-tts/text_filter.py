# 입력 텍스트 검증 및 정제 유틸리티
# -*- coding: utf-8 -*-
"""
빈 문자열, URL 전용, 특수문자 전용 입력 거부.
최대 길이 초과 시 오류 반환.
"""
from __future__ import annotations

import re

# URL 패턴
_URL_RE = re.compile(
    r"https?://\S+|www\.\S+",
    re.IGNORECASE,
)

# 유효 문자: 한글, 영문, 숫자, 공백, 기본 구두점
_VALID_RE = re.compile(
    r"[가-힣a-zA-Z0-9\s\.,!?\-\(\)']",
)


def validate_text(text: str, max_length: int = 500) -> "str | None":
    """
    텍스트 검증. 오류 메시지 반환 (없으면 None).
    """
    if not text or not text.strip():
        return "텍스트가 비어있습니다."

    stripped = text.strip()

    if len(stripped) > max_length:
        return (
            f"텍스트가 너무 깁니다. 최대 {max_length}자 (입력: {len(stripped)}자)."
        )

    # URL만 있는 경우 거부
    url_removed = _URL_RE.sub("", stripped).strip()
    if not url_removed:
        return "URL만 포함된 텍스트는 변환할 수 없습니다."

    # 유효 문자가 하나도 없는 경우 (특수문자만)
    valid_chars = _VALID_RE.findall(url_removed)
    if not valid_chars:
        return (
            "변환 가능한 텍스트가 없습니다. "
            "특수문자만 있거나 지원되지 않는 문자입니다."
        )

    return None


def clean_text(text: str) -> str:
    """URL 제거 + 연속 공백 정규화."""
    text = _URL_RE.sub("", text)
    text = re.sub(r"\s{2,}", " ", text)
    return text.strip()
