# 윈도우에서 IR 장치 펌웨어 올리기(Mac은 tools/firmware.sh).
# 사용: powershell -File tools\firmware-flash.ps1 -Avrdude <avrdude 폴더> -Hex <settop_ir.ino.hex>
# arduino-cli upload 는 부트로더 포트가 다시 뜨자마자 접속해 실패할 수 있어서, 직접 1200bps로 리셋하고 기다린 뒤 avrdude 를 부른다.
param([Parameter(Mandatory)][string]$Avrdude, [Parameter(Mandatory)][string]$Hex)
$ErrorActionPreference = 'Stop'

function Get-IrPorts {
  Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Ports'" |
    Where-Object { $_.PNPDeviceID -match 'VID_(2341|2A03|1B4F)' -and $_.Name -match '\((COM\d+)\)' } |
    ForEach-Object { $null = $_.Name -match '\((COM\d+)\)'; [pscustomobject]@{ Port = $Matches[1]; Id = $_.PNPDeviceID } }
}

$app = @(Get-IrPorts)[0]
if (-not $app) { throw 'IR 장치를 찾지 못했어요. USB를 꽂았는지 확인하세요.' }
Write-Host "펌웨어 포트: $($app.Port) $($app.Id)"
$sp = New-Object IO.Ports.SerialPort $app.Port, 1200
$sp.DtrEnable = $true; $sp.Open(); Start-Sleep -Milliseconds 100; $sp.DtrEnable = $false; $sp.Close()

$boot = $null
$end = (Get-Date).AddSeconds(7)
while (-not $boot -and (Get-Date) -lt $end) {
  Start-Sleep -Milliseconds 200
  $boot = @(Get-IrPorts | Where-Object { $_.Id -ne $app.Id })[0]
}
if (-not $boot) { throw '부트로더 포트를 찾지 못했어요. USB를 뽑았다 다시 꽂고 다시 해 보세요.' }
Write-Host "부트로더 포트: $($boot.Port) $($boot.Id)"
Start-Sleep -Milliseconds 1500
& "$Avrdude\bin\avrdude.exe" "-C$Avrdude\etc\avrdude.conf" -patmega32u4 -cavr109 "-P$($boot.Port)" -b57600 -D "-Uflash:w:${Hex}:i"
if ($LASTEXITCODE -ne 0) { throw "avrdude 실패($LASTEXITCODE)" }
Write-Host '업로드 완료'
