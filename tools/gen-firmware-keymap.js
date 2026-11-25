#!/usr/bin/env node
// config/keymap.json → firmware/settop_ir/keymap_gen.h (스펙 결정 5)
// 버튼마다 PC 키와, 코드 읽기로 모은 IR 코드("ir": 문자열 또는 문자열 배열, 미수집이면 null)를 펌웨어 표로 만든다.
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'config', 'keymap.json');
const OUT = path.join(ROOT, 'firmware', 'settop_ir', 'keymap_gen.h');

// 누르고 있으면 반복해서 보내는 버튼
const REPEAT = new Set(['up', 'down', 'left', 'right', 'star', 'vol_up', 'vol_down']);

const NAMED = {
  ArrowUp: 'KEY_UP_ARROW',
  ArrowDown: 'KEY_DOWN_ARROW',
  ArrowLeft: 'KEY_LEFT_ARROW',
  ArrowRight: 'KEY_RIGHT_ARROW',
  Enter: 'KEY_RETURN',
};

function parseKey(spec, id) {
  const parts = spec.split('+');
  const key = parts.pop();
  const mods = [];
  for (const m of parts) {
    const l = m.toLowerCase();
    if (l === 'ctrl') mods.push('MOD_CTRL');
    else if (l === 'alt') mods.push('MOD_ALT');
    else if (l === 'shift') mods.push('MOD_SHIFT');
    else throw new Error(`${id}: 펌웨어가 모르는 수식키 ${m}`);
  }
  let k;
  if (NAMED[key]) k = NAMED[key];
  else if (/^[A-Za-z]$/.test(key)) k = `'${key.toLowerCase()}'`;
  else if (/^[0-9]$/.test(key)) k = `'${key}'`;
  else throw new Error(`${id}: 펌웨어가 모르는 키 ${key}`);
  return { key: k, mods: mods.length ? mods.join(' | ') : '0' };
}

function cstr(s) {
  if (!/^[A-Za-z0-9_:]+$/.test(s)) throw new Error(`이상한 IR 코드: ${s}`);
  return `"${s}"`;
}

function generate(keymap) {
  const ids = Object.keys(keymap.buttons);
  const keys = [];
  const irs = [];
  const seen = new Map();
  ids.forEach((id, i) => {
    const b = keymap.buttons[id];
    if (id.length > 11) throw new Error(`버튼 id가 너무 김: ${id}`);
    const { key, mods } = parseKey(b.pcKey, id);
    keys.push(`  {"${id}", ${key}, ${mods}, ${REPEAT.has(id) ? 1 : 0}},`);
    const codes = b.ir == null ? [] : Array.isArray(b.ir) ? b.ir : [b.ir];
    for (const c of codes) {
      if (seen.has(c)) throw new Error(`IR 코드 ${c}가 ${seen.get(c)}와 ${id}에 겹침`);
      seen.set(c, id);
      irs.push({ i, c, name: `IR_${irs.length}` });
    }
  });
  if (ids.length > 127) throw new Error('버튼이 너무 많음');

  return `// 자동 생성 파일 — 고치지 말 것. 원본: config/keymap.json, 생성: node tools/gen-firmware-keymap.js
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
${keys.join('\n')}
};

${irs.map((r) => `const char ${r.name}[] PROGMEM = ${cstr(r.c)};`).join('\n')}

const IrEntry KEYMAP_IR[] PROGMEM = {
${irs.length ? irs.map((r) => `  {${r.name}, ${r.i}},  // ${ids[r.i]}`).join('\n') : '  {0, -1},  // 아직 수집한 코드가 없음'}
};
const uint8_t KEYMAP_IR_COUNT = ${irs.length};
`;
}

if (require.main === module) {
  const keymap = JSON.parse(fs.readFileSync(SRC, 'utf8'));
  const out = generate(keymap);
  fs.writeFileSync(OUT, out);
  const n = (out.match(/^const char IR_/gm) || []).length;
  console.log(`${path.relative(ROOT, OUT)} 생성: 버튼 ${Object.keys(keymap.buttons).length}개, IR 코드 ${n}개`);
}

module.exports = { generate };
