// Btv 리모컨 IR → USB 키보드 (스펙 결정 2, 5)
//
// 보드: Arduino Pro Micro (ATmega32U4, 5V/16MHz) — arduino-cli FQBN arduino:avr:leonardo
// 배선: KY-022 S → 3번 핀, KY-022 가운데(+) → 2번 핀(여기서 HIGH로 전원 공급), KY-022 - → GND
//
// 하는 일
//  - IR 신호를 읽어 "IR <코드>" 줄을 USB 시리얼로 알린다(코드 읽기 도구 tools/ir-learn.js가 읽음).
//  - 코드가 keymap_gen.h(config/keymap.json에서 생성)에 있으면 그 버튼의 PC 키를 USB 키보드로 보낸다.
//  - PC가 절전 중이면 키 대신 USB 원격 깨우기를 보낸다(깨우는 누름은 키로 보내지 않음).
//  - 시리얼로 "learn"을 받으면 키를 보내지 않는다(코드 읽기 중 Mac에 글자가 입력되지 않게).
//    "run"을 받거나 시리얼 연결이 끊기면 다시 키를 보낸다.
//
// 시리얼 줄 형식(115200, 속도는 무관)
//   READY settop-ir <버전> buttons=<개수>
//   IR <코드>          새로 누름
//   IR <코드> R        누르고 있는 동안의 반복 신호
//   KEY <버튼 id>      키를 보냄
//   WAKE <버튼 id>     PC를 깨움
// 코드 형식: 알려진 규격은 "<규격>:<주소 16진>:<명령 16진>", 그 밖은 "<규격>:<원시값 16진>"

#include <Arduino.h>
#include <Keyboard.h>
#include <IRremote.hpp>

#include "keymap_gen.h"

#define FW_VERSION "1"
#define IR_PIN 3
#define IR_POWER_PIN 2

// 같은 코드가 이 시간 안에 다시 오면 반복으로 본다(NEC 반복 간격 약 108ms).
const unsigned long REPEAT_GAP_MS = 200;
// 방향키·지우기를 누르고 있을 때 반복을 시작하기까지와 반복 간격.
const unsigned long REPEAT_DELAY_MS = 450;
const unsigned long REPEAT_EVERY_MS = 120;

bool learnMode = false;
bool rawMode = false;  // "raw": 받은 신호의 원시 타이밍도 출력(진단용)
bool serialWasOpen = false;
char lineBuf[16];
uint8_t lineLen = 0;

int8_t lastButton = -1;
unsigned long lastFrameAt = 0;
unsigned long pressStartedAt = 0;
unsigned long lastRepeatSentAt = 0;

void formatCode(char *out, size_t n) {
  const IRData &d = IrReceiver.decodedIRData;
  // AVR에서 getProtocolString은 플래시 문자열을 돌려준다 → %S
  const char *proto = (const char *)getProtocolString(d.protocol);
  if (d.protocol == UNKNOWN || d.protocol == PULSE_DISTANCE || d.protocol == PULSE_WIDTH) {
    snprintf_P(out, n, PSTR("%S:%lX"), proto, (unsigned long)d.decodedRawData);
  } else {
    snprintf_P(out, n, PSTR("%S:%X:%X"), proto, d.address, d.command);
  }
}

int8_t findButton(const char *code) {
  for (uint8_t i = 0; i < KEYMAP_IR_COUNT; i++) {
    IrEntry e;
    memcpy_P(&e, &KEYMAP_IR[i], sizeof(e));
    if (strcmp_P(code, e.code) == 0) return e.button;
  }
  return -1;
}

void sendKey(int8_t b) {
  KeyEntry k;
  memcpy_P(&k, &KEYMAP_KEYS[b], sizeof(k));
  if (k.mods & MOD_CTRL) Keyboard.press(KEY_LEFT_CTRL);
  if (k.mods & MOD_ALT) Keyboard.press(KEY_LEFT_ALT);
  if (k.mods & MOD_SHIFT) Keyboard.press(KEY_LEFT_SHIFT);
  Keyboard.press(k.key);
  delay(12);
  Keyboard.releaseAll();
}

