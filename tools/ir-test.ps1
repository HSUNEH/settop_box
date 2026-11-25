<#
.SYNOPSIS
  윈도우 PC에서 IR 장치 + Btv 리모컨을 버튼별로 시험한다.

.DESCRIPTION
  버튼마다 두 가지를 확인한다.
    IR  : IR 장치가 리모컨 신호를 받아 어떤 버튼인지 알아봤는지(USB 시리얼 "IR <코드>")
    키  : 윈도우가 그 버튼의 PC 키(config/keymap.json 의 pcKey)를 실제로 받았는지
  둘 다 ✔ 이면 그 버튼은 통과. 끝나면(Esc) 결과를 레포 루트 ir-test-result.txt 에 저장한다.

  이 창에 키가 들어와야 하므로 창을 클릭해 둔 채로 리모컨을 IR 장치 쪽으로 누른다.
  TV 외부입력 버튼은 TV 입력도 바뀌니 맨 마지막에 누른다.

.PARAMETER Port  COM 포트(생략하면 Arduino(VID 2341) 장치를 찾아 씀)
#>
param([string]$Port)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$root = Split-Path -Parent $PSScriptRoot
$keymapPath = Join-Path $root 'config\keymap.json'
$resultPath = Join-Path $root 'ir-test-result.txt'

# ---------- 포트 찾기 ----------
if (-not $Port) {
  $dev = Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Ports'" |
    Where-Object { $_.PNPDeviceID -match 'VID_2341' -and $_.Name -match '\((COM\d+)\)' } | Select-Object -First 1
  if (-not $dev) { Write-Host 'IR 장치를 찾지 못했어요. USB를 꽂았는지 확인하세요.' -ForegroundColor Red; Read-Host '엔터로 닫기'; exit 1 }
  $null = $dev.Name -match '\((COM\d+)\)'; $Port = $Matches[1]
}

# ---------- 키 매핑 ----------
$km = Get-Content $keymapPath -Raw -Encoding UTF8 | ConvertFrom-Json
$buttons = @()
foreach ($p in $km.buttons.PSObject.Properties) {
  $b = $p.Value
  # pcKey → 콘솔 키 이름 + 수식키
  $parts = $b.pcKey -split '\+'
  $key = $parts[-1]
  $mods = @($parts | Select-Object -SkipLast 1)
  $consoleKey = switch -Regex ($key) {
    '^ArrowUp$' { 'UpArrow' } '^ArrowDown$' { 'DownArrow' } '^ArrowLeft$' { 'LeftArrow' } '^ArrowRight$' { 'RightArrow' }
    '^Enter$' { 'Enter' } '^\d$' { "D$key" } '^[A-Za-z]$' { $key.ToUpper() } default { $key }
  }
  $buttons += [pscustomobject]@{
    Id = $p.Name; Label = $b.label; PcKey = $b.pcKey; Ir = $b.ir
    Key = $consoleKey; Ctrl = $mods -contains 'Ctrl'; Alt = $mods -contains 'Alt'; Shift = $mods -contains 'Shift'
    GotIr = $false; GotKey = $false
  }
}
$byIr = @{}; foreach ($b in $buttons) { if ($b.Ir) { $byIr[$b.Ir] = $b } }

# ---------- 화면 ----------
$events = New-Object System.Collections.Generic.List[string]
function Add-Event([string]$s) { $events.Add("$(Get-Date -Format 'HH:mm:ss')  $s"); while ($events.Count -gt 8) { $events.RemoveAt(0) } }
function Show-Screen {
  Clear-Host
  $done = @($buttons | Where-Object { $_.GotIr -and $_.GotKey }).Count
  Write-Host "리모컨 시험  ($Port)   통과 $done / $($buttons.Count)      Esc = 끝내고 저장" -ForegroundColor Cyan
  Write-Host '이 창을 클릭해 둔 채로, 리모컨을 IR 장치 쪽으로 향해 버튼을 하나씩 누르세요. 외부입력은 맨 마지막에.'
  Write-Host ''
  $half = [Math]::Ceiling($buttons.Count / 2)
  for ($i = 0; $i -lt $half; $i++) {
    foreach ($b in @($buttons[$i], $buttons[$i + $half])) {
      if (-not $b) { continue }
      $mark = if ($b.GotIr -and $b.GotKey) { '✔' } elseif ($b.GotIr -or $b.GotKey) { '△' } else { '·' }
      $color = if ($b.GotIr -and $b.GotKey) { 'Green' } elseif ($b.GotIr -or $b.GotKey) { 'Yellow' } else { 'DarkGray' }
      $ir = if ($b.GotIr) { 'IR✔' } else { 'IR ' }
      $k = if ($b.GotKey) { '키✔' } else { '키 ' }
      Write-Host ("  {0} {1,-12} {2} {3}   " -f $mark, $b.Label, $ir, $k) -ForegroundColor $color -NoNewline
    }
    Write-Host ''
  }
  Write-Host ''
  Write-Host '최근:' -ForegroundColor Cyan
  foreach ($e in $events) { Write-Host "  $e" }
}

