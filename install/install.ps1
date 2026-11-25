<#
.SYNOPSIS
  윈도우 미니PC를 TV 셋톱박스로 설정한다(스펙 결정 13·15·16·17·23·24).

.DESCRIPTION
  관리자 계정에서 install.cmd 를 더블클릭하면 이 스크립트가 관리자 권한으로 실행된다.
  하는 일:
    1. 관리 프로그램(settop.exe)을 C:\Program Files\Settop 에 복사
    2. TV 전용 로컬 계정 만들기(없으면)
    3. 부팅 시 TV 계정 자동 로그인(동의를 받은 뒤에만)
    4. TV 계정 로그인 때 관리 프로그램 자동 실행. TV 계정의 첫 로그인 때 관리 프로그램이 셸 교체·알림 끄기를 넣는다
    5. 폰 리모컨용 방화벽 허용(개인 네트워크만)
    6. Edge·Chrome 정책: 첫 실행 안내·비밀번호 저장·알림 허용 질문 등 팝업 끄기
    7. 윈도우 업데이트가 사용 중에 다시 시작하지 않게, 새 계정 첫 로그인 안내 화면 끄기
    8. 전원: 입력 없이 30분이면 절전, 깨어날 때 로그인 화면 없음(-AlwaysOn 이면 절전·화면 끄기 없음)
    9. IR 장치(키보드로 인식됨)가 PC를 깨울 수 있게
   10. 바탕화면에 "TV 모드" 바로가기(PC 모드에서 돌아갈 때)

