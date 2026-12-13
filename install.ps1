# OperaShield installer / updater for Windows.
# Downloads the latest version from GitHub into %LOCALAPPDATA%\OperaShield and opens Opera's extensions page.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$dest = Join-Path $env:LOCALAPPDATA 'OperaShield'
$tmp  = Join-Path $env:TEMP ("operashield-" + [guid]::NewGuid())
$zip  = "$tmp.zip"
$isUpdate = Test-Path (Join-Path $dest 'manifest.json')

Write-Host "Downloading OperaShield..." -ForegroundColor Cyan
Invoke-WebRequest -UseBasicParsing 'https://github.com/unknownleaves/operashield/archive/refs/heads/main.zip' -OutFile $zip
Expand-Archive -Path $zip -DestinationPath $tmp -Force
$src = Join-Path (Get-ChildItem $tmp -Directory | Select-Object -First 1).FullName 'src'

New-Item -ItemType Directory -Force -Path $dest | Out-Null
Get-ChildItem $dest -Force | Remove-Item -Recurse -Force
Copy-Item -Path (Join-Path $src '*') -Destination $dest -Recurse -Force
Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue
$version = (Get-Content (Join-Path $dest 'manifest.json') -Raw | ConvertFrom-Json).version
Write-Host "OperaShield $version installed to $dest" -ForegroundColor Green

Set-Clipboard -Value $dest

$opera = @(
  "$env:LOCALAPPDATA\Programs\Opera\opera.exe",
  "$env:LOCALAPPDATA\Programs\Opera GX\opera.exe",
  "$env:ProgramFiles\Opera\opera.exe",
  "${env:ProgramFiles(x86)}\Opera\opera.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($opera) { Start-Process $opera 'opera://extensions' } else { Write-Host "Opera not found - open opera://extensions yourself." -ForegroundColor Yellow }

Write-Host ""
if ($isUpdate) {
  Write-Host "UPDATE DONE. On the Extensions page, click the reload arrow on the OperaShield card (or restart Opera)." -ForegroundColor Yellow
} else {
  Write-Host "FINISH IN OPERA (the folder path is already copied):" -ForegroundColor Yellow
  Write-Host "  1. Turn on 'Developer mode' (top right of the Extensions page)."
  Write-Host "  2. Click 'Load unpacked', paste the path into the folder box (Ctrl+V), press Enter, then click 'Select Folder'."
  Write-Host "  3. Turn OFF Opera's own ad blocker: Settings > Privacy protection > Block ads (so they don't clash)."
  Write-Host "  4. Pin OperaShield to the toolbar from the puzzle-piece icon."
}
