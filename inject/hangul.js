// 숫자키 글자 입력 엔진: 천지인 한글 + 영문 연타 + 숫자 (스펙 부록 "글자 입력 규칙").
// DOM을 쓰지 않는 순수 로직이라 node에서 단위 시험한다(tests/hangul.test.js).
(function (global) {
  'use strict';

  const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
  const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ',
    'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
  const COMPOUND_JONG = {
    'ㄱㅅ': 'ㄳ', 'ㄴㅈ': 'ㄵ', 'ㄴㅎ': 'ㄶ', 'ㄹㄱ': 'ㄺ', 'ㄹㅁ': 'ㄻ', 'ㄹㅂ': 'ㄼ',
    'ㄹㅅ': 'ㄽ', 'ㄹㅌ': 'ㄾ', 'ㄹㅍ': 'ㄿ', 'ㄹㅎ': 'ㅀ', 'ㅂㅅ': 'ㅄ',
  };

  // 천지인 획: i = ㅣ(1), a = ㆍ(2), e = ㅡ(3)
  const VOWEL = {
    i: 'ㅣ', e: 'ㅡ', a: 'ㆍ', aa: '‥',
    ia: 'ㅏ', iaa: 'ㅑ', ai: 'ㅓ', aai: 'ㅕ', ae: 'ㅗ', aae: 'ㅛ', ea: 'ㅜ', eaa: 'ㅠ', ei: 'ㅢ',
    iai: 'ㅐ', iaai: 'ㅒ', aii: 'ㅔ', aaii: 'ㅖ',
    aei: 'ㅚ', aeia: 'ㅘ', aeiai: 'ㅙ',
    eai: 'ㅟ', eaai: 'ㅝ', eaaii: 'ㅞ',
  };
  const STROKE = { 1: 'i', 2: 'a', 3: 'e' };

  const KO_CONS = { 4: 'ㄱㅋㄲ', 5: 'ㄴㄹ', 6: 'ㄷㅌㄸ', 7: 'ㅂㅍㅃ', 8: 'ㅅㅎㅆ', 9: 'ㅈㅊㅉ', 0: 'ㅇㅁ' };
  const EN = { 1: '.qz', 2: 'abc', 3: 'def', 4: 'ghi', 5: 'jkl', 6: 'mno', 7: 'prs', 8: 'tuv', 9: 'wxy', 0: '@-_' };

  const MODES = ['ko', 'en', 'EN', 'num'];
  const MODE_LABEL = { ko: '한글', en: 'abc', EN: 'ABC', num: '123' };
  const CYCLE_MS = 1200;

  const isRealVowel = (v) => !!v && JUNG.includes(v);
  const canBeJong = (c) => JONG.includes(c);

  function syllable(cho, jung, jongArr) {
    const jongChar = jongArr.length === 2 ? COMPOUND_JONG[jongArr[0] + jongArr[1]] : (jongArr[0] || '');
    return String.fromCharCode(
      0xac00 + (CHO.indexOf(cho) * 21 + JUNG.indexOf(jung)) * 28 + JONG.indexOf(jongChar)
    );
  }

  // 상태: { text: 확정된 글자, cho: 초성, seq: 모음 획 순서, jong: 받침(최대 2개) }
  const empty = (text) => ({ text: text || '', cho: null, seq: '', jong: [] });
  const clone = (s) => ({ text: s.text, cho: s.cho, seq: s.seq, jong: s.jong.slice() });

  function composing(s) {
    if (s.seq) {
      const v = VOWEL[s.seq];
      if (s.cho && isRealVowel(v)) return syllable(s.cho, v, s.jong);
      return (s.cho || '') + v;
    }
    return s.cho || '';
  }

  function commit(s) {
    s.text += composing(s);
    s.cho = null;
    s.seq = '';
    s.jong = [];
  }

  function addConsonant(prev, c) {
    const s = clone(prev);
    if (!s.seq) {
      if (s.cho) commit(s);
      s.cho = c;
      return s;
    }
    if (!s.cho || !isRealVowel(VOWEL[s.seq])) {
      commit(s);
      s.cho = c;
      return s;
    }
    if (s.jong.length === 0 && canBeJong(c)) {
      s.jong = [c];
      return s;
    }
    if (s.jong.length === 1 && COMPOUND_JONG[s.jong[0] + c]) {
      s.jong.push(c);
      return s;
    }
    commit(s);
    s.cho = c;
    return s;
  }

  function addStroke(prev, stroke) {
    const s = clone(prev);
    if (s.jong.length) {
      // 받침이 다음 글자의 초성으로 넘어간다: 각 + ㅣ → 가기
      const moved = s.jong.pop();
      commit(s);
      s.cho = moved;
      s.seq = stroke;
      return s;
    }
    if (s.seq) {
      if (VOWEL[s.seq + stroke]) {
        s.seq += stroke;
        return s;
      }
      commit(s);
      s.seq = stroke;
      return s;
    }
    s.seq = stroke;
    return s;
  }

  function appendText(prev, str) {
    const s = clone(prev);
    commit(s);
    s.text += str;
    return s;
  }

  class Composer {
    constructor(initialText, mode, now) {
      this.state = empty(initialText);
      this.history = [];
      this.mode = MODES.includes(mode) ? mode : 'ko';
      this.cycle = null; // { key, index, base, time } 연타 중인 키
      this.now = now || (() => Date.now());
    }

    get value() { return this.state.text + composing(this.state); }
    get committed() { return this.state.text; }
    get pending() { return composing(this.state); }
    get modeLabel() { return MODE_LABEL[this.mode]; }
    get cycling() { return !!this.cycle && this.now() - this.cycle.time < CYCLE_MS; }

    _push() { this.history.push(this.state); }

    _cyclePress(key, list, apply) {
      const t = this.now();
      if (this.cycle && this.cycle.key === key && t - this.cycle.time < CYCLE_MS) {
        this.cycle.index = (this.cycle.index + 1) % list.length;
        this.cycle.time = t;
        this.state = apply(this.cycle.base, list[this.cycle.index]);
        return;
      }
      this._push();
      this.cycle = { key, index: 0, base: this.state, time: t };
      this.state = apply(this.state, list[0]);
    }

    // 숫자키 0~9
    press(key) {
      key = String(key);
      if (this.mode === 'num') {
        this.cycle = null;
        this._push();
        this.state = appendText(this.state, key);
        return;
      }
      if (this.mode === 'ko') {
        if (STROKE[key]) {
          this.cycle = null;
          this._push();
          this.state = addStroke(this.state, STROKE[key]);
          return;
        }
        this._cyclePress(key, [...KO_CONS[key]], addConsonant);
        return;
      }
      const letters = this.mode === 'EN' ? EN[key].toUpperCase() : EN[key];
      this._cyclePress(key, [...letters], appendText);
    }

    // 오른쪽 방향키: 연타 끊기. 끊을 게 없으면 띄어쓰기.
    next() {
      if (this.cycling) {
        this.cycle = null;
        return 'break';
      }
      this.cycle = null;
      this._push();
      this.state = appendText(this.state, ' ');
      return 'space';
    }

    // * (문자 지움)
    del() {
      this.cycle = null;
      if (this.history.length) {
        this.state = this.history.pop();
        return;
      }
      const s = clone(this.state);
      commit(s);
      s.text = [...s.text].slice(0, -1).join('');
      this.state = s;
    }

    // 화면 자판에서 고른 문자
    insert(str) {
      this.cycle = null;
      this._push();
      this.state = appendText(this.state, str);
    }

    // # (문자 변환)
    nextMode() {
      this.cycle = null;
      const s = clone(this.state);
      commit(s);
      this.state = s;
      this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length];
      return this.mode;
    }

    setMode(mode) {
      if (!MODES.includes(mode)) return;
      this.cycle = null;
      const s = clone(this.state);
      commit(s);
      this.state = s;
      this.mode = mode;
    }

    finish() {
      this.cycle = null;
      const s = clone(this.state);
      commit(s);
      this.state = s;
      return this.state.text;
    }
  }

  const api = { Composer, MODES, MODE_LABEL, CYCLE_MS, KO_CONS, EN };
  global.SettopHangul = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
