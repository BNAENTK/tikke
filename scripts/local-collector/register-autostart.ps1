# Registers the local league collector to start at logon, then starts it. Run once by hand.
$here = $PSScriptRoot
$node = (Get-Command node).Source
$arg = '"{0}\start-hidden.vbs" "{1}" "{0}\run.mjs"' -f $here, $node
$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument $arg -WorkingDirectory $here
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName "TikkeLeagueCollector" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName "TikkeLeagueCollector"
Get-ScheduledTask -TaskName "TikkeLeagueCollector" | Select-Object TaskName, State
