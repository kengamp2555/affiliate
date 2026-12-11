# AutoPost Studio - install with auto-update on Windows (run once; safe to run again)
#   powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/kengamp2555/affiliate/main/tools/win-install.ps1 | iex"
# 1) downloads the extension to %USERPROFILE%\AutoPostStudio
# 2) Task Scheduler job checks GitHub every 5 minutes and installs new versions
# 3) registers a helper with Chrome/Edge so the refresh button in the panel updates immediately
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Dir   = Join-Path $env:USERPROFILE "AutoPostStudio"
$Repo  = "kengamp2555/affiliate"
$ExtId = "khcmfpfabeagmimodmojkdmdfekpeljg"
New-Item -ItemType Directory -Force -Path $Dir | Out-Null

$sha = ""
try { $sha = (Invoke-WebRequest -UseBasicParsing -Headers @{ Accept = "application/vnd.github.sha" } "https://api.github.com/repos/$Repo/commits/main").Content.Trim() } catch {}
if ($sha -notmatch '^[0-9a-f]{40}$') { $sha = "main" }
foreach ($f in @("update.ps1", "host.ps1")) {
  [IO.File]::WriteAllText((Join-Path $Dir ".$f"), (Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/$Repo/$sha/tools/$f").Content)
}

# hidden launcher (no console window flashing every 5 minutes)
$ps = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File ""$Dir\.update.ps1"""
[IO.File]::WriteAllText("$Dir\.update-hidden.vbs", "CreateObject(""WScript.Shell"").Run ""$($ps -replace '"','""')"", 0, False")

# Task Scheduler: at logon + every 5 minutes
$action  = New-ScheduledTaskAction -Execute "wscript.exe" -Argument """$Dir\.update-hidden.vbs"""
$t1 = New-ScheduledTaskTrigger -AtLogOn
$t2 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName "AutoPostStudio Update" -Action $action -Trigger @($t1, $t2) `
  -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries) -Force | Out-Null

# Native Messaging host for the refresh button (Chrome, Edge, Brave)
[IO.File]::WriteAllText("$Dir\.host.bat", "@echo off`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -File ""%~dp0.host.ps1""`r`n")
$hostJson = @{ name = "com.kengamp.autopost"; description = "AutoPost Studio updater"; path = "$Dir\.host.bat"; type = "stdio"
               allowed_origins = @("chrome-extension://$ExtId/") } | ConvertTo-Json
[IO.File]::WriteAllText("$Dir\.host.json", $hostJson)
foreach ($k in @("HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.kengamp.autopost",
                 "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.kengamp.autopost",
                 "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.kengamp.autopost")) {
  New-Item -Path $k -Force | Out-Null
  Set-ItemProperty -Path $k -Name "(default)" -Value "$Dir\.host.json"
}

# first download now
$v = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Dir\.update.ps1" | Select-Object -Last 1
Write-Host ""
Write-Host "OK - AutoPost Studio v$v installed in $Dir" -ForegroundColor Green
Write-Host "Updates itself every 5 minutes; the refresh button in the panel updates immediately."
Write-Host ""
Write-Host "Next (once): Chrome -> chrome://extensions -> Developer mode ON -> Load unpacked -> choose the AutoPostStudio folder"
Start-Process explorer.exe $Dir
