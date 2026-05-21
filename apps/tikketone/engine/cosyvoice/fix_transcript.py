# transcript 수정 스크립트 — 인코딩 문제 없이 직접 파일에 씀
import numpy as np, io, json, os, time, uuid
import soundfile as sf

VOICE_DIR = r'C:\Users\zkfma\AppData\Roaming\@tikke\tikketone\voices'
AUDIO     = r'C:\Users\zkfma\OneDrive\바탕 화면\voice\kyu.mp3'
NAME      = '규'
TRANSCRIPT = '조용한 환경에서 녹음 자연스럽게 말하기 읽는 느낌 아닌 대화체 배경음악 노이즈 없이 마이크 거리 일정하게 녹음 후 텍스트 말한 내용이랑 같이 알려줘'

print('오디오 로딩...')
audio, sr = sf.read(AUDIO)
if audio.ndim > 1:
    audio = audio.mean(axis=1)
audio = audio[:sr * 30].astype('float32')
print(f'  {len(audio)/sr:.1f}초 / {sr}Hz')
print(f'  transcript: {len(TRANSCRIPT)}자')

vid = 'voice_' + uuid.uuid4().hex[:8]
bin_path = os.path.join(VOICE_DIR, vid + '.bin')

buf = io.BytesIO()
np.save(buf, {'audio': audio, 'sample_rate': sr, 'transcript': TRANSCRIPT, 'name': NAME})
with open(bin_path, 'wb') as f:
    f.write(buf.getvalue())

meta_path = os.path.join(VOICE_DIR, 'meta.json')
try:
    with open(meta_path, 'r', encoding='utf-8') as f:
        meta = json.load(f)
except:
    meta = []

# 같은 이름 기존 항목 제거
meta = [m for m in meta if m.get('name') != NAME]
meta.append({
    'id': vid,
    'name': NAME,
    'engine': 'cosyvoice',
    'embeddingPath': bin_path,
    'createdAt': int(time.time() * 1000),
    'size': os.path.getsize(bin_path),
})

with open(meta_path, 'w', encoding='utf-8') as f:
    json.dump(meta, f, ensure_ascii=False, indent=2)

print(f'완료: {vid}')
print('Tikketone 앱 재시작 후 라이브러리에서 보이스 선택하세요.')
