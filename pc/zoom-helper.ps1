# Zmanim display - Zoom helper.
# Runs hidden in the background (started by zmanim-online.bat).
# At the times the gabbai set in the settings app it closes the zmanim screen and joins the Zoom shiur
# (or opens the web site of the broadcast), and when the shiur time is over it returns to the zmanim screen.
# YouTube broadcasts are shown by the zmanim screen itself, so this helper ignores them.
param([string]$Page, [string]$Chrome, [string]$Api)

$ErrorActionPreference = 'SilentlyContinue'
# Hidden window has no console: the download progress bar of Invoke-WebRequest fails there
# ("No process is on the other end of the pipe"), so it is turned off
$ProgressPreference = 'SilentlyContinue'
# Windows PowerShell 5.1 does not always use TLS 1.2 by default - Google and YouTube require it
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
$mutex = New-Object System.Threading.Mutex($false, 'Local\ZmanimZoomHelper')
if (-not $mutex.WaitOne(0)) { exit }          # already running

$shul = ''
if ($Page -match 'shul=([A-Za-z0-9-]+)') { $shul = $matches[1].ToLower() }
if ($Page -match 'screen=2|/neshama/') { exit }   # second screen / memorial board - shiurim only on the main screen
if (-not $shul -or -not $Api) { exit }
$kioskDir = Join-Path $env:LOCALAPPDATA 'ZmanimKiosk'
$logFile  = Join-Path $env:LOCALAPPDATA 'ZmanimKiosk-zoom.log'
function Log($t) { try { Add-Content -Path $logFile -Value ((Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $t) -Encoding UTF8 } catch {} }

$sessions = @()
$lastFetch = [datetime]::MinValue
$current = $null      # key of the shiur we are in now
$currentType = ''
$hadKiosk = $true
$done = @{}           # shiurim already joined (key -> $true)

function Fetch {
  try {
    $u = $Api + '?shul=' + $shul + '&what=zoom&t=' + [DateTime]::Now.Ticks
    $wc = New-Object System.Net.WebClient
    $wc.Encoding = [Text.Encoding]::UTF8
    $txt = $wc.DownloadString($u)
    if ($txt -match '^ERR') { return }
    $list = @()
    foreach ($l in ($txt -split "`n")) {
      $p = $l.Trim() -split '\|'
      if ($p.Count -ge 6 -and $p[0] -eq 'zoom') {
        $type = if ($p.Count -ge 7 -and $p[6]) { $p[6].Trim() } else { 'zoom' }
        $obs = -not ($p.Count -ge 8 -and $p[7].Trim() -eq '0')
        if ($type -ne 'youtube') {
          $list += [pscustomobject]@{ Day = [int]$p[1]; Start = $p[2]; End = $p[3]; Link = $p[4]; Name = $p[5]; Type = $type; Obs = $obs }
        }
      }
    }
    if ($list.Count -ne $script:sessions.Count) { Log ('schedule: ' + $list.Count + ' shiurim') }
    $script:sessions = $list
    $script:lastFetch = Get-Date
  } catch { Log ('fetch failed: ' + $_) }
}

function Minutes($hm) { $a = $hm -split ':'; return [int]$a[0] * 60 + [int]$a[1] }

# Is the shiur on now? Returns the key (date of the start + time), or $null
function ActiveKey($s, $now) {
  $st = Minutes $s.Start
  $en = if ($s.End) { Minutes $s.End } else { ($st + 90) % 1440 }
  $cur = $now.Hour * 60 + $now.Minute
  $dow = [int]$now.DayOfWeek
  if ($en -gt $st) {
    if ($dow -eq $s.Day -and $cur -ge $st -and $cur -lt $en) { return $now.ToString('yyyy-MM-dd') + ' ' + $s.Start }
  } else {   # crosses midnight (for example motzei Shabbat 23:00-00:30)
    if ($dow -eq $s.Day -and $cur -ge $st) { return $now.ToString('yyyy-MM-dd') + ' ' + $s.Start }
    if ((($dow + 6) % 7) -eq $s.Day -and $cur -lt $en) { return $now.AddDays(-1).ToString('yyyy-MM-dd') + ' ' + $s.Start }
  }
  return $null
}

function KioskProcs { Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*ZmanimKiosk*' } }
function Stop-Kiosk { KioskProcs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force } }
# Chrome hides the mouse pointer only after the mouse moves - so we move it once to the corner of the screen
function Hide-Cursor {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(($b.Right - 1), ($b.Bottom - 1))
    Start-Sleep -Milliseconds 300
    [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(($b.Right - 2), ($b.Bottom - 2))
  } catch {}
}
# A window opened by this hidden background helper does not get the focus, so the Windows taskbar
# stays on top of the full-screen screen. Here we bring the Chrome window to the front.
try {
  Add-Type -Namespace ZmWin -Name U32 -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
[DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
[DllImport("user32.dll")] public static extern IntPtr FindWindow(string c, string t);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
'@
} catch {}
# hide this helper's own console window, in case Windows showed it anyway
try { $cw = [ZmWin.U32]::GetConsoleWindow(); if ($cw -ne [IntPtr]::Zero) { [ZmWin.U32]::ShowWindow($cw, 0) | Out-Null } } catch {}
function Focus-Chrome($tag) {
  try {
    $ids = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like ('*' + $tag + '*') } | ForEach-Object { $_.ProcessId }
    foreach ($id in $ids) {
      $h = (Get-Process -Id $id).MainWindowHandle
      if ($h -and $h -ne [IntPtr]::Zero) {
        [ZmWin.U32]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)   # a short Alt press - Windows then lets us move the focus
        [ZmWin.U32]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
        [ZmWin.U32]::ShowWindow($h, 9) | Out-Null
        [ZmWin.U32]::BringWindowToTop($h) | Out-Null
        [ZmWin.U32]::SetForegroundWindow($h) | Out-Null
        Log ('focus ' + $tag)
        return
      }
    }
  } catch {}
}
function Start-Kiosk {
  if (KioskProcs) { return }
  Start-Process -FilePath $Chrome -ArgumentList @('--kiosk', ('--user-data-dir="' + $kioskDir + '"'), '--no-first-run',
    '--disable-session-crashed-bubble', '--hide-crash-restore-bubble', '--noerrdialogs', '--disable-translate', '--autoplay-policy=no-user-gesture-required', $Page)
  Start-Sleep -Seconds 12; Focus-Chrome 'ZmanimKiosk'; Hide-Cursor
  Start-Sleep -Seconds 5; Focus-Chrome 'ZmanimKiosk'   # once more, in case Zoom's closing took the focus back
}

