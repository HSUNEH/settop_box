// 자동 생성 파일 — 고치지 말 것. 원본: config/keymap.json, 생성: node tools/gen-firmware-keymap.js
#pragma once
#include <avr/pgmspace.h>

#define MOD_CTRL 1
#define MOD_ALT 2
#define MOD_SHIFT 4

struct KeyEntry {
  char id[12];
  uint8_t key;
  uint8_t mods;
  uint8_t repeat;
};

struct IrEntry {
  const char *code;  // PROGMEM
  int8_t button;     // KEYMAP_KEYS 번호
};

const KeyEntry KEYMAP_KEYS[] PROGMEM = {
  {"up", KEY_UP_ARROW, 0, 1},
  {"down", KEY_DOWN_ARROW, 0, 1},
  {"left", KEY_LEFT_ARROW, 0, 1},
  {"right", KEY_RIGHT_ARROW, 0, 1},
  {"ok", KEY_RETURN, 0, 0},
  {"back", 'b', MOD_CTRL | MOD_ALT | MOD_SHIFT, 0},
  {"exit", 'x', MOD_CTRL | MOD_ALT | MOD_SHIFT, 0},
  {"home", 'h', MOD_CTRL | MOD_ALT | MOD_SHIFT, 0},
  {"shortcut", 's', MOD_CTRL | MOD_ALT | MOD_SHIFT, 0},
  {"input", 'i', MOD_CTRL | MOD_ALT | MOD_SHIFT, 0},
  {"rewind", 'r', MOD_CTRL | MOD_ALT | MOD_SHIFT, 0},
  {"forward", 'f', MOD_CTRL | MOD_ALT | MOD_SHIFT, 0},
  {"ch_up", 'u', MOD_CTRL | MOD_ALT | MOD_SHIFT, 0},
  {"ch_down", 'd', MOD_CTRL | MOD_ALT | MOD_SHIFT, 0},
  {"vol_up", 'v', MOD_CTRL | MOD_ALT | MOD_SHIFT, 1},
  {"vol_down", 'n', MOD_CTRL | MOD_ALT | MOD_SHIFT, 1},
  {"star", 'k', MOD_CTRL | MOD_ALT | MOD_SHIFT, 1},
  {"hash", 'm', MOD_CTRL | MOD_ALT | MOD_SHIFT, 0},
  {"num1", '1', 0, 0},
  {"num2", '2', 0, 0},
  {"num3", '3', 0, 0},
  {"num4", '4', 0, 0},
  {"num5", '5', 0, 0},
  {"num6", '6', 0, 0},
  {"num7", '7', 0, 0},
  {"num8", '8', 0, 0},
  {"num9", '9', 0, 0},
  {"num0", '0', 0, 0},
};

const char IR_0[] PROGMEM = "NEC:80:49";
const char IR_1[] PROGMEM = "NEC:80:4A";
const char IR_2[] PROGMEM = "NEC:80:4B";
const char IR_3[] PROGMEM = "NEC:80:4C";
const char IR_4[] PROGMEM = "NEC:80:46";
const char IR_5[] PROGMEM = "NEC:80:4E";
const char IR_6[] PROGMEM = "NEC:80:34";
const char IR_7[] PROGMEM = "NEC:80:2";
const char IR_8[] PROGMEM = "NEC:80:58";
const char IR_9[] PROGMEM = "NEC:4:B";
const char IR_10[] PROGMEM = "NEC:80:60";
const char IR_11[] PROGMEM = "NEC:80:63";
const char IR_12[] PROGMEM = "NEC:80:40";
const char IR_13[] PROGMEM = "NEC:80:41";
const char IR_14[] PROGMEM = "NEC:80:43";
const char IR_15[] PROGMEM = "NEC:80:42";
const char IR_16[] PROGMEM = "NEC:80:2A";
const char IR_17[] PROGMEM = "NEC:80:2B";
const char IR_18[] PROGMEM = "NEC:80:21";
const char IR_19[] PROGMEM = "NEC:80:22";
const char IR_20[] PROGMEM = "NEC:80:23";
const char IR_21[] PROGMEM = "NEC:80:24";
const char IR_22[] PROGMEM = "NEC:80:25";
const char IR_23[] PROGMEM = "NEC:80:26";
const char IR_24[] PROGMEM = "NEC:80:27";
const char IR_25[] PROGMEM = "NEC:80:28";
const char IR_26[] PROGMEM = "NEC:80:29";
const char IR_27[] PROGMEM = "NEC:80:20";

const IrEntry KEYMAP_IR[] PROGMEM = {
  {IR_0, 0},  // up
  {IR_1, 1},  // down
  {IR_2, 2},  // left
  {IR_3, 3},  // right
  {IR_4, 4},  // ok
  {IR_5, 5},  // back
  {IR_6, 6},  // exit
  {IR_7, 7},  // home
  {IR_8, 8},  // shortcut
  {IR_9, 9},  // input
  {IR_10, 10},  // rewind
  {IR_11, 11},  // forward
  {IR_12, 12},  // ch_up
  {IR_13, 13},  // ch_down
  {IR_14, 14},  // vol_up
  {IR_15, 15},  // vol_down
  {IR_16, 16},  // star
  {IR_17, 17},  // hash
  {IR_18, 18},  // num1
  {IR_19, 19},  // num2
  {IR_20, 20},  // num3
  {IR_21, 21},  // num4
  {IR_22, 22},  // num5
  {IR_23, 23},  // num6
  {IR_24, 24},  // num7
  {IR_25, 25},  // num8
  {IR_26, 26},  // num9
  {IR_27, 27},  // num0
};
const uint8_t KEYMAP_IR_COUNT = 28;
