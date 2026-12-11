# AutoPost Studio updater for Windows (installed as %USERPROFILE%\AutoPostStudio\.update.ps1,
# run every 5 min by Task Scheduler and on demand by the refresh button through .host.ps1).
# Prints the version on disk when done.
$ErrorActionPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Dir  = Join-Path $env:USERPROFILE "AutoPostStudio"
$Repo = "kengamp2555/affiliate"
function Ver($text) { if ($text -match '"version"\s*:\s*"([^"]+)"') { $Matches[1] } else { "" } }

# one run at a time
$Lock = Join-Path $Dir ".update.lock"
for ($i = 0; $i -lt 10; $i++) { try { New-Item -ItemType Directory -Path $Lock -ErrorAction Stop | Out-Null; break } catch { Start-Sleep 2 } }
try {
  # Latest commit id -> immutable raw URLs (main/ can be cached for minutes)
  $sha = ""
  try { $sha = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 -Headers @{ Accept = "application/vnd.github.sha" } "https://api.github.com/repos/$Repo/commits/main").Content.Trim() } catch {}
  if ($sha -notmatch '^[0-9a-f]{40}$') { $sha = "main" }
  $Base = "https://raw.githubusercontent.com/$Repo/$sha"

  $remote = ""; try { $remote = Ver (Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 "$Base/autopost-studio/version.json").Content } catch {}
  $manifest = Join-Path $Dir "manifest.json"
  $current = if (Test-Path $manifest) { Ver (Get-Content $manifest -Raw) } else { "" }
  if ($remote -and $remote -ne $current) {
    $tmp = Join-Path $env:TEMP ("aps-" + [guid]::NewGuid())
    New-Item -ItemType Directory -Path $tmp | Out-Null
    try {
      Invoke-WebRequest -UseBasicParsing -TimeoutSec 60 "$Base/autopost-studio/autopost-studio.zip" -OutFile "$tmp\a.zip" -ErrorAction Stop
      Expand-Archive -Path "$tmp\a.zip" -DestinationPath "$tmp\x" -Force -ErrorAction Stop
      if ((Ver (Get-Content "$tmp\x\manifest.json" -Raw)) -eq $remote) {
        # everything first, manifest.json last (the extension reloads when it sees the new version)
        Move-Item "$tmp\x\manifest.json" "$tmp\manifest.json"
        Copy-Item "$tmp\x\*" $Dir -Recurse -Force
        Copy-Item "$tmp\manifest.json" $manifest -Force
        Add-Content (Join-Path $Dir ".update.log") ("{0} {1} -> {2}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $(if ($current) { $current } else { "none" }), $remote)
      }
    } catch {} finally { Remove-Item $tmp -Recurse -Force }
  }

  # keep the updater and the refresh-button helper themselves up to date
  foreach ($f in @("update.ps1", "host.ps1")) {
    try {
      $new = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 "$Base/tools/$f").Content
      $dst = Join-Path $Dir ".$f"
      if ($new -match '^# AutoPost Studio' -and ((-not (Test-Path $dst)) -or (Get-Content $dst -Raw) -ne $new)) {
        [IO.File]::WriteAllText($dst, $new)
      }
    } catch {}
  }
} finally { Remove-Item $Lock -Force -Recurse }
if (Test-Path (Join-Path $Dir "manifest.json")) { Ver (Get-Content (Join-Path $Dir "manifest.json") -Raw) }