function Start-OBS([int]$wait = 0) {   # optional: OBS virtual camera with the synagogue logo
  if (Get-Process obs64 -ErrorAction SilentlyContinue) { return }   # opened by someone else - not ours to close
  foreach ($p in @("$env:ProgramFiles\obs-studio\bin\64bit\obs64.exe", "${env:ProgramFiles(x86)}\obs-studio\bin\64bit\obs64.exe")) {
    if (Test-Path $p) {
      Start-Process -FilePath $p -WorkingDirectory (Split-Path $p) -ArgumentList @('--startvirtualcam', '--minimize-to-tray', '--disable-shutdown-check')
      $script:obsOurs = $true
      Log 'OBS started'
      if ($wait -gt 0) { Start-Sleep -Seconds $wait }
      return
    }
  }
}

$liveDir = Join-Path $env:LOCALAPPDATA 'ZmanimLive'
function Open-Web($s) {   # web broadcast: separate full-screen Chrome window
  Start-Process -FilePath $Chrome -ArgumentList @('--kiosk', ('--user-data-dir="' + $liveDir + '"'), '--no-first-run',
    '--disable-session-crashed-bubble', '--hide-crash-restore-bubble', '--noerrdialogs', '--autoplay-policy=no-user-gesture-required', $s.Link)
  Log ('open web ' + $s.Start + ' ' + $s.Link)
  Start-Sleep -Seconds 10; Focus-Chrome 'ZmanimLive'; Hide-Cursor
}
function Close-Web {
  Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*ZmanimLive*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
}

function Resolve-ZoomLink($link) {   # short / redirect links (e.g. https://zoom.mydomain.com) -> the real zoom.us/j/... link
  if ($link -match 'zoom\.(us|com)/(j|w)/\d+') { return $link }
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri $link -MaximumRedirection 6 -TimeoutSec 20
    $final = ''
    try { $final = $r.BaseResponse.ResponseUri.AbsoluteUri } catch {}
    if (-not $final) { try { $final = $r.BaseResponse.RequestMessage.RequestUri.AbsoluteUri } catch {} }
    if ($final -match 'zoom\.(us|com)/(j|w)/\d+') { return $final }
    if ($r.Content -match '(https://[\w.-]*zoom\.(us|com)/(j|w)/\d+[^\s"''<>]*)') { return ($matches[1] -replace '&amp;', '&') }
  } catch { Log ('resolve failed: ' + $_) }
  return $link
}

function Join-Zoom($s) {
  $name = [uri]::EscapeDataString($s.Name)
  $s.Link = Resolve-ZoomLink $s.Link
  if ($s.Link -match '/(?:j|w)/(\d+)') {
    $conf = $matches[1]
    $pw = ''
    if ($s.Link -match '[?&]pwd=([^&#\s]+)') { $pw = '&pwd=' + $matches[1] }
    $url = 'zoommtg://zoom.us/join?action=join&confno=' + $conf + $pw + '&uname=' + $name
  } else {
    $url = $s.Link   # other link types - opened as is
  }
  Start-Process $url
  Log ('join ' + $s.Start + ' ' + $s.Link)
}

