// node tests/hangul.test.js
'use strict';
const assert = require('assert');
const { Composer } = require('../inject/hangul.js');

let clock = 0;
const now = () => clock;

// 토큰: 숫자 = 키, '>' = 오른쪽(연타 끊기/띄어쓰기), '*' = 지우기, '#' = 모드, '~' = 1.3초 기다림
function type(seq, opts) {
  clock = 0;
  const c = new Composer((opts && opts.initial) || '', (opts && opts.mode) || 'ko', now);
  for (const t of seq.split(' ').filter(Boolean)) {
    clock += 100;
    if (t === '>') c.next();
    else if (t === '*') c.del();
    else if (t === '#') c.nextMode();
    else if (t === '~') clock += 1300;
    else if (t.startsWith('+')) c.insert(t.slice(1));
    else for (const k of t) { clock += 100; c.press(k); }
  }
  return c;
}

const cases = [
  // [입력, 기대값, 설명]
  ['0 12 5 > 5 221 0 8 8 12 8 211 0 223', '안녕하세요', '기본 문장(같은 키 이어쓰기는 > 로 끊기)'],
  ['0 12 5 ~ 5 221 0', '안녕', '같은 키 이어쓰기는 1.2초 기다려도 된다'],
  ['4', 'ㄱ', '자음 하나'],
  ['4 4', 'ㅋ', '연타 순환 ㄱ→ㅋ'],
  ['4 4 4', 'ㄲ', '연타 순환 ㄱ→ㅋ→ㄲ'],
  ['4 4 4 4', 'ㄱ', '연타 순환이 처음으로 돌아온다'],
  ['4 12', '가', 'ㄱ+ㅏ'],
  ['4 12 4', '각', '받침'],
  ['4 12 4 1', '가기', '받침이 다음 글자로 넘어간다'],
  ['6 12 6 6', '닽', '받침 연타 ㄷ→ㅌ'],
  ['6 12 6 6 6', '다ㄸ', 'ㄸ은 받침이 될 수 없다'],
  ['5 23 5 5 4', '놁', '겹받침 ㄺ'],
  ['5 23 5 5 4 1', '놀기', '겹받침 뒤 모음이면 뒤 자음만 넘어간다'],
  ['0 3 2 2 1', '워', 'ㅝ = ㅡㆍㆍㅣ'],
  ['0 2 3 1 2', '와', 'ㅘ'],
  ['0 2 3 1', '외', 'ㅚ'],
  ['0 3 2 1', '위', 'ㅟ'],
  ['0 3 1', '의', 'ㅢ'],
  ['0 1 2 1', '애', 'ㅐ'],
  ['0 2 1 1', '에', 'ㅔ'],
  ['4 2', 'ㄱㆍ', '천(ㆍ)은 모음이 완성되기 전 중간 표시'],
  ['4 2 1', '거', 'ㆍ+ㅣ = ㅓ'],
  ['0 0 12 4 > 4', '막ㄱ', '받침 ㄱ 뒤에 같은 키 ㄱ'],
  ['9 9 1 0 3 0', '치응', 'ㅊ 연타, 받침이 다음 글자로'],
  ['0 23 9 1 0 > 0 21 > 4 211 0 1 0 0', '오징어 게임', '오른쪽 키(연타가 없을 때) = 띄어쓰기'],
  ['4 12 4 *', '가', '지우기: 받침 지움'],
  ['4 12 4 * *', '기', '지우기: 모음 획 지움(ㅏ → ㅣ)'],
  ['4 4 *', '', '지우기: 연타한 자음은 한 번에 지운다'],
  ['*', 'ab', '지우기: 원래 있던 글자도 지운다', { initial: 'abc' }],
  ['2 2 2 3 3 3', 'cf', '영문 연타', { mode: 'en' }],
  ['2 2 2 > 2', 'ca', '영문 같은 키 이어쓰기', { mode: 'en' }],
  ['2 2 # 2', 'bA', '모드 전환: abc → ABC', { mode: 'en' }],
  ['1 9 # 1 2 3', '.W123', '숫자 모드', { mode: 'EN' }],
  ['0 0 0 > 0', '_@', '영문 0 = @ - _', { mode: 'en' }],
  ['+! 4 12', '!가', '화면 자판 문자 뒤에 한글'],
];

let pass = 0;
for (const [seq, want, desc, opts] of cases) {
  const got = type(seq, opts).value;
  try {
    assert.strictEqual(got, want);
    pass++;
  } catch (_) {
    console.error(`FAIL  ${desc}\n      입력: ${seq}\n      기대: ${JSON.stringify(want)}  결과: ${JSON.stringify(got)}`);
  }
}
console.log(`${pass}/${cases.length} 통과`);
process.exit(pass === cases.length ? 0 : 1);
