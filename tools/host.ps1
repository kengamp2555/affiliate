# AutoPost Studio - Chrome Native Messaging host "com.kengamp.autopost" for Windows: the refresh button
# asks it to run the updater now. Reply = 4-byte little-endian length + JSON. stdin is not read.
$Dir = Join-Path $env:USERPROFILE "AutoPostStudio"
$v = (& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Dir ".update.ps1") | Select-Object -Last 1)
$last = ""; $log = Join-Path $Dir ".update.log"
if (Test-Path $log) { $last = (Get-Content $log -Tail 1) -replace '["\\]', '' }
$json = '{"ok":true,"version":"' + $v + '","last":"' + $last + '"}'
$bytes = [Text.Encoding]::UTF8.GetBytes($json)
$out = [Console]::OpenStandardOutput()
$out.Write([BitConverter]::GetBytes([int]$bytes.Length), 0, 4)
$out.Write($bytes, 0, $bytes.Length)
$out.Flush()
