#!/usr/bin/env node
// IR 코드 읽기: Btv 리모컨 버튼을 하나씩 눌러 IR 코드를 config/keymap.json의 "ir"에 기록한다(스펙 결정 5).
//
//   node tools/ir-learn.js                 모든 버튼 차례로
//   node tools/ir-learn.js --missing       아직 코드가 없는 버튼만
//   node tools/ir-learn.js --only home,back
//   node tools/ir-learn.js --monitor       받은 신호만 계속 보여 줌(기록 안 함). --raw를 붙이면 원시 타이밍까지
//   node tools/ir-learn.js --monitor --live  키를 실제로 보내면서 받은 신호·보낸 키를 보여 줌
//   --port /dev/cu.usbmodemXXXX            포트 직접 지정(생략하면 자동)
//
// 버튼마다 두 번 눌러 같은 코드가 나오면 기록한다. 30초 동안 아무 신호가 없거나 Enter를 누르면 건너뛴다.
// 기록은 버튼 하나마다 바로 저장하므로 중간에 멈춰도 그때까지 모은 건 남는다(Ctrl+C로 중단).
// macOS·리눅스용(시리얼을 파일로 연다).
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const KEYMAP = path.join(ROOT, 'config', 'keymap.json');

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const has = (name) => args.includes(name);

function findPort() {
  const p = opt('--port');
  if (p) return p;
  const list = fs.readdirSync('/dev').filter((f) => /^(cu\.usbmodem|ttyACM)/.test(f));
  if (!list.length) {
    console.error('IR 장치를 찾지 못했어요. USB를 꽂았는지 확인하세요.');
    process.exit(1);
  }
  return '/dev/' + list[0];
}

// ---- 시리얼 ----
const port = findPort();
const fd = fs.openSync(port, 'r+');
spawnSync('stty', ['raw', '-echo', '115200'], { stdio: [fd, 'inherit', 'inherit'] });

const waiters = [];
let buf = '';
function onLine(line) {
  if (has('--verbose')) console.log('  <', line);
  for (const w of waiters.slice()) w(line);
}
(function readLoop() {
  const chunk = Buffer.alloc(256);
  fs.read(fd, chunk, 0, chunk.length, null, (err, n) => {
    if (err) {
      console.error('\n시리얼 읽기 실패:', err.message, '— USB가 빠졌나요?');
      process.exit(1);
    }
    buf += chunk.toString('utf8', 0, n);
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line) onLine(line);
    }
    readLoop();
  });
})();
const send = (s) => fs.writeSync(fd, s + '\n');

function waitLine(test, ms) {
  return new Promise((resolve) => {
    let timer;
    const w = (line) => {
      const m = test(line);
      if (m === undefined || m === null || m === false) return;
      done(m);
    };
    const done = (v) => {
      clearTimeout(timer);
      waiters.splice(waiters.indexOf(w), 1);
      skipHandlers.delete(done);
      resolve(v);
    };
    waiters.push(w);
    skipHandlers.add(done);
    timer = setTimeout(() => done(null), ms);
  });
}

// ---- 키보드(Enter = 건너뛰기) ----
const skipHandlers = new Set();
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
  process.stdin.on('data', (d) => {
    const s = d.toString();
    if (s === '\u0003') quit(130);
    if (s === '\r' || s === '\n') for (const h of [...skipHandlers]) h('SKIP');
  });
}

function quit(code) {
  try { send('run'); } catch (_) {}
  console.log('');
  process.exit(code || 0);
}
process.on('SIGINT', () => quit(130));

// ---- keymap.json (줄 단위로 "ir" 값만 바꿔 정렬을 지킨다) ----
function readKeymap() {
  return JSON.parse(fs.readFileSync(KEYMAP, 'utf8'));
}
function saveIr(id, value) {
  const text = fs.readFileSync(KEYMAP, 'utf8');
  const re = new RegExp(`^(\\s*"${id}":\\s*\\{.*"ir":\\s*)(null|"[^"]*"|\\[[^\\]]*\\])(\\s*\\}.*)$`, 'm');
  if (!re.test(text)) throw new Error(`keymap.json에서 ${id} 줄을 못 찾음`);
  fs.writeFileSync(KEYMAP, text.replace(re, (_, a, _old, c) => a + JSON.stringify(value) + c));
}

