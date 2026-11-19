// 글자 입력 패널: 입력란에 포커스가 가면 화면 아래에 뜬다(스펙 부록 "글자 입력 규칙").
// 숫자키 = 천지인/영문/숫자, # = 모드 전환, * = 지우기, 오른쪽 = 이어쓰기/띄어쓰기,
// 아래 = 화면 자판(특수문자), 이전·가운데 = 완료.
(function (global) {
  'use strict';

  const CSS = `
    .panel { position: relative; margin: 0 auto 3vh; width: min(1500px, 86vw); padding: 2.6vh 2vw 2.4vh;
      border-radius: 1.6vw; background: rgba(18,18,24,.97); border: 1px solid rgba(255,255,255,.12);
      box-shadow: 0 -2vh 6vh rgba(0,0,0,.5); color: #fff;
      transform: translateY(110%); transition: transform 380ms cubic-bezier(.22,1,.36,1); }
    .panel.show { transform: none; }
    .head { display: flex; align-items: center; gap: 1vw; }
    .label { font-size: 1.3vw; font-weight: 700; color: rgba(255,255,255,.62); }
    .mode { margin-left: auto; display: flex; gap: .5vw; }
    .mode span { font-size: 1.15vw; font-weight: 800; padding: .5vh .8vw; border-radius: 99vw;
      background: rgba(255,255,255,.08); color: rgba(255,255,255,.5); transition: background 200ms, color 200ms; }
    .mode span.on { background: #fff; color: #000; }
    .line { margin-top: 1.6vh; min-height: 7.5vh; display: flex; align-items: center; padding: 0 1.4vw;
      border-radius: 1vw; background: rgba(255,255,255,.06); border: .3vw solid transparent;
      font-size: 3vw; font-weight: 700; letter-spacing: -.01em; white-space: pre; overflow: hidden; }
    .line.focused { border-color: #ffd400; }
    .line .pending { color: #ffd400; text-decoration: underline; text-underline-offset: .6vh; }
    .line .caret { display: inline-block; width: .25vw; height: 4.2vh; margin-left: .2vw; background: #ffd400;
      animation: blink 1s steps(1) infinite; }
    .line .placeholder { color: rgba(255,255,255,.3); font-weight: 500; }
    @keyframes blink { 50% { opacity: 0; } }
    .help { margin-top: 1.4vh; display: flex; flex-wrap: wrap; gap: .6vw 1.6vw; font-size: 1.1vw;
      color: rgba(255,255,255,.62); }
    .help b { color: #fff; font-weight: 800; }
    .kbd { margin-top: 2vh; display: grid; grid-template-columns: repeat(10, 1fr); gap: .6vh .5vw; }
    .key { height: 5.4vh; border-radius: .7vw; background: rgba(255,255,255,.07); display: grid; place-items: center;
      font-size: 1.6vw; font-weight: 700; transition: background 150ms, color 150ms, transform 250ms cubic-bezier(.34,1.56,.64,1); }
    .key.wide { font-size: 1.25vw; }
    .key.focused { background: #ffd400; color: #000; transform: scale(1.06); }
    .key.done { background: rgba(255,255,255,.16); }
    .key.done.focused { background: #ffd400; }
    @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
  `;

  const SYMBOLS = [
    ['!', '@', '#', '$', '%', '^', '&', '*', '(', ')'],
    ['-', '_', '=', '+', '[', ']', '{', '}', ';', ':'],
    ["'", '"', ',', '.', '/', '?', '~', '`', '\\', '|'],
  ];
  const ACTIONS = [
    { label: '띄어쓰기', action: 'space', span: 3 },
    { label: '지우기', action: 'del', span: 2 },
    { label: '한/영/123', action: 'mode', span: 2 },
    { label: '완료', action: 'done', span: 3 },
  ];

  // 화면 자판 칸: [{label, value|action, col, span}]
  const ROWS = SYMBOLS.map((row) => row.map((ch, i) => ({ label: ch, value: ch, col: i, span: 1 })));
  {
    let col = 0;
    ROWS.push(ACTIONS.map((a) => { const k = { ...a, col }; col += a.span; return k; }));
  }

  function kindOf(input) {
    const type = (input.getAttribute('type') || 'text').toLowerCase();
    const hint = `${input.name || ''} ${input.id || ''} ${input.getAttribute('autocomplete') || ''} ${input.getAttribute('aria-label') || ''}`.toLowerCase();
    if (type === 'password') return 'password';
    if (type === 'email' || /email|userlogin|login|user(name)?\b|아이디|이메일/.test(hint)) return 'email';
    if (type === 'tel' || type === 'number' || /phone|otp|code|pin|인증/.test(hint)) return 'number';
    if (type === 'search' || /search|검색/.test(hint)) return 'search';
    return 'text';
  }

  const LABEL = { password: '비밀번호', email: '이메일·아이디', number: '숫자', search: '검색', text: '글자 입력' };
  const START_MODE = { password: 'en', email: 'en', number: 'num', search: 'ko', text: 'ko' };

  function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    desc.set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function create(ui, Hangul, opts) {
    const onClose = (opts && opts.onClose) || (() => {});
    let dom = null;
    let st = null; // { input, kind, composer, zone: 'text'|'kbd', r, c }

    function build() {
      const e = ui.ensure();
      if (dom && dom.panel.isConnected) return dom;
      const style = document.createElement('style');
      style.textContent = CSS;
      e.shadow.appendChild(style);
      const panel = document.createElement('div');
      panel.className = 'panel';
      panel.innerHTML = `
        <div class="head"><span class="label"></span>
          <div class="mode">${Hangul.MODES.map((m) => `<span data-mode="${m}">${Hangul.MODE_LABEL[m]}</span>`).join('')}</div></div>
        <div class="line"></div>
        <div class="help">
          <span><b>숫자키</b> 글자</span><span><b>#</b> 한/영/숫자</span><span><b>*</b> 지우기</span>
          <span><b>▶</b> 띄어쓰기·같은 키 이어쓰기</span><span><b>▼</b> 특수문자</span><span><b>이전</b> 완료</span>
        </div>
        <div class="kbd"></div>`;
      const kbd = panel.querySelector('.kbd');
      ROWS.forEach((row, r) => row.forEach((k, c) => {
        const d = document.createElement('div');
        d.className = 'key' + (k.span > 1 ? ' wide' : '') + (k.action === 'done' ? ' done' : '');
        d.style.gridColumn = `${k.col + 1} / span ${k.span}`;
        d.textContent = k.label;
        d.dataset.r = r;
        d.dataset.c = c;
        kbd.appendChild(d);
      }));
      e.panelSlot.appendChild(panel);
      dom = { panel, label: panel.querySelector('.label'), line: panel.querySelector('.line'), kbd };
      return dom;
    }

    function shown(text) {
      if (st.kind !== 'password') return text;
      return '•'.repeat([...text].length);
    }

    function render() {
      const d = build();
      d.label.textContent = LABEL[st.kind];
      d.panel.querySelectorAll('.mode span').forEach((s) => s.classList.toggle('on', s.dataset.mode === st.composer.mode));
      // 지금 치고 있는 글자(한글 조합 중, 영문 연타 중)는 밑줄로 보여준다.
      // 비밀번호도 그 한 글자는 보여준다(연타로 무엇이 선택됐는지 알아야 해서).
      let committed = st.composer.committed;
      let pending = st.composer.pending;
      if (!pending && st.composer.cycling && committed) {
        const chars = [...committed];
        pending = chars.pop();
        committed = chars.join('');
      }
      committed = shown(committed);
      d.line.innerHTML = '';
      if (!committed && !pending) {
        const ph = document.createElement('span');
        ph.className = 'placeholder';
        ph.textContent = '숫자키로 입력하세요';
        d.line.appendChild(ph);
      } else {
        d.line.appendChild(document.createTextNode(committed));
        if (pending) {
          const p = document.createElement('span');
          p.className = 'pending';
          p.textContent = pending;
          d.line.appendChild(p);
        }
      }
      const caret = document.createElement('span');
      caret.className = 'caret';
      d.line.appendChild(caret);
      d.line.classList.toggle('focused', st.zone === 'text');
      d.kbd.querySelectorAll('.key').forEach((k) => {
        k.classList.toggle('focused', st.zone === 'kbd' && +k.dataset.r === st.r && +k.dataset.c === st.c);
      });
    }

    function sync() {
      setNativeValue(st.input, st.composer.value);
      render();
    }

    function open(input) {
      const kind = kindOf(input);
      st = {
        input,
        kind,
        composer: new Hangul.Composer(input.value || '', START_MODE[kind]),
        zone: 'text', r: 0, c: 0,
      };
      try { input.focus({ preventScroll: true }); } catch (_) { /* 무시 */ }
      build();
      render();
      requestAnimationFrame(() => requestAnimationFrame(() => dom.panel.classList.add('show')));
    }

    function close() {
      if (!st) return;
      st.composer.finish();
      setNativeValue(st.input, st.composer.value);
      st.input.dispatchEvent(new Event('change', { bubbles: true }));
      const input = st.input;
      st = null;
      if (dom) dom.panel.classList.remove('show');
      onClose(input);
    }

    function moveKbd(dir) {
      const row = ROWS[st.r];
      if (dir === 'left' && st.c > 0) st.c--;
      else if (dir === 'right' && st.c < row.length - 1) st.c++;
      else if (dir === 'up' || dir === 'down') {
        const nr = st.r + (dir === 'down' ? 1 : -1);
        if (nr < 0) { st.zone = 'text'; return; }
        if (nr >= ROWS.length) return;
        const center = row[st.c].col + row[st.c].span / 2;
        const target = ROWS[nr].findIndex((k) => center >= k.col && center < k.col + k.span + 0.001);
        st.r = nr;
        st.c = target >= 0 ? target : 0;
      }
    }

    function pressKey(k) {
      if (k.value != null) st.composer.insert(k.value);
      else if (k.action === 'space') st.composer.insert(' ');
      else if (k.action === 'del') st.composer.del();
      else if (k.action === 'mode') st.composer.nextMode();
      else if (k.action === 'done') { close(); return; }
      sync();
    }

    // 리모컨 버튼 처리. 패널이 열려 있으면 모든 버튼을 여기서 먹는다(홈·바로가기 제외).
    function handle(btn) {
      if (!st) return false;
      if (/^num\d$/.test(btn)) {
        st.zone = 'text';
        st.composer.press(btn.slice(3));
        sync();
        return true;
      }
      switch (btn) {
        case 'star': st.composer.del(); sync(); return true;
        case 'hash': st.composer.nextMode(); sync(); return true;
        case 'back': case 'exit': close(); return true;
        case 'ok':
          if (st.zone === 'text') close();
          else pressKey(ROWS[st.r][st.c]);
          return true;
        case 'right':
          if (st.zone === 'text') { st.composer.next(); sync(); } else { moveKbd('right'); render(); }
          return true;
        case 'left':
          if (st.zone === 'kbd') { moveKbd('left'); render(); }
          return true;
        case 'down':
          if (st.zone === 'text') { st.composer.finish(); st.zone = 'kbd'; st.r = 0; st.c = 0; sync(); } else { moveKbd('down'); render(); }
          return true;
        case 'up':
          if (st.zone === 'kbd') { moveKbd('up'); render(); }
          return true;
        default:
          return true;
      }
    }

    // 연타 시간이 지나면 밑줄(입력 중 표시)을 정리하려고 가끔 다시 그린다
    setInterval(() => { if (st) render(); }, 600);

    return { open, close, handle, isOpen: () => !!st, kindOf };
  }

  global.SettopPanel = { create, kindOf, setNativeValue };
})(globalThis);
