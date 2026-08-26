; Tikketonic(onnxruntime) 네이티브 .node 의존 — VC++ 재배포 런타임 자동 설치
!macro customInstall
  ; 이미 깔려 있으면 건너뛴다. 무조건 ExecWait 하면 /quiet 라 진행 표시가 없어
  ; 설치가 멈춘 것처럼 보이고, 실제로 수 분 걸리는 PC 도 있다.
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
  IntCmp $0 1 tikke_vc_done tikke_vc_install tikke_vc_done
  tikke_vc_install:
    DetailPrint "Visual C++ 재배포 패키지 설치 중... (최대 몇 분 걸릴 수 있습니다)"
    ExecWait '"$INSTDIR\resources\vc_redist.x64.exe" /install /quiet /norestart' $1
    DetailPrint "Visual C++ 재배포 패키지 설치 결과: $1"
    Goto tikke_vc_done
  tikke_vc_done:
    DetailPrint "Visual C++ 런타임 준비 완료"
!macroend