// 반복 신호와, 규격을 알 수 없는 신호(잡음·끊긴 신호, 누를 때마다 값이 달라짐)는 무시한다.
// 규격을 모르는 리모컨이면 --allow-unknown으로 받는다.
const UNDECODED = /^(UNKNOWN|PulseDistance|PulseWidth):/;
const irLine = (line) => {
  const m = /^IR (\S+)( R)?$/.exec(line);
  if (!m || m[2]) return null;
  if (UNDECODED.test(m[1]) && !has('--allow-unknown')) return null;
  return m[1];
};

async function nextPress(ms, after) {
  // 같은 누름에서 나온 신호가 늦게 들어오는 경우를 거른다
  const since = Date.now();
  for (;;) {
    const left = ms - (Date.now() - since);
    if (left <= 0) return null;
    const c = await waitLine((l) => irLine(l), left);
    if (c === 'SKIP' || c === null) return c;
    if (after && c === after.code && Date.now() - after.at < 400) continue;
    return { code: c, at: Date.now() };
  }
}

async function main() {
  const ready = waitLine((l) => (l.startsWith('READY') ? l : null), 3000);
  send('hello');
  const r = await ready;
  if (!r || r === 'SKIP') {
    console.error(`${port}에서 펌웨어 응답이 없어요. 펌웨어를 올렸나요? (npm run firmware:flash)`);
    quit(1);
  }
  if (!has('--live')) send('learn');
  console.log(`연결됨: ${port} (${r})`);
  console.log(has('--live') ? '장치가 키를 보내는 중이에요(KEY 줄 = 보낸 키).\n' : '코드를 읽는 동안에는 장치가 키를 보내지 않아요.\n');

  if (has('--monitor')) {
    const raw = has('--raw');
    if (raw) send('raw');
    console.log('리모컨 버튼을 눌러 보세요. 끝내려면 Ctrl+C.');
    waiters.push((l) => {
      if (raw || has('--live')) console.log(l);
      else if (l.startsWith('IR ')) console.log(l.slice(3));
    });
    return;
  }

  const keymap = readKeymap();
  let ids = Object.keys(keymap.buttons);
  const only = opt('--only');
  if (only) ids = only.split(',').map((s) => s.trim());
  if (has('--missing')) ids = ids.filter((id) => keymap.buttons[id].ir == null);

  const result = { ok: [], skipped: [] };
  for (const id of ids) {
    const b = keymap.buttons[id];
    if (!b) { console.log(`모르는 버튼: ${id}`); continue; }
    let done = false;
    for (let attempt = 0; attempt < 3 && !done; attempt++) {
      process.stdout.write(`▶ [${b.label}] 버튼을 누르세요 (건너뛰기: Enter)  `);
      const first = await nextPress(30000);
      if (!first || first === 'SKIP') { console.log(first ? '건너뜀' : '시간 초과, 건너뜀'); break; }
      const owner = Object.entries(readKeymap().buttons).find(
        ([oid, ob]) => oid !== id && (Array.isArray(ob.ir) ? ob.ir.includes(first.code) : ob.ir === first.code),
      );
      if (owner) {
        console.log(`\n  ${first.code} 는 이미 [${owner[1].label}] 코드예요. 다른 버튼을 누른 것 같아요. 다시.`);
        continue;
      }
      process.stdout.write(`${first.code}  → 한 번 더  `);
      const second = await nextPress(15000, first);
      if (!second || second === 'SKIP') { console.log(second ? '건너뜀' : '시간 초과, 건너뜀'); break; }
      if (second.code !== first.code) {
        console.log(`\n  두 번이 다르게 읽혔어요(${first.code} / ${second.code}). 다시.`);
        continue;
      }
      saveIr(id, first.code);
      console.log('✓ 저장');
      done = true;
    }
    (done ? result.ok : result.skipped).push(id);
  }

  console.log(`\n저장 ${result.ok.length}개, 못 읽음 ${result.skipped.length}개`);
  if (result.skipped.length) {
    console.log('못 읽은 버튼: ' + result.skipped.map((id) => keymap.buttons[id].label).join(', '));
    console.log('다시 하려면: node tools/ir-learn.js --missing');
  }
  console.log('펌웨어에 넣으려면: npm run firmware:flash');
  quit(0);
}

main().catch((e) => {
  console.error(e.message);
  quit(1);
});
