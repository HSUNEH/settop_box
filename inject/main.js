// 주입 스크립트 진입점. 관리 프로그램이 디버깅 연결로 이 묶음을 모든 페이지에 넣는다(스펙 결정 10).
// 앞에 window.__SETTOP_CONFIG__ = { keymap, launcherUrl, dev, siteOverride } 가 먼저 주입된다.
(function () {
  'use strict';
  if (window.top !== window || window.__settop) return;

  const cfg = window.__SETTOP_CONFIG__ || {};
  const keymapForAll = SettopKeys.create(cfg.keymap || { buttons: {} }, { dev: !!cfg.dev });
  const hostSend = (msg) => { if (typeof window.settopHost === 'function') window.settopHost(JSON.stringify(msg)); };

  // ---------- 모든 페이지(런처 포함): 대기(잠금) 관련(스펙 결정 26) ----------
  // 리모컨을 누를 때마다 관리 프로그램에 알린다(5분 동안 입력이 없으면 잠그는 데 쓴다. 1초에 한 번만).
  // TV 외부입력 버튼은 Btv로 넘어간다는 뜻이므로 관리 프로그램에 잠금을 부탁한다.
  let lastActivity = 0;
  addEventListener('keydown', (e) => {
    const btn = keymapForAll.buttonFor(e);
    if (!btn) return;
    if (btn === 'input') {
      e.preventDefault();
      e.stopImmediatePropagation();
      hostSend({ type: 'lock' });
      return;
    }
    const now = Date.now();
    if (now - lastActivity > 1000) { lastActivity = now; hostSend({ type: 'activity' }); }
  }, true);

  const site = SettopSites.match(location.hostname, cfg.siteOverride);
  if (!site) return; // 런처 등 대상 아닌 페이지

  const launcherUrl = cfg.launcherUrl || 'http://127.0.0.1:8765/launcher/';
  const keys = keymapForAll;
  const ui = SettopUI;

  // ---------- 관리 프로그램과 연결 ----------
  // 관리 프로그램이 Runtime.addBinding('settopHost')로 만든 함수가 있으면 그걸로 부탁하고,
  // 없으면(개발 중) 페이지 안에서 할 수 있는 대체 동작을 한다.
  const KEYCODES = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Escape: 27, Enter: 13, ' ': 32 };
  const host = {
    send(msg) {
      if (typeof window.settopHost === 'function') {
        window.settopHost(JSON.stringify(msg));
        return true;
      }
      return false;
    },
    home() { if (!host.send({ type: 'home' })) location.href = launcherUrl; },
    recovery() { if (!host.send({ type: 'recovery' })) location.href = launcherUrl + '#recovery'; },
    // 진짜 키 입력(신뢰된 이벤트)은 관리 프로그램만 만들 수 있다. 개발 중에는 흉내 이벤트로 대신한다.
    pressKey(key) {
      if (host.send({ type: 'key', key })) return;
      const target = document.activeElement || document.body;
      const init = { key, code: key === ' ' ? 'Space' : key, keyCode: KEYCODES[key], which: KEYCODES[key], bubbles: true, cancelable: true };
      target.dispatchEvent(new KeyboardEvent('keydown', init));
      target.dispatchEvent(new KeyboardEvent('keyup', init));
    },
  };

  // 리모컨 버튼은 Ctrl+Alt+Shift+글자로 들어온다. 버튼 키는 위에서 가로채지만 수식키(Ctrl·Alt·Shift)의
  // 눌림·뗌과 조합 키의 keyup은 사이트까지 간다. 유튜브 TV는 이걸 받으면 바로 뒤에 보내는 Escape(이전)를
  // 무시했다(2026-11-21 실험: 3번 중 0번 → 숨긴 뒤 3번 중 3번 성공). 사이트는 수식키를 쓰지 않으므로 모두 숨긴다.
  // 버튼 처리 리스너보다 나중에 등록해야 한다(같은 단계의 리스너는 등록 순서대로 불린다).
  const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta']);
  function hideModifierKeys() {
    for (const type of ['keydown', 'keyup']) {
      addEventListener(type, (e) => {
        if (MODIFIER_KEYS.has(e.key) || e.ctrlKey || e.altKey || e.metaKey) e.stopImmediatePropagation();
      }, true);
    }
  }

  // ---------- 유튜브: 키 변환만 ----------
  if (site.mode === 'passthrough') {
    addEventListener('keydown', (e) => {
      if (e.__settopSynthetic) return;
      // 개발 모드에서 Escape는 '이전'의 별칭인데, '이전'을 유튜브에 전할 때 보내는 키도 Escape다.
      // 맨 Escape를 다시 '이전'으로 잡으면 무한 반복이 되므로 그대로 유튜브에 넘긴다.
      if (e.code === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) return;
      const btn = keys.buttonFor(e);
      if (!btn) return;
      const take = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (btn === 'home') { take(); host.home(); }
      else if (btn === 'shortcut') { take(); host.recovery(); }
      else if (btn === 'back' || btn === 'exit') { take(); host.pressKey('Escape'); }
      else if (btn === 'ch_up' || btn === 'ch_down') {
        take();
        const v = document.querySelector('video');
        if (v) {
          v.playbackRate = Math.min(2, Math.max(0.5, v.playbackRate + (btn === 'ch_up' ? 0.25 : -0.25)));
          ui.osd(`속도 ${v.playbackRate}배`);
        }
      } else if (btn === 'rewind' || btn === 'forward') {
        take();
        const v = document.querySelector('video');
        if (v) { v.currentTime += btn === 'forward' ? 10 : -10; ui.osd(btn === 'forward' ? '10초 앞으로 ▶▶' : '◀◀ 10초 뒤로'); }
      }
    }, true);
    hideModifierKeys();
    window.__settop = { site: site.id };
    return;
  }

  // ---------- 넷플릭스·디즈니+ ----------
  if (site.hideScrollbar) {
    const css = '*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}';
    const addStyle = () => {
      if (!document.documentElement || document.getElementById('settop-noscrollbar')) return;
      const st = document.createElement('style');
      st.id = 'settop-noscrollbar';
      st.textContent = css;
      document.documentElement.appendChild(st);
    };
    addStyle();
    addEventListener('DOMContentLoaded', addStyle);
  }

  const player = SettopPlayer.create(site, ui, host);
  const focus = SettopFocus.create(site, ui, { paused: () => player.active() || panel.isOpen() });
  const panel = SettopPanel.create(ui, SettopHangul, {
    onClose(input) {
      // 입력을 마치면 입력란 다음 요소(검색 결과 등)로 포커스를 옮긴다
      focus.set(input);
      const isSearch = SettopPanel.kindOf(input) === 'search' || input.closest('[class*="search" i], [role="search"]');
      setTimeout(() => { if (isSearch) focus.firstBelow(input); else focus.move('down'); }, 500);
    },
  });

  function onKey(e) {
    const btn = keys.buttonFor(e);
    if (!btn) return;
    const take = () => { e.preventDefault(); e.stopImmediatePropagation(); };

    if (btn === 'home') { take(); panel.close(); host.home(); return; }
    if (btn === 'shortcut') { take(); panel.close(); host.recovery(); return; }
    if (panel.isOpen()) { take(); panel.handle(btn); return; }
    if (player.active()) { if (player.handle(btn)) take(); return; }
    if (!focus.state.enabled) return; // 폰 리모컨에서 포커스 기능을 껐을 때

    switch (btn) {
      case 'up': case 'down': case 'left': case 'right':
        take();
        focus.move(btn);
        return;
      case 'ok': {
        take();
        const input = focus.activate();
        if (input) panel.open(input);
        else afterClick();
        return;
      }
      case 'back': case 'exit':
        take();
        history.back();
        return;
      default:
        if (/^num\d$|^star$|^hash$/.test(btn)) {
          let cur = focus.current();
          // 테두리는 다른 곳에 있어도 사이트가 입력란에 커서를 두었으면 그 칸에 쓴다(숫자가 그대로 들어가지 않게)
          if (!(cur && cur.matches('input,textarea'))) {
            const a = document.activeElement;
            if (a && a === focus.visibleTextInput()) { cur = a; focus.set(a); }
          }
          if (cur && cur.matches('input,textarea')) {
            take();
            panel.open(cur);
            panel.handle(btn);
          }
        }
    }
  }

  // 버튼을 눌러 검색창 같은 입력란이 열리면 바로 입력 패널을 띄운다
  function afterClick() {
    setTimeout(() => {
      const a = document.activeElement;
      if (a && a.matches && a.matches('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]),textarea') && !panel.isOpen()) {
        focus.set(a);
        panel.open(a);
      }
    }, 350);
  }

  addEventListener('keydown', onKey, true);
  hideModifierKeys();

  // ---------- 포커스 고장 안내(스펙 결정 14) ----------
  if (site.focusRequired) {
    let lastHref = '';
    let since = Date.now();
    setInterval(() => {
      if (location.href !== lastHref) { lastHref = location.href; since = Date.now(); }
      if (player.active() || panel.isOpen() || document.readyState !== 'complete') { ui.banner(''); return; }
      const broken = Date.now() - since > 8000 && focus.candidates().length === 0;
      ui.banner(broken ? '화면 조작에 문제가 있어요. 관리자에게 알려주세요' : '');
    }, 2000);
  }

  // 관리 프로그램·폰 리모컨이 쓰는 손잡이
  window.__settop = {
    site: site.id,
    setFocusEnabled: (on) => focus.setEnabled(on),
    state: () => ({
      site: site.id,
      player: player.active(),
      panel: panel.isOpen(),
      focusEnabled: focus.state.enabled,
      rate: player.rate,
      current: (() => { const c = focus.state.current; return c ? (c.getAttribute('aria-label') || c.textContent || c.name || c.tagName).trim().slice(0, 40) : null; })(),
    }),
  };
})();