.PARAMETER TVUser      TV 전용 계정 이름(기본 TV)
.PARAMETER AlwaysOn    결정 17 대체 방식: 절전도 화면 끄기도 하지 않고 항상 런처를 띄워 둔다(IR 장치로 깨우기가 안 될 때)
.PARAMETER NoShell     셸 교체를 하지 않는다(탐색기를 두고 자동 실행 + 전체화면으로 덮는 대체 방식)
.PARAMETER AgentArgs   관리 프로그램 추가 인수, 띄어쓰기로 구분(예: '--lite --lock-idle=10m')
.PARAMETER EnableWake  IR 장치를 꽂은 뒤 '깨우기 허용'만 다시 설정한다
.PARAMETER Uninstall   설정을 되돌린다(TV 계정과 그 안의 로그인 정보는 지우지 않는다)
#>
[CmdletBinding()]
param(
  [string]$TVUser = 'TV',
  [switch]$AlwaysOn,
  [switch]$NoShell,
  [string]$AgentArgs = '',
  [switch]$EnableWake,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

# ---------- 관리자 권한으로 다시 실행 ----------
$me = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not ([Security.Principal.WindowsPrincipal]$me).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host '관리자 권한이 필요해요. 권한 요청 창에서 "예"를 눌러 주세요.'
  $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
  foreach ($kv in $PSBoundParameters.GetEnumerator()) {
    if ($kv.Value -is [switch]) { if ($kv.Value) { $argList += "-$($kv.Key)" } }
    else { $argList += "-$($kv.Key)"; $argList += "`"$($kv.Value)`"" }
  }
  Start-Process powershell.exe -Verb RunAs -ArgumentList $argList
  exit
}

# ---------- 상수 ----------
$InstallDir = Join-Path $env:ProgramFiles 'Settop'
$Exe        = Join-Path $InstallDir 'settop.exe'
$DataDir    = Join-Path $env:ProgramData 'Settop'
$RemotePort = 8781
$RunKey     = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run'
$RunName    = 'Settop'
$Winlogon   = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
$FwName     = 'Settop phone remote'
$Shortcut   = Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'TV 모드.lnk'

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
try { Start-Transcript -Path (Join-Path $DataDir 'install-log.txt') -Append | Out-Null } catch { }

# ---------- 출력 도우미 ----------
$script:stepNo = 0
function Step([string]$title) { $script:stepNo++; Write-Host ''; Write-Host "[$($script:stepNo)] $title" -ForegroundColor Cyan }
function Ok([string]$msg)    { Write-Host "    OK  $msg" -ForegroundColor Green }
function Info([string]$msg)  { Write-Host "        $msg" }
function Warn([string]$msg)  { Write-Host "    !!  $msg" -ForegroundColor Yellow }
function Ask([string]$q) {
  while ($true) {
    $a = Read-Host "    $q (Y/N)"
    if ($a -match '^[yY]') { return $true }
    if ($a -match '^[nN]') { return $false }
  }
}
function Finish {
  try { Stop-Transcript | Out-Null } catch { }
  Write-Host ''
  Read-Host '엔터를 누르면 창이 닫혀요'
  exit
}

function Set-Reg([string]$Path, [string]$Name, $Value, [string]$Type = 'DWord') {
  if (-not (Test-Path $Path)) { New-Item -Path $Path -Force | Out-Null }
  New-ItemProperty -Path $Path -Name $Name -Value $Value -PropertyType $Type -Force | Out-Null
}
function Remove-Reg([string]$Path, [string]$Name) {
  if (Test-Path $Path) { Remove-ItemProperty -Path $Path -Name $Name -ErrorAction SilentlyContinue }
}

# 브라우저 정책(첫 실행 안내, 비밀번호 저장, 알림 허용 질문, 로그인 권유 등 리모컨으로 닫기 어려운 팝업을 끈다)
$EdgePolicy = 'HKLM:\SOFTWARE\Policies\Microsoft\Edge'
$ChromePolicy = 'HKLM:\SOFTWARE\Policies\Google\Chrome'
$BrowserPolicies = @{
  $EdgePolicy = @{
    HideFirstRunExperience = 1; AutoImportAtFirstRun = 4; DefaultBrowserSettingEnabled = 0
    StartupBoostEnabled = 0; BackgroundModeEnabled = 0; PasswordManagerEnabled = 0
    DefaultNotificationsSetting = 2; DefaultGeolocationSetting = 2; AutoplayAllowed = 1
    TranslateEnabled = 0; BrowserSignin = 0; SyncDisabled = 1; HubsSidebarEnabled = 0
    EdgeShoppingAssistantEnabled = 0; ShowRecommendationsEnabled = 0; PromotionalTabsEnabled = 0
    SpotlightExperiencesAndRecommendationsEnabled = 0; UserFeedbackAllowed = 0
    PersonalizationReportingEnabled = 0; EdgeCollectionsEnabled = 0; FullscreenAllowed = 1
    RemoteDebuggingAllowed = 1; SpellcheckEnabled = 0
  }
  $ChromePolicy = @{
    DefaultBrowserSettingEnabled = 0; BackgroundModeEnabled = 0; PasswordManagerEnabled = 0
    DefaultNotificationsSetting = 2; DefaultGeolocationSetting = 2; AutoplayAllowed = 1
    TranslateEnabled = 0; BrowserSignin = 0; SyncDisabled = 1; MetricsReportingEnabled = 0
    PromotionsEnabled = 0; FullscreenAllowed = 1; RemoteDebuggingAllowed = 1; SpellcheckEnabled = 0
  }
}

# 윈도우 정책(업데이트 재시작 억제, 새 계정 첫 로그인 안내 끄기, 깨어날 때 비밀번호 없음)
$WinPolicies = @(
  @('HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU', 'NoAutoRebootWithLoggedOnUsers', 1),
  @('HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate', 'SetActiveHours', 1),
  @('HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate', 'ActiveHoursStart', 7),
  @('HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate', 'ActiveHoursEnd', 1),
  @('HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate', 'SetAutoRestartNotificationDisable', 1),
  @('HKLM:\SOFTWARE\Policies\Microsoft\Windows\OOBE', 'DisablePrivacyExperience', 1),
  @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System', 'EnableFirstLogonAnimation', 0),
  @('HKLM:\SOFTWARE\Policies\Microsoft\Windows\CloudContent', 'DisableSoftLanding', 1),
  @('HKLM:\SOFTWARE\Policies\Microsoft\Windows\CloudContent', 'DisableWindowsConsumerFeatures', 1),
  @('HKLM:\SOFTWARE\Policies\Microsoft\Power\PowerSettings\0e796bdb-100d-47d6-a2d5-f7d2daa51f51', 'ACSettingIndex', 0),
  @('HKLM:\SOFTWARE\Policies\Microsoft\Power\PowerSettings\0e796bdb-100d-47d6-a2d5-f7d2daa51f51', 'DCSettingIndex', 0)
)

# ---------- IR 장치 깨우기 허용 ----------
function Enable-Wake {
  $devs = @(powercfg /devicequery wake_programmable | Where-Object { $_ -match 'HID|Keyboard|키보드' })
  if ($devs.Count -eq 0) {
    Warn '깨우기를 설정할 키보드 장치를 찾지 못했어요. IR 장치를 꽂은 뒤 "install.cmd -EnableWake"를 다시 실행하세요.'
    return
  }
  foreach ($d in $devs) {
    powercfg /deviceenablewake "$d" | Out-Null
    Ok "깨우기 허용: $d"
  }
  Info '지금 깨우기가 켜진 장치:'
  powercfg /devicequery wake_armed | ForEach-Object { Info "  - $_" }
}

# ---------- TV 계정의 사용자 설정(셸) 지우기 ----------
function Remove-TVShell {
  $u = Get-LocalUser -Name $TVUser -ErrorAction SilentlyContinue
  if (-not $u) { return }
  $sid = $u.SID.Value
  $loaded = "Registry::HKEY_USERS\$sid"
  $winlogonRel = 'Software\Microsoft\Windows NT\CurrentVersion\Winlogon'
  if (Test-Path $loaded) {
    Remove-Reg "$loaded\$winlogonRel" 'Shell'
    Ok "TV 계정 셸 되돌림(로그인 중인 계정)"
    return
  }
  $profilePath = (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid" -ErrorAction SilentlyContinue).ProfileImagePath
  if (-not $profilePath -or -not (Test-Path "$profilePath\NTUSER.DAT")) { return }
  reg load "HKU\SettopTV" "$profilePath\NTUSER.DAT" | Out-Null
  try {
    Remove-Reg "Registry::HKEY_USERS\SettopTV\$winlogonRel" 'Shell'
    Ok 'TV 계정 셸 되돌림'
  } finally {
    [gc]::Collect()
    Start-Sleep -Milliseconds 500
    reg unload "HKU\SettopTV" | Out-Null
  }
}

# =====================================================================
Write-Host '========================================' -ForegroundColor Cyan
Write-Host '  TV 셋톱박스 설치' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan

if ($EnableWake) {
  Step 'IR 장치가 PC를 깨울 수 있게'
  Enable-Wake
  Finish
}

if ($Uninstall) {
  Step '설정 되돌리기'
  Get-Process settop -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Remove-Reg $RunKey $RunName; Ok '자동 실행 해제'
  Remove-TVShell
  if ((Get-ItemProperty $Winlogon -ErrorAction SilentlyContinue).DefaultUserName -eq $TVUser) {
    Set-Reg $Winlogon 'AutoAdminLogon' '0' 'String'
    Remove-Reg $Winlogon 'DefaultPassword'
    Ok '자동 로그인 해제(저장된 비밀번호 삭제)'
  }
  Get-NetFirewallRule -DisplayName $FwName -ErrorAction SilentlyContinue | Remove-NetFirewallRule; Ok '방화벽 규칙 삭제'
  foreach ($path in $BrowserPolicies.Keys) {
    foreach ($name in $BrowserPolicies[$path].Keys) { Remove-Reg $path $name }
  }
  Ok '브라우저 정책 삭제'
  if (Test-Path $Shortcut) { Remove-Item $Shortcut -Force }
  if (Test-Path $InstallDir) { Remove-Item $InstallDir -Recurse -Force -ErrorAction SilentlyContinue; Ok "$InstallDir 삭제" }
  Info "윈도우 업데이트·전원 설정과 TV 계정('$TVUser')은 그대로 두었어요. 계정은 '설정 > 계정 > 기타 사용자'에서 지울 수 있어요."
  Finish
}

# ---------- 0. 이 PC 정보 ----------
Step '이 PC 정보(스펙 기록용, 결과를 알려 주세요)'
$os = Get-CimInstance Win32_OperatingSystem
$cpu = (Get-CimInstance Win32_Processor | Select-Object -First 1).Name
$ramGB = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1)
Info "윈도우: $($os.Caption) ($($os.Version))"
Info "CPU: $cpu"
Info "RAM: $ramGB GB"
Info '절전 방식(powercfg /a):'
powercfg /a | Select-Object -First 8 | ForEach-Object { Info "  $_" }

$src = Join-Path $PSScriptRoot 'settop.exe'
if (-not (Test-Path $src)) { Warn "settop.exe 가 이 스크립트 옆에 없어요: $src"; Finish }
if ($env:USERNAME -ieq $TVUser) { Warn "지금 '$TVUser' 계정이에요. 관리자 계정에서 실행해 주세요."; Finish }

# ---------- 1. 파일 ----------
Step "관리 프로그램 복사 → $InstallDir"
Get-Process settop -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Copy-Item $src $Exe -Force
foreach ($f in @('install.ps1', 'install.cmd', 'pc-checklist.md')) {
  $p = Join-Path $PSScriptRoot $f
  if (Test-Path $p) { Copy-Item $p (Join-Path $InstallDir $f) -Force }
}
$agentArgList = @($AgentArgs -split '\s+' | Where-Object { $_ })
$info = [ordered]@{ tvUser = $TVUser; shell = [bool](-not $NoShell); args = $agentArgList }
[IO.File]::WriteAllText((Join-Path $DataDir 'install.json'), ($info | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
Ok "settop.exe 복사, 설치 정보 저장($DataDir\install.json)"

# ---------- 2. TV 계정 ----------
Step "TV 전용 계정 '$TVUser'"
$password = $null  # 자동 로그인에 쓸 비밀번호(SecureString). 비밀번호 없는 계정이면 빈 값
$user = Get-LocalUser -Name $TVUser -ErrorAction SilentlyContinue
if ($user) {
  Ok '이미 있는 계정을 씁니다'
  if ($user.PasswordRequired) {
    Info '이 계정에는 비밀번호가 있어요. 자동 로그인을 하려면 비밀번호가 필요해요.'
    $password = Read-Host "    '$TVUser' 비밀번호(입력 내용은 보이지 않아요)" -AsSecureString
  }
} else {
  Info '부모님이 TV로 쓸 전용 계정을 만들어요. 관리자 권한은 없습니다.'
  Info '  1) 비밀번호 없이 만들기 (권장: TV 전용 PC. 비밀번호 없는 계정은 네트워크로는 로그인할 수 없어요)'
  Info '  2) 비밀번호를 정해서 만들기 (자동 로그인을 위해 그 비밀번호가 레지스트리에 그대로 저장돼요)'
  $choice = ''
  while ($choice -notin @('1', '2')) { $choice = Read-Host '    고르세요 (1/2)' }
  if ($choice -eq '1') {
    New-LocalUser -Name $TVUser -NoPassword -AccountNeverExpires -Description 'TV 셋톱박스 전용' | Out-Null
  } else {
    $password = Read-Host "    '$TVUser' 비밀번호(입력 내용은 보이지 않아요)" -AsSecureString
    New-LocalUser -Name $TVUser -Password $password -AccountNeverExpires -PasswordNeverExpires -Description 'TV 셋톱박스 전용' | Out-Null
  }
  try { Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $TVUser -ErrorAction Stop } catch { }  # Users 그룹
  Ok "계정 '$TVUser' 만듦"
}

# ---------- 3. 자동 로그인 ----------
Step '부팅하면 TV 계정으로 자동 로그인'
Info "PC를 켜면 로그인 화면 없이 '$TVUser' 계정으로 들어가요."
if ($password) {
  Warn "자동 로그인을 위해 '$TVUser' 비밀번호가 레지스트리(HKLM ...\Winlogon\DefaultPassword)에 암호화 없이 저장돼요. 이 PC의 관리자는 읽을 수 있어요."
}
if (Ask '자동 로그인을 켤까요?') {
  $plain = ''
  if ($password) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
    try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  }
  Set-Reg $Winlogon 'AutoAdminLogon' '1' 'String'
  Set-Reg $Winlogon 'DefaultUserName' $TVUser 'String'
  Set-Reg $Winlogon 'DefaultDomainName' $env:COMPUTERNAME 'String'
  Set-Reg $Winlogon 'DefaultPassword' $plain 'String'
  Remove-Reg $Winlogon 'AutoLogonCount'
  Set-Reg 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device' 'DevicePasswordLessBuildVersion' 0
  $plain = $null
  Ok '자동 로그인 켬 (관리자 계정으로 들어가려면 부팅 중 Shift 키를 누르고 있거나, TV 화면에서 Ctrl+Alt+Del → 로그아웃)'
} else {
  Warn '자동 로그인을 켜지 않았어요. 부팅하면 로그인 화면이 떠요(성공 기준 1을 통과할 수 없어요).'
}

# ---------- 4. 자동 실행 ----------
Step 'TV 계정 로그인 때 관리 프로그램 자동 실행'
Set-Reg $RunKey $RunName "`"$Exe`" --autostart" 'String'
Ok '로그인 시 자동 실행 등록(관리자 계정에서는 실행되자마자 스스로 끝나요)'
if ($NoShell) {
  Info '셸 교체 안 함(-NoShell): 탐색기를 그대로 두고, 전체화면 브라우저로 덮어요.'
} else {
  Info "TV 계정의 첫 로그인 때 관리 프로그램이 탐색기 대신 셸이 되도록 설정해요. 두 번째 부팅부터 작업 표시줄·바탕화면이 아예 안 떠요."
}

# ---------- 5. 방화벽 ----------
Step "폰 리모컨 허용(TCP $RemotePort, 개인 네트워크)"
Get-NetFirewallRule -DisplayName $FwName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $FwName -Direction Inbound -Action Allow -Protocol TCP -LocalPort $RemotePort -Program $Exe -Profile Private | Out-Null
Ok '방화벽 규칙 추가'
$public = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object { $_.NetworkCategory -eq 'Public' })
foreach ($n in $public) {
  Warn "지금 네트워크 '$($n.Name)'이(가) '공용'이라 폰 리모컨이 막혀요."
  if (Ask "집 와이파이가 맞으면 '개인' 네트워크로 바꿀까요?") {
    Set-NetConnectionProfile -InterfaceIndex $n.InterfaceIndex -NetworkCategory Private
    Ok "'$($n.Name)' → 개인 네트워크"
  }
}

# ---------- 6. 브라우저 정책 ----------
Step 'Edge·Chrome 팝업 끄기(정책)'
foreach ($path in $BrowserPolicies.Keys) {
  foreach ($kv in $BrowserPolicies[$path].GetEnumerator()) { Set-Reg $path $kv.Key $kv.Value }
}
Ok '첫 실행 안내, 비밀번호 저장 질문, 알림·위치 허용 질문, 로그인 권유, 시작 부스트 끔'
Info "Edge 설정에 '조직에서 관리' 표시가 생기는데 정상이에요."

# ---------- 7. 윈도우 팝업·업데이트 ----------
Step '윈도우 업데이트 재시작·안내 화면 억제'
foreach ($p in $WinPolicies) { Set-Reg $p[0] $p[1] $p[2] }
Set-Reg $Winlogon 'EnableFirstLogonAnimation' 0
Ok '사용 시간(7시~새벽 1시)에는 업데이트로 다시 시작하지 않음, 새 계정 첫 로그인 안내·개인정보 설정 화면 끔'
Info '윈도우 Home에서는 일부 업데이트 정책이 무시될 수 있어요(체크리스트에서 확인).'

# ---------- 8. 전원 ----------
Step '전원'
powercfg /hibernate off | Out-Null
powercfg /change hibernate-timeout-ac 0 | Out-Null
if ($AlwaysOn) {
  powercfg /change standby-timeout-ac 0 | Out-Null
  powercfg /change monitor-timeout-ac 0 | Out-Null
  Ok '절전·화면 끄기 없음(-AlwaysOn, 스펙 결정 17)'
} else {
  powercfg /change standby-timeout-ac 30 | Out-Null
  powercfg /change monitor-timeout-ac 30 | Out-Null
  Ok '입력 없이 30분이면 절전(영상 재생 중에는 브라우저가 절전을 막아요)'
}
# 깨어날 때 로그인 화면 없음, USB 선택적 절전 끄기(IR 장치가 잠들지 않게)
powercfg /setacvalueindex SCHEME_CURRENT SUB_NONE CONSOLELOCK 0 | Out-Null
powercfg /setdcvalueindex SCHEME_CURRENT SUB_NONE CONSOLELOCK 0 | Out-Null
powercfg /setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0 | Out-Null
powercfg /setactive SCHEME_CURRENT | Out-Null
Ok '깨어날 때 로그인 화면 없음, USB 선택적 절전 끔, 최대 절전 끔'

# ---------- 9. 깨우기 ----------
Step 'IR 장치가 PC를 깨울 수 있게'
Enable-Wake

# ---------- 10. 바로가기 ----------
Step '바탕화면 "TV 모드" 바로가기(PC 모드에서 TV 화면으로 돌아갈 때)'
$ws = New-Object -ComObject WScript.Shell
# WScript 바로가기는 시스템 ANSI 코드페이지가 한글이 아니면(예: 1252) 한글 파일 이름으로 저장하지 못한다.
# 영문 이름으로 저장한 뒤 .NET으로 이름을 바꾼다.
$tmpLnk = Join-Path (Split-Path $Shortcut) 'settop-tv-mode.lnk'
$lnk = $ws.CreateShortcut($tmpLnk)
$lnk.TargetPath = $Exe
$lnk.Arguments = '--tv'
$lnk.WorkingDirectory = $InstallDir
$lnk.IconLocation = "$env:SystemRoot\System32\imageres.dll,190"
$lnk.Description = 'TV 화면(런처)으로 돌아가기'
$lnk.Save()
if (Test-Path -LiteralPath $Shortcut) { Remove-Item -LiteralPath $Shortcut -Force }
[IO.File]::Move($tmpLnk, $Shortcut)
Ok "$Shortcut"

# ---------- 끝 ----------
Write-Host ''
Write-Host '========================================' -ForegroundColor Green
Write-Host '  설치 끝' -ForegroundColor Green
Write-Host '========================================' -ForegroundColor Green
Info '다음 순서:'
Info '  1. PC를 다시 시작하면 TV 계정으로 들어가 런처가 떠요(첫 부팅은 작업 표시줄이 잠깐 보일 수 있어요).'
Info '  2. 한 번 더 다시 시작하면 작업 표시줄 없이 바로 런처가 떠요.'
Info '  3. docs/pc-checklist.md 순서대로 확인하고 결과를 알려 주세요.'
Info "설치 기록: $DataDir\install-log.txt / 관리 프로그램 기록: C:\Users\$TVUser\AppData\Local\Settop\settop.log"
Info '되돌리기: install.cmd -Uninstall'
if (Ask '지금 다시 시작할까요?') { Restart-Computer -Force }
Finish
