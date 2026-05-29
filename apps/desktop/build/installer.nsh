; Tikketonic(onnxruntime) 네이티브 .node 의존 — VC++ 재배포 런타임 자동 설치
!macro customInstall
  DetailPrint "Visual C++ 재배포 패키지 확인 중..."
  ExecWait '"$INSTDIR\resources\vc_redist.x64.exe" /install /quiet /norestart'
!macroend
