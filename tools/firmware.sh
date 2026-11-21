#!/bin/sh
# IR 장치 펌웨어 빌드·업로드. 사용: sh tools/firmware.sh [포트]   (포트 생략 시 /dev/cu.usbmodem* 자동)
# 필요: brew install arduino-cli && arduino-cli core install arduino:avr && arduino-cli lib install IRremote@4.7.1 Keyboard
set -e
cd "$(dirname "$0")/.."
node tools/gen-firmware-keymap.js
FQBN=arduino:avr:leonardo
arduino-cli compile --fqbn "$FQBN" \
  --build-property 'build.usb_product="Settop IR"' \
  --build-property 'build.usb_manufacturer="Settop"' \
  firmware/settop_ir
[ "$1" = "--compile-only" ] && exit 0
PORT="$1"
[ -z "$PORT" ] && PORT=$(ls /dev/cu.usbmodem* 2>/dev/null | head -1)
[ -z "$PORT" ] && { echo "IR 장치를 찾지 못했어요. USB를 꽂았는지 확인하세요."; exit 1; }
# arduino-cli upload는 macOS에서 부트로더 포트가 같은 이름으로 다시 뜨자마자 접속해 실패한다.
# 그래서 직접 1200bps로 리셋하고 1.5초 기다린 뒤 avrdude를 부른다(부트로더는 약 8초 동안 기다림).
OUT=$(arduino-cli compile --fqbn "$FQBN" --show-properties firmware/settop_ir)
AVRDUDE=$(echo "$OUT" | sed -n 's/^runtime.tools.avrdude.path=//p')
HEX=$(arduino-cli compile --fqbn "$FQBN" \
  --build-property 'build.usb_product="Settop IR"' \
  --build-property 'build.usb_manufacturer="Settop"' \
  --output-dir "${TMPDIR:-/tmp}/settop-ir-build" firmware/settop_ir >/dev/null && echo "${TMPDIR:-/tmp}/settop-ir-build/settop_ir.ino.hex")
# 부트로더는 다른 이름의 포트로 뜰 수 있다(펌웨어: usbmodemHIDPC1, 부트로더: usbmodem2101 등).
stty -f "$PORT" 1200 2>/dev/null || stty -F "$PORT" 1200 2>/dev/null || true
BOOT=""
for i in $(seq 1 25); do
  sleep 0.2
  for p in /dev/cu.usbmodem* /dev/ttyACM*; do
    [ -e "$p" ] || continue
    if [ "$p" != "$PORT" ] || [ "$i" -gt 5 ]; then BOOT="$p"; break; fi
  done
  [ -n "$BOOT" ] && break
done
[ -z "$BOOT" ] && { echo "부트로더 포트를 찾지 못했어요. USB를 뽑았다 다시 꽂고 다시 해 보세요."; exit 1; }
sleep 1.5
"$AVRDUDE/bin/avrdude" -C"$AVRDUDE/etc/avrdude.conf" -patmega32u4 -cavr109 -P"$BOOT" -b57600 -D -Uflash:w:"$HEX":i
echo "업로드 완료 ($PORT)"