# ---------- 시리얼 ----------
$sp = New-Object System.IO.Ports.SerialPort $Port, 115200
$sp.DtrEnable = $true; $sp.RtsEnable = $true; $sp.NewLine = "`n"
try { $sp.Open() } catch { Write-Host "포트 $Port 를 열 수 없어요(다른 프로그램이 쓰는 중?): $_" -ForegroundColor Red; Read-Host '엔터로 닫기'; exit 1 }
Start-Sleep -Milliseconds 300
$sp.WriteLine('run')   # 키를 실제로 보내는 모드
$sp.WriteLine('hello')

$buf = ''
$unknown = @{}
$dirty = $true
try {
  while ($true) {
    # 시리얼 줄
    if ($sp.BytesToRead -gt 0) {
      $buf += $sp.ReadExisting()
      while (($i = $buf.IndexOf("`n")) -ge 0) {
        $line = $buf.Substring(0, $i).Trim(); $buf = $buf.Substring($i + 1)
        if ($line -match '^READY (.+)') { Add-Event "장치 연결: $($Matches[1])"; $dirty = $true }
        elseif ($line -match '^IR (\S+)( R)?$') {
          if ($Matches[2]) { continue }  # 누르고 있는 동안의 반복
          $code = $Matches[1]
          if ($byIr.ContainsKey($code)) { $b = $byIr[$code]; $b.GotIr = $true; Add-Event "IR $code → $($b.Label)" }
          else { $unknown[$code] = 1 + [int]$unknown[$code]; Add-Event "IR $code → (모르는 코드)" }
          $dirty = $true
        }
        elseif ($line -eq 'OVERFLOW') { Add-Event 'IR 신호가 너무 김(다른 리모컨?)'; $dirty = $true }
      }
    }
    # 윈도우가 받은 키
    while ([Console]::KeyAvailable) {
      $k = [Console]::ReadKey($true)
      if ($k.Key -eq 'Escape') { throw 'done' }
      $m = $k.Modifiers
      $hit = $buttons | Where-Object {
        $_.Key -eq "$($k.Key)" -and
        $_.Ctrl -eq [bool]($m -band [ConsoleModifiers]::Control) -and
        $_.Alt -eq [bool]($m -band [ConsoleModifiers]::Alt) -and
        $_.Shift -eq [bool]($m -band [ConsoleModifiers]::Shift)
      } | Select-Object -First 1
      if ($hit) { $hit.GotKey = $true; Add-Event "키 $($hit.PcKey) → $($hit.Label)" }
      else { Add-Event "키 $m+$($k.Key) (매핑 없음)" }
      $dirty = $true
    }
    if ($dirty) { Show-Screen; $dirty = $false }
    Start-Sleep -Milliseconds 30
  }
} catch {
  if ("$_" -ne 'done') { Write-Host "오류: $_" -ForegroundColor Red }
} finally {
  if ($sp.IsOpen) { $sp.Close() }
}

# ---------- 결과 ----------
$out = @("리모컨 시험 결과 $(Get-Date -Format 'yyyy-MM-dd HH:mm')  포트 $Port", '')
foreach ($b in $buttons) {
  $s = if ($b.GotIr -and $b.GotKey) { '통과' } elseif ($b.GotIr) { 'IR만(키 안 들어옴)' } elseif ($b.GotKey) { '키만(IR 기록 없음)' } else { '안 누름/실패' }
  $out += ('{0,-9} {1,-12} {2,-18} {3}' -f $b.Id, $b.Label, $b.PcKey, $s)
}
if ($unknown.Count) { $out += ''; $out += '모르는 IR 코드: ' + (($unknown.GetEnumerator() | ForEach-Object { "$($_.Key) x$($_.Value)" }) -join ', ') }
$out | Set-Content -Path $resultPath -Encoding UTF8
Write-Host ''
Write-Host "결과 저장: $resultPath" -ForegroundColor Green
Read-Host '엔터로 닫기'
