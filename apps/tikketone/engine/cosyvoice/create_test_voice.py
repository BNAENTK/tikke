# 테스트용 보이스 .bin 파일 생성 + Tikketone voices 디렉토리에 등록
import sys, os, json, time, base64, io
sys.path.insert(0, 'C:/models/CosyVoice')
sys.path.insert(0, 'C:/models/CosyVoice/third_party/Matcha-TTS')

import numpy as np
import soundfile as sf

VOICE_DIR = "C:/Users/zkfma/AppData/Roaming/@tikke/tikketone/voices"
AUDIO_FILE = "C:/models/CosyVoice/asset/zero_shot_prompt.wav"
VOICE_ID = "test_cosyvoice_001"
VOICE_NAME = "테스트보이스"
TRANSCRIPT = "Hope you can do better than me in the future."

# 오디오 로드
audio, sr = sf.read(AUDIO_FILE)
if audio.ndim > 1:
    audio = audio.mean(axis=1)
audio = audio.astype(np.float32)

# .bin 생성
data = {"audio": audio, "sample_rate": sr, "transcript": TRANSCRIPT, "name": VOICE_NAME}
buf = io.BytesIO()
np.save(buf, data)
buf.seek(0)

# 저장
bin_path = os.path.join(VOICE_DIR, f"{VOICE_ID}.bin")
with open(bin_path, "wb") as f:
    f.write(buf.read())

print(f"보이스 파일 저장: {bin_path}")

# meta.json 업데이트
meta_path = os.path.join(VOICE_DIR, "meta.json")
try:
    with open(meta_path, "r", encoding="utf-8") as f:
        entries = json.load(f)
except:
    entries = []

# 기존 항목 제거 후 추가
entries = [e for e in entries if e.get("id") != VOICE_ID]
entries.append({
    "id": VOICE_ID,
    "name": VOICE_NAME,
    "engine": "cosyvoice",
    "embeddingPath": bin_path,
    "createdAt": int(time.time() * 1000),
    "size": os.path.getsize(bin_path),
})

with open(meta_path, "w", encoding="utf-8") as f:
    json.dump(entries, f, ensure_ascii=False, indent=2)

print(f"meta.json 업데이트 완료")
print(f"Tikketone 앱을 재시작하거나 라이브러리 탭을 새로고침하세요.")