void printButton(const char *tag, int8_t b) {
  KeyEntry k;
  memcpy_P(&k, &KEYMAP_KEYS[b], sizeof(k));
  k.id[sizeof(k.id) - 1] = 0;  // k는 이미 RAM으로 복사됨
  Serial.print(tag);
  Serial.print(' ');
  Serial.println(k.id);
}

void handleSerial() {
  bool open = (bool)Serial;
  if (serialWasOpen && !open) { learnMode = false; rawMode = false; }  // 도구가 끝나면 다시 키를 보낸다
  if (!serialWasOpen && open) {
    Serial.print(F("READY settop-ir " FW_VERSION " buttons="));
    Serial.println(KEYMAP_IR_COUNT);
  }
  serialWasOpen = open;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c != '\n') {
      if (lineLen < sizeof(lineBuf) - 1) lineBuf[lineLen++] = c;
      continue;
    }
    lineBuf[lineLen] = 0;
    lineLen = 0;
    if (strcmp(lineBuf, "learn") == 0) { learnMode = true; Serial.println(F("MODE learn")); }
    else if (strcmp(lineBuf, "run") == 0) { learnMode = false; rawMode = false; Serial.println(F("MODE run")); }
    else if (strcmp(lineBuf, "raw") == 0) { rawMode = true; Serial.println(F("MODE raw")); }
    else if (strcmp(lineBuf, "hello") == 0) {
      Serial.print(F("READY settop-ir " FW_VERSION " buttons="));
      Serial.println(KEYMAP_IR_COUNT);
    }
  }
}

void setup() {
  pinMode(IR_POWER_PIN, OUTPUT);
  digitalWrite(IR_POWER_PIN, HIGH);
  delay(50);
  Serial.begin(115200);
  Keyboard.begin();
  IrReceiver.begin(IR_PIN, DISABLE_LED_FEEDBACK);
}

void loop() {
  handleSerial();
  if (!IrReceiver.decode()) return;

  if (rawMode && Serial) {
    Serial.print(F("RAW len="));
    Serial.print(IrReceiver.decodedIRData.rawlen);
    Serial.print(F(" flags=0x"));
    Serial.print(IrReceiver.decodedIRData.flags, HEX);
    Serial.print(F(" bits="));
    Serial.println(IrReceiver.decodedIRData.numberOfBits);
    IrReceiver.printIRResultRawFormatted(&Serial, true);
  }
  if (IrReceiver.decodedIRData.flags & IRDATA_FLAGS_WAS_OVERFLOW) {
    if (Serial) Serial.println(F("OVERFLOW"));
    IrReceiver.resume();
    return;
  }

  char code[24];
  formatCode(code, sizeof(code));
  bool flagRepeat = IrReceiver.decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT;
  IrReceiver.resume();

  unsigned long now = millis();
  int8_t b = findButton(code);
  bool repeat = flagRepeat || (b >= 0 && b == lastButton && now - lastFrameAt < REPEAT_GAP_MS);

  if (Serial) {
    Serial.print(F("IR "));
    Serial.print(code);
    Serial.println(repeat ? F(" R") : F(""));
  }
  if (b < 0) return;  // 매핑 안 된 신호(다른 리모컨, 블루투스 전용 버튼 등)

  if (repeat && b != lastButton) return;  // 다른 버튼의 반복 신호처럼 보이면 무시
  lastFrameAt = now;
  if (learnMode) { lastButton = b; return; }

  if (!repeat) {
    lastButton = b;
    pressStartedAt = now;
    lastRepeatSentAt = now;
    if (USBDevice.isSuspended()) {
      USBDevice.wakeupHost();
      if (Serial) printButton("WAKE", b);
      return;
    }
    sendKey(b);
    if (Serial) printButton("KEY", b);
    return;
  }

  KeyEntry k;
  memcpy_P(&k, &KEYMAP_KEYS[b], sizeof(k));
  if (!k.repeat || USBDevice.isSuspended()) return;
  if (now - pressStartedAt < REPEAT_DELAY_MS || now - lastRepeatSentAt < REPEAT_EVERY_MS) return;
  lastRepeatSentAt = now;
  sendKey(b);
}
