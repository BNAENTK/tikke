# Fish Speech 1.5 설치 + 모델 다운로드 스크립트
# 실행: powershell -ExecutionPolicy Bypass -File setup.ps1

$ErrorActionPreference = "Stop"
$ModelDir = "C:\models\fish-speech-1.5"

Write-Host "[1/4] fish-speech 패키지 설치..." -ForegroundColor Cyan
py -m pip install fish-speech

Write-Host "[2/4] 추가 의존성 설치..." -ForegroundColor Cyan
py -m pip install soundfile numpy torch

Write-Host "[3/4] Fish Speech 1.5 모델 다운로드..." -ForegroundColor Cyan
if (-not (Test-Path $ModelDir)) { New-Item -ItemType Directory -Path $ModelDir | Out-Null }

py -c @"
from huggingface_hub import snapshot_download
print('fishaudio/fish-speech-1.5 다운로드 중...')
snapshot_download(
    repo_id='fishaudio/fish-speech-1.5',
    local_dir=r'$ModelDir',
    ignore_patterns=['*.gguf']
)
print('완료:', r'$ModelDir')
"@

Write-Host "[4/4] 설치 확인..." -ForegroundColor Cyan
py -c @"
try:
    import fish_speech
    print('fish_speech 임포트 성공:', fish_speech.__version__ if hasattr(fish_speech, '__version__') else 'OK')
except ImportError as e:
    print('임포트 실패:', e)
"@

Write-Host "Fish Speech 설치 완료." -ForegroundColor Green
Write-Host "모델 위치: $ModelDir" -ForegroundColor Green