# Zoom meeting window -> full screen (Alt+F = Zoom's full-screen key). Only when it is not full screen already,
# so a Zoom that is set to open in full screen is not switched back.
function Fullscreen-Zoom {
  try {
    $h = [ZmWin.U32]::FindWindow('ZPContentViewWndClass', $null)   # the meeting window
    if ($h -eq [IntPtr]::Zero -or -not [ZmWin.U32]::IsWindowVisible($h)) { return $false }
    Add-Type -AssemblyName System.Windows.Forms
    $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $r = New-Object ZmWin.U32+RECT
    [ZmWin.U32]::GetWindowRect($h, [ref]$r) | Out-Null
    if ($r.L -le $b.Left -and $r.T -le $b.Top -and $r.R -ge $b.Right -and $r.B -ge $b.Bottom) { return $true }
    [ZmWin.U32]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [ZmWin.U32]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
    [ZmWin.U32]::ShowWindow($h, 9) | Out-Null; [ZmWin.U32]::BringWindowToTop($h) | Out-Null; [ZmWin.U32]::SetForegroundWindow($h) | Out-Null
    Start-Sleep -Milliseconds 400
    [ZmWin.U32]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)   # Alt down
    [ZmWin.U32]::keybd_event(0x46, 0, 0, [UIntPtr]::Zero)   # F
    [ZmWin.U32]::keybd_event(0x46, 0, 2, [UIntPtr]::Zero)
    [ZmWin.U32]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)   # Alt up
    Log 'zoom full screen'
    return $true
  } catch { return $false }
}

function Stop-OBS {   # closes OBS only if this helper opened it
  if (-not $script:obsOurs) { return }
  $script:obsOurs = $false
  $p = Get-Process obs64 -ErrorAction SilentlyContinue
  if (-not $p) { return }
  $p | ForEach-Object { try { $_.CloseMainWindow() | Out-Null } catch {} }
  Start-Sleep -Seconds 5
  Get-Process obs64 -ErrorAction SilentlyContinue | Stop-Process -Force
  Log 'OBS closed'
}

function Leave-Zoom {
  Get-Process Zoom | Stop-Process -Force
  Log 'leave'
}

function ZoomInstalled { return (Test-Path 'Registry::HKEY_CLASSES_ROOT\zoommtg') }
if (-not (ZoomInstalled)) { Log 'Zoom is not installed yet (zoommtg link not registered)' }
Log ('helper started for ' + $shul)
Start-Sleep -Seconds 15; Hide-Cursor   # the zmanim screen was just opened by zmanim-online.bat

while ($true) {
  if (((Get-Date) - $lastFetch).TotalMinutes -ge 2) { Fetch }
  $now = Get-Date
  $active = $null; $key = $null
  foreach ($s in $sessions) { $k = ActiveKey $s $now; if ($k) { $active = $s; $key = $k } }
  # OBS opens 2 minutes before a Zoom shiur, so the logo camera is ready when Zoom joins
  if (-not $active) {
    $soon = $false
    foreach ($s in $sessions) { if ($s.Type -eq 'zoom' -and $s.Obs -and (ActiveKey $s $now.AddMinutes(2))) { $soon = $true; Start-OBS } }
    if (-not $soon -and -not $current) { Stop-OBS }   # opened in advance but the shiur was cancelled
  }

  if ($active -and -not $done.ContainsKey($key) -and $active.Type -eq 'zoom' -and -not (ZoomInstalled)) {
    if (-not $done.ContainsKey('nozoom ' + $key)) { $done['nozoom ' + $key] = $true; Log 'shiur time, but Zoom is not installed - install Zoom from zoom.us/download' }
  }
  elseif ($active -and -not $done.ContainsKey($key)) {
    $done[$key] = $true
    $script:current = $key
    $script:currentType = $active.Type
    $script:hadKiosk = [bool](KioskProcs)   # was the zmanim screen open before the shiur? (only then it is reopened afterwards)
    Stop-Kiosk
    if ($active.Type -eq 'web') { Open-Web $active }
    else {
      if ($active.Obs) { Start-OBS 15 }   # normally already open from 2 minutes before
      Join-Zoom $active
      for ($i = 0; $i -lt 12; $i++) { Start-Sleep -Seconds 5; if (Fullscreen-Zoom) { break } }   # wait for the meeting window (up to a minute)
    }
  }
  elseif ($current -and $current -eq $key -and $currentType -eq 'zoom') { Fullscreen-Zoom | Out-Null }   # stays full screen (e.g. after the waiting room)
  elseif ($current -and $current -ne $key) {   # shiur time is over (or the shiur was deleted)
    $script:current = $null
    if ($currentType -eq 'web') { Close-Web } else { Leave-Zoom; Stop-OBS }
    Start-Sleep -Seconds 3
    if ($hadKiosk) { Start-Kiosk } else { Log 'zmanim screen was not open before the shiur - not reopened' }
  }
  Start-Sleep -Seconds 20
}
