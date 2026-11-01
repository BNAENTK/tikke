' 로그온 예약 작업 TikkeLeagueCollector 가 부른다. 인자: node.exe 경로, run.mjs 경로
Set shell = CreateObject("WScript.Shell")
shell.Run Chr(34) & WScript.Arguments(0) & Chr(34) & " " & Chr(34) & WScript.Arguments(1) & Chr(34), 0, True
