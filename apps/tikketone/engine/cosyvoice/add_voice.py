# 로컬 음성 파일을 Tikketone 보이스 라이브러리에 추가
# 사용법: py -3.12 add_voice.py --audio 파일경로.wav --name 보이스이름
import argparse, io, json, os, sys, time, uuid
import numpy as np
import soundfile as sf

parser = argparse.ArgumentParser(description='Tikketone 보이스 추가')
parser.add_argument('--audio', required=True, help='음성 파일 경로 (wav/mp3/flac)')
parser.add_argument('--name', required=True, help='보이스 이름')
parser.add_argument('--transcript', default='', help='녹음 내용 텍스트 (없으면 Whisper 자동 전사)')
parser.add_argument('--voice-dir', default=r'C:\Users\zkfma\AppData\Roaming\@tikke\tikketone\voices',
                    help='보이스 저장 디렉토리')
args = parser.parse_args()

if not os.path.exists(args.audio):
    print(f'오류: 파일을 찾을 수 없습니다 — {args.audio}')
    sys.exit(1)

print(f'오디오 로딩: {args.audio}')
audio, sr = sf.read(args.audio)
if audio.ndim > 1:
    audio = audio.mean(axis=1)
audio = audio.astype(np.float32)

duration = len(audio) / sr
print(f'길이: {duration:.1f}초 / 샘플레이트: {sr}Hz')

if duration < 3:
    print('경고: 3초 이상 녹음을 권장합니다.')
if duration > 30:
    print('30초 초과 — 앞 30초만 사용합니다.')
    audio = audio[:sr * 30]

# transcript 자동 전사
transcript = args.transcript.strip()
if not transcript:
    print('Whisper로 자동 전사 중...')
    try:
        import whisper
        model = whisper.load_model('base')
        result = model.transcribe(args.audio, language=None)
        transcript = result['text'].strip()
        print(f'전사 결과: {transcript[:80]}')
    except ImportError:
        print('Whisper 없음 — transcript 빈 값으로 진행 (TTS 품질에 영향 있을 수 있음)')
    except Exception as e:
        print(f'전사 실패: {e}')

# .bin 파일 생성
voice_id = f'voice_{uuid.uuid4().hex[:8]}'
os.makedirs(args.voice_dir, exist_ok=True)
bin_path = os.path.join(args.voice_dir, f'{voice_id}.bin')

data = {'audio': audio, 'sample_rate': sr, 'transcript': transcript, 'name': args.name}
buf = io.BytesIO()
np.save(buf, data)
buf.seek(0)
with open(bin_path, 'wb') as f:
    f.write(buf.read())

# meta.json 업데이트
meta_path = os.path.join(args.voice_dir, 'meta.json')
try:
    with open(meta_path, 'r', encoding='utf-8') as f:
        entries = json.load(f)
except:
    entries = []

entries.append({
    'id': voice_id,
    'name': args.name,
    'engine': 'cosyvoice',
    'embeddingPath': bin_path,
    'createdAt': int(time.time() * 1000),
    'size': os.path.getsize(bin_path),
})

with open(meta_path, 'w', encoding='utf-8') as f:
    json.dump(entries, f, ensure_ascii=False, indent=2)

print()
print(f'✓ 보이스 추가 완료!')
print(f'  이름: {args.name}')
print(f'  ID: {voice_id}')
print(f'  파일: {bin_path}')
print()
print('Tikketone 앱을 재시작하거나 라이브러리 탭을 새로고침하세요.')
