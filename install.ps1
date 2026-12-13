# OperaShield installer / updater for Windows.
# Downloads the latest version into %LOCALAPPDATA%\OperaShield, then drives Opera's
# Extensions page (Developer mode + Load unpacked) so nothing has to be clicked by hand.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# ---------- 1. Download and unpack ----------
$dest = Join-Path $env:LOCALAPPDATA 'OperaShield'
$tmp  = Join-Path $env:TEMP ("operashield-" + [guid]::NewGuid())
$zip  = "$tmp.zip"
Write-Host "Downloading OperaShield..." -ForegroundColor Cyan
Invoke-WebRequest -UseBasicParsing 'https://github.com/unknownleaves/operashield/archive/refs/heads/main.zip' -OutFile $zip
Expand-Archive -Path $zip -DestinationPath $tmp -Force
$src = Join-Path (Get-ChildItem $tmp -Directory | Select-Object -First 1).FullName 'src'
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Get-ChildItem $dest -Force | Remove-Item -Recurse -Force
Copy-Item -Path (Join-Path $src '*') -Destination $dest -Recurse -Force
Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "Files installed to $dest" -ForegroundColor Green
Set-Clipboard -Value $dest

# ---------- 2. Open Opera's Extensions page ----------
$opera = @(
  "$env:LOCALAPPDATA\Programs\Opera\opera.exe",
  "$env:LOCALAPPDATA\Programs\Opera GX\opera.exe",
  "$env:ProgramFiles\Opera\opera.exe",
  "${env:ProgramFiles(x86)}\Opera\opera.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $opera) { throw "Opera not found. Install Opera, then run this again." }

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
if (-not ('OsUia' -as [type])) {
  Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes -TypeDefinition @"
using System; using System.Threading; using System.Runtime.InteropServices; using System.Windows.Automation;
public static class OsUia {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  // Invoke on a background thread so a modal dialog opened by the click can't freeze the script.
  public static void Invoke(AutomationElement e) {
    ThreadPool.QueueUserWorkItem(_ => { try { ((InvokePattern)e.GetCurrentPattern(InvokePattern.Pattern)).Invoke(); } catch {} });
  }
  public static void Toggle(AutomationElement e) {
    ThreadPool.QueueUserWorkItem(_ => { try { ((TogglePattern)e.GetCurrentPattern(TogglePattern.Pattern)).Toggle(); } catch {} });
  }
}
"@
}
$AE = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]
$True_ = [System.Windows.Automation.Condition]::TrueCondition

function Wait-Until([scriptblock]$test, [int]$seconds) {
  $end = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $end) { $r = & $test; if ($r) { return $r }; Start-Sleep -Milliseconds 400 }
  return $null
}
function Get-OperaWindows {
  $ids = @(Get-Process opera -ErrorAction SilentlyContinue | ForEach-Object Id)
  $AE::RootElement.FindAll($TS::Children, $True_) | Where-Object { $ids -contains $_.Current.ProcessId }
}
function Find-ByName($root, [string]$pattern) {
  $root.FindAll($TS::Descendants, $True_) | Where-Object { $_.Current.Name -match $pattern }
}

Write-Host "Opening Opera's Extensions page..." -ForegroundColor Cyan
Start-Process $opera 'opera://extensions'
$win = Wait-Until { Get-OperaWindows | Where-Object { $_.Current.Name -match 'Extensions' } | Select-Object -First 1 } 25
if (-not $win) {
  # Fallback: focus any Opera window and use its Extensions shortcut.
  $any = Wait-Until { Get-OperaWindows | Where-Object { $_.Current.Name } | Select-Object -First 1 } 10
  if ($any) {
    [OsUia]::SetForegroundWindow([IntPtr]$any.Current.NativeWindowHandle) | Out-Null
    Start-Sleep -Milliseconds 500
    [System.Windows.Forms.SendKeys]::SendWait('^+e')
    $win = Wait-Until { Get-OperaWindows | Where-Object { $_.Current.Name -match 'Extensions' } | Select-Object -First 1 } 10
  }
}
if (-not $win) { throw "Couldn't find Opera's Extensions page." }
$hwnd = [IntPtr]$win.Current.NativeWindowHandle
[OsUia]::ShowWindow($hwnd, 9) | Out-Null
[OsUia]::SetForegroundWindow($hwnd) | Out-Null

# ---------- 3. Developer mode + Load unpacked ----------
$isButton = { param($e) $e.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button }
$load = Wait-Until { Find-ByName $win '^\s*Load unpacked' | Where-Object { & $isButton $_ } | Select-Object -First 1 } 4
if (-not $load) {
  $dev = Wait-Until { Find-ByName $win 'Developer mode' | Where-Object {
      try { $_.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern) | Out-Null; $true } catch { $false } } | Select-Object -First 1 } 15
  if ($dev) {
    $state = $dev.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState
    if ($state -ne 'On') { Write-Host "Turning on Developer mode..."; [OsUia]::Toggle($dev) }
  }
  $load = Wait-Until { Find-ByName $win '^\s*Load unpacked' | Where-Object { & $isButton $_ } | Select-Object -First 1 } 15
}
if (-not $load) { throw "Couldn't find the 'Load unpacked' button." }

Write-Host "Loading the extension..." -ForegroundColor Cyan
[OsUia]::Invoke($load)

# The folder picker is a standard Windows dialog (class #32770) owned by Opera.
$dlg = Wait-Until {
  $c = New-Object System.Windows.Automation.PropertyCondition($AE::ClassNameProperty, '#32770')
  $d = @(Get-OperaWindows | Where-Object { $_.Current.ClassName -eq '#32770' })
  if (-not $d) { $d = @(Get-OperaWindows | ForEach-Object { $_.FindFirst($TS::Children, $c) } | Where-Object { $_ }) }
  $d | Select-Object -First 1
} 15
if (-not $dlg) { throw "The folder window didn't open." }
Start-Sleep -Milliseconds 600

$idCond = { param($id) New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, $id) }
$box = Wait-Until {
  $dlg.FindAll($TS::Descendants, (& $idCond '1152')) | Where-Object {
    try { $_.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern) | Out-Null; $true } catch { $false } } | Select-Object -First 1
} 8
if (-not $box) { throw "Couldn't find the folder box in the dialog." }
$box.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($dest)
Start-Sleep -Milliseconds 300
$ok = $dlg.FindFirst($TS::Descendants, (& $idCond '1'))
if ($ok) { [OsUia]::Invoke($ok) } else { $box.SetFocus(); [System.Windows.Forms.SendKeys]::SendWait('{ENTER}') }

# ---------- 4. Confirm ----------
$card = Wait-Until { Find-ByName $win '^OperaShield' | Select-Object -First 1 } 15
if ($card) {
  Write-Host ""
  Write-Host "OperaShield is installed and running." -ForegroundColor Green
  Write-Host "Filter lists download by themselves in the next few seconds."
  Write-Host "Tip: turn off Opera's own 'Block ads' (Settings > Privacy protection) so they don't clash."
} else {
  Write-Host ""
  Write-Host "Opera didn't confirm the install. If an error is showing on the Extensions page, copy it to Claude." -ForegroundColor Yellow
  Write-Host "Manual fallback: click 'Load unpacked', press Ctrl+V (the path is copied), then 'Select Folder'."
}
