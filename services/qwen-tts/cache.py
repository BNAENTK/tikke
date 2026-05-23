# TTS 결과 캐시 관리 (SQLite)
"""
(text, voice_id, speed, model_name) 조합으로 생성된 파일 경로를 캐시.
파일이 실제로 존재하는지 확인 후 반환.
"""
from __future__ import annotations

import hashlib
import logging
import os
import sqlite3
import time
from typing import Optional

logger = logging.getLogger("qwen_tts.cache")

_DB_PATH: str = ""
_conn: Optional[sqlite3.Connection] = None


def init_cache(db_path: str) -> None:
    global _DB_PATH, _conn
    _DB_PATH = db_path
    os.makedirs(os.path.dirname(db_path), exist_ok=True)
    _conn = sqlite3.connect(db_path, check_same_thread=False)
    _conn.execute("""
        CREATE TABLE IF NOT EXISTS tts_cache (
            cache_key  TEXT PRIMARY KEY,
            file_path  TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            model_name TEXT NOT NULL,
            voice_id   TEXT NOT NULL,
            speed      REAL NOT NULL,
            duration   REAL NOT NULL DEFAULT 0
        )
    """)
    _conn.execute("CREATE INDEX IF NOT EXISTS idx_created_at ON tts_cache(created_at)")
    _conn.commit()
    logger.info(f"캐시 DB 초기화: {db_path}")


# 캐시 스키마/합성 로직 변경 시 bump → 기존 캐시 자동 무효화
_CACHE_VERSION = "v3-revert"


def _make_key(text: str, voice_id: str, speed: float, model_name: str) -> str:
    raw = f"{_CACHE_VERSION}|{text}|{voice_id}|{speed:.3f}|{model_name}"
    return hashlib.sha256(raw.encode()).hexdigest()


def get_cached(
    text: str,
    voice_id: str,
    speed: float,
    model_name: str,
) -> Optional[str]:
    """캐시 히트 시 파일 경로 반환. 파일 없으면 캐시 무효화 후 None."""
    if not _conn:
        return None
    key = _make_key(text, voice_id, speed, model_name)
    row = _conn.execute(
        "SELECT file_path FROM tts_cache WHERE cache_key = ?", (key,)
    ).fetchone()
    if not row:
        return None
    path = row[0]
    if not os.path.exists(path):
        # 파일 삭제된 경우 캐시 무효화
        _conn.execute("DELETE FROM tts_cache WHERE cache_key = ?", (key,))
        _conn.commit()
        return None
    return path


def set_cached(
    text: str,
    voice_id: str,
    speed: float,
    model_name: str,
    file_path: str,
    duration: float,
) -> None:
    if not _conn:
        return
    key = _make_key(text, voice_id, speed, model_name)
    _conn.execute(
        """
        INSERT OR REPLACE INTO tts_cache
          (cache_key, file_path, created_at, model_name, voice_id, speed, duration)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (key, file_path, int(time.time()), model_name, voice_id, speed, duration),
    )
    _conn.commit()


def invalidate_voice(voice_id: str, output_dir: str = "") -> int:
    """특정 voice_id의 모든 캐시 항목/파일 삭제. 보이스 ref_audio 변경 시 호출."""
    if not _conn:
        return 0
    rows = _conn.execute(
        "SELECT cache_key, file_path FROM tts_cache WHERE voice_id = ?",
        (voice_id,),
    ).fetchall()
    deleted = 0
    for key, fpath in rows:
        try:
            if os.path.exists(fpath):
                if output_dir and not fpath.startswith(os.path.abspath(output_dir)):
                    continue
                os.remove(fpath)
            deleted += 1
        except OSError as e:
            logger.warning(f"파일 삭제 실패 [{fpath}]: {e}")
    if rows:
        _conn.executemany(
            "DELETE FROM tts_cache WHERE cache_key = ?",
            [(r[0],) for r in rows],
        )
        _conn.commit()
    logger.info(f"voice 캐시 무효화: {voice_id} → {deleted}개 항목")
    return deleted


def delete_old_cache(max_age_hours: int = 24, output_dir: str = "") -> int:
    """max_age_hours 이상 오래된 캐시 항목과 파일 삭제. 삭제 수 반환."""
    if not _conn:
        return 0
    cutoff = int(time.time()) - max_age_hours * 3600
    rows = _conn.execute(
        "SELECT cache_key, file_path FROM tts_cache WHERE created_at < ?",
        (cutoff,),
    ).fetchall()

    deleted = 0
    for key, path in rows:
        # output_dir이 지정된 경우 해당 폴더 안 파일만 삭제 (안전장치)
        if output_dir and not path.startswith(os.path.abspath(output_dir)):
            continue
        try:
            if os.path.exists(path):
                os.remove(path)
            deleted += 1
        except OSError as e:
            logger.warning(f"파일 삭제 실패 [{path}]: {e}")

    if rows:
        cutoff_keys = [r[0] for r in rows]
        _conn.executemany(
            "DELETE FROM tts_cache WHERE cache_key = ?",
            [(k,) for k in cutoff_keys],
        )
        _conn.commit()

    logger.info(f"캐시 정리: {deleted}개 항목 삭제 (기준: {max_age_hours}시간)")
    return deleted
