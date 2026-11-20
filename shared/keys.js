// config/keymap.json을 읽어 키보드 이벤트를 Btv 버튼 id로 바꾼다.
// 런처와 (나중에) 확장 프로그램이 같이 쓴다.
(function (global) {
  'use strict';

  // ?dev 모드에서만 쓰는 Mac 키보드용 별칭. 실제 리모컨 키(pcKey)도 그대로 동작한다.
  const DEV_ALIASES = {
    back: ['Escape'],
    exit: ['Backspace'],
    home: ['KeyH'],
    shortcut: ['KeyS'],
    input: ['KeyL'],
    rewind: ['Comma'],
    forward: ['Period'],
    ch_up: ['BracketRight'],
    ch_down: ['BracketLeft'],
    star: ['Minus'],
    hash: ['Equal'],
  };

  // 설정 파일을 못 읽었을 때도 방향키·확인은 되게 한다.
  const FALLBACK = {
    buttons: {
      up: { label: '방향키 위', pcKey: 'ArrowUp' },
      down: { label: '방향키 아래', pcKey: 'ArrowDown' },
      left: { label: '방향키 왼쪽', pcKey: 'ArrowLeft' },
      right: { label: '방향키 오른쪽', pcKey: 'ArrowRight' },
      ok: { label: '가운데', pcKey: 'Enter' },
    },
  };

  function parse(spec) {
    const parts = spec.split('+');
    const key = parts.pop();
    const mods = new Set(parts.map((p) => p.toLowerCase()));
    let code = key;
    if (/^[A-Za-z]$/.test(key)) code = 'Key' + key.toUpperCase();
    else if (/^[0-9]$/.test(key)) code = 'Digit' + key;
    return {
      code,
      ctrl: mods.has('ctrl'),
      alt: mods.has('alt'),
      shift: mods.has('shift'),
      meta: mods.has('meta'),
    };
  }

  function create(keymap, opts) {
    const dev = !!(opts && opts.dev);
    const table = [];
    for (const [id, b] of Object.entries(keymap.buttons || {})) {
      if (!b.pcKey) continue;
      table.push({ id, ...parse(b.pcKey) });
      if (dev && DEV_ALIASES[id]) {
        for (const code of DEV_ALIASES[id]) {
          table.push({ id, code, ctrl: false, alt: false, shift: false, meta: false });
        }
      }
    }
    return {
      buttonFor(e) {
        for (const t of table) {
          if (
            e.code === t.code &&
            e.ctrlKey === t.ctrl &&
            e.altKey === t.alt &&
            e.shiftKey === t.shift &&
            e.metaKey === t.meta
          ) {
            return t.id;
          }
        }
        return null;
      },
      label(id) {
        const b = keymap.buttons && keymap.buttons[id];
        return b ? b.label : id;
      },
      devAliases: dev ? DEV_ALIASES : {},
    };
  }

  async function load(url, opts) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return { keys: create(await res.json(), opts), error: null };
    } catch (err) {
      return { keys: create(FALLBACK, opts), error: err };
    }
  }

  global.SettopKeys = { parse, create, load };
})(globalThis);
