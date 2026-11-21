// 포커스 방식(spatial navigation): 화면의 클릭할 수 있는 요소 중 하나에 테두리를 두고,
// 방향키로 그 방향의 가장 가까운 요소로 옮긴다. 확인 키는 클릭.
(function (global) {
  'use strict';

  const BASE_SEL = [
    'a[href]', 'button', 'input:not([type="hidden"])', 'textarea', 'select',
    '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]', '[role="option"]',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  const STRONG = 'a[href],button,input,textarea,select';
  const SAME_LINE = 100000;
  // 처음 포커스: 화면에 글자 입력란(로그인 이메일 등)이 있으면 거기서 시작
  const TEXT_INPUT = 'input[type="email"],input[type="text"],input[type="tel"],input[type="password"],input[type="search"],input:not([type])';
  const MIN_SIZE = 12;

  function create(site, ui, opts) {
    const paused = (opts && opts.paused) || (() => false);
    const sel = site.extra ? BASE_SEL + ',' + site.extra : BASE_SEL;
    // auto: 지금 포커스를 사용자가 아니라 pickInitial이 골랐다(나중에 입력란이 나타나면 그리로 옮긴다)
    const state = { current: null, enabled: true, url: location.href, busy: false, auto: false };

    // ---------- 후보 모으기 ----------
    function roots() {
      if (!site.shadow) return [document];
      const out = [document];
      const walk = (root) => {
        const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        for (let n = tw.currentNode; n; n = tw.nextNode()) {
          if (n.shadowRoot) { out.push(n.shadowRoot); walk(n.shadowRoot); }
        }
      };
      walk(document);
      return out;
    }

    function visible(el) {
      if (ui.isOurs(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.width < MIN_SIZE || r.height < MIN_SIZE) return false;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      if (el.disabled) return false;
      if (site.onlyOnscreenX && (r.right <= 4 || r.left >= innerWidth - 4)) return false;
      if (el.matches('input,textarea,select') && clipped(el, r)) return false;
      return true;
    }

    // 바깥 상자(overflow: hidden 등)에 잘려 안 보이는지. 넷플릭스 로그인 화면은 높이 0인 상자 안에
    // 비밀번호 칸을 숨겨 둔다(2026-11-21). 모든 후보에 하면 느려서 글자 입력란만 본다.
    function clipped(el, r) {
      for (let a = el.parentElement, i = 0; a && a !== document.body && i < 12; a = a.parentElement, i++) {
        const cs = getComputedStyle(a);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const ar = a.getBoundingClientRect();
        const w = Math.min(r.right, ar.right) - Math.max(r.left, ar.left);
        const h = Math.min(r.bottom, ar.bottom) - Math.max(r.top, ar.top);
        if (w < MIN_SIZE || h < MIN_SIZE) return true;
      }
      return false;
    }

    function topModal() {
      if (!site.modal) return null;
      let found = null;
      for (const root of roots()) {
        for (const m of root.querySelectorAll(site.modal)) {
          const r = m.getBoundingClientRect();
          if (r.width > 50 && r.height > 50 && (!m.checkVisibility || m.checkVisibility())) found = m;
        }
      }
      return found;
    }

    function candidates() {
      const modal = topModal();
      const list = [];
      for (const root of roots()) {
        for (const el of root.querySelectorAll(sel)) {
          if (modal && !modal.contains(el)) continue;
          if (site.ignore && el.matches(site.ignore)) continue;
          list.push(el);
        }
      }
      const set = new Set(list);
      return list.filter((el) => {
        // 링크·버튼 안에 든 요소는 바깥 링크·버튼 하나로 친다
        const outer = el.parentElement && el.parentElement.closest(STRONG);
        if (outer && set.has(outer)) return false;
        // 링크·버튼이 아닌 묶음(tabindex 등)이 진짜 버튼을 품고 있으면 묶음은 뺀다
        if (!el.matches(STRONG) && el.querySelector(sel)) return false;
        return visible(el);
      });
    }

    // ---------- 방향 이동 ----------
    function score(dir, a, b) {
      const acx = a.left + a.width / 2, acy = a.top + a.height / 2;
      const bcx = b.left + b.width / 2, bcy = b.top + b.height / 2;
      let primary, overlap, perpGap, perpCenter;
      if (dir === 'left' || dir === 'right') {
        if (dir === 'right' ? bcx <= acx + 1 || b.left <= a.left + 2 : bcx >= acx - 1 || b.right >= a.right - 2) return Infinity;
        primary = dir === 'right' ? Math.max(0, b.left - a.right) : Math.max(0, a.left - b.right);
        overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        perpGap = Math.max(0, -overlap);
        perpCenter = Math.abs(bcy - acy);
      } else {
        if (dir === 'down' ? bcy <= acy + 1 || b.top <= a.top + 2 : bcy >= acy - 1 || b.bottom >= a.bottom - 2) return Infinity;
        primary = dir === 'down' ? Math.max(0, b.top - a.bottom) : Math.max(0, a.top - b.bottom);
        overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        perpGap = Math.max(0, -overlap);
        perpCenter = Math.abs(bcx - acx);
      }
      if (overlap > 0) return primary + perpCenter * 0.15;
      // 좌우: 같은 줄(세로로 겹침)에 있는 요소를 항상 먼저 고른다(줄 바꾸기는 하지 않음, move 참고).
      if (dir === 'left' || dir === 'right') return SAME_LINE + primary + perpGap * 3;
      // 위아래: 같은 열(가로로 겹침)을 우선하되 거리도 따진다. 열만 따지면 넷플릭스 로그인 화면에서
      // 로고 → 아래 입력란을 건너뛰고 화면 맨 아래 같은 열의 링크로 갔다(2026-11-21).
      return primary + perpGap * 2 + 40;
    }

    function pickInitial(list) {
      list = list || candidates();
      if (!list.length) return null;
      const active = document.activeElement;
      if (active && list.includes(active) && active.matches('input,textarea')) return active;
      const onscreen = (el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
      const input = list.find((el) => el.matches(TEXT_INPUT) && onscreen(el));
      if (input) return input;
      // 화면 안에 보이는 것 중 왼쪽 위
      let best = null, bestScore = Infinity;
      for (const el of list) {
        const r = el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight) continue;
        const s = Math.max(0, r.top) * 2 + Math.max(0, r.left);
        if (s < bestScore) { bestScore = s; best = el; }
      }
      return best || list[0];
    }

    function valid(el) {
      return el && el.isConnected && visible(el) && (!topModal() || topModal().contains(el));
    }

    // 상세 창이 뜨면 그 전 위치를 기억했다가, 창이 닫히면 그 자리로 돌아간다
    let modalEl = null;
    let beforeModal = null;
    function trackModal() {
      const m = topModal();
      if (m && m !== modalEl) {
        if (!modalEl) beforeModal = state.current;
        modalEl = m;
        if (state.current && !m.contains(state.current)) state.current = null;
      } else if (!m && modalEl) {
        modalEl = null;
        if (beforeModal && beforeModal.isConnected && visible(beforeModal)) state.current = beforeModal;
        beforeModal = null;
      }
    }

    // 화면에 보이는 글자 입력란(사이트가 커서를 둔 칸 먼저). 입력란이 늦게 뜨는 로그인 화면용(디즈니+).
    function visibleTextInput() {
      const ok = (el) => el && el.matches && el.matches(TEXT_INPUT) && visible(el) && (!topModal() || topModal().contains(el)) &&
        (() => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; })();
      const a = document.activeElement;
      if (ok(a)) return a;
      for (const el of document.querySelectorAll(TEXT_INPUT)) if (ok(el)) return el;
      return null;
    }

    function ensureCurrent() {
      if (location.href !== state.url) { state.url = location.href; state.current = null; }
      trackModal();
      if (!valid(state.current)) { state.current = pickInitial(); state.auto = true; }
      else if (state.auto && !state.current.matches(TEXT_INPUT)) {
        const input = visibleTextInput();
        if (input) state.current = input;
      }
      return state.current;
    }

    function reveal(el) {
      const r = el.getBoundingClientRect();
      const margin = innerHeight * 0.15;
      if (r.top >= margin && r.bottom <= innerHeight - margin && r.left >= 0 && r.right <= innerWidth) return;
      if (site.safeScroll) {
        // 넷플릭스: 세로로만 창을 굴린다(가로 줄은 handle로 넘김)
        window.scrollBy({ top: r.top + r.height / 2 - innerHeight / 2, behavior: 'smooth' });
      } else {
        el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
      }
    }

    function set(el) {
      state.current = el;
      state.auto = false;
      if (el) reveal(el);
      draw();
    }

    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    async function move(dir) {
      if (state.busy) return false;
      const cur = ensureCurrent();
      if (!cur) { draw(); return false; }
      const a = cur.getBoundingClientRect();
      let best = null, bestScore = Infinity;
      for (const el of candidates()) {
        if (el === cur) continue;
        const s = score(dir, a, el.getBoundingClientRect());
        if (s < bestScore) { bestScore = s; best = el; }
      }
      // 같은 줄에 다음 칸이 없으면: 넷플릭스는 줄 화살표를 눌러 다음 묶음을 연다
      const sameRow = best && bestScore < SAME_LINE;
      if ((dir === 'left' || dir === 'right') && !sameRow && site.row) {
        const row = cur.closest(site.row);
        const handle = row && row.querySelector(dir === 'right' ? site.rowNext : site.rowPrev);
        if (handle) {
          state.busy = true;
          handle.click();
          await wait(650);
          state.busy = false;
          return move(dir);
        }
      }
      // 아래로 더 없으면 페이지를 내려 새 줄을 불러온다
      if (!best && (dir === 'down' || dir === 'up')) {
        state.busy = true;
        window.scrollBy({ top: (dir === 'down' ? 1 : -1) * innerHeight * 0.6 });
        await wait(400);
        state.busy = false;
        const a2 = cur.getBoundingClientRect();
        for (const el of candidates()) {
          if (el === cur) continue;
          const s = score(dir, a2, el.getBoundingClientRect());
          if (s < bestScore) { bestScore = s; best = el; }
        }
      }
      if (!best) return false;
      // 좌우 방향키로는 줄을 바꾸지 않는다(TV 리모컨 관례)
      if ((dir === 'left' || dir === 'right') && bestScore >= SAME_LINE) return false;
      set(best);
      return true;
    }

    function activate() {
      const el = ensureCurrent();
      if (!el) return null;
      if (el.matches('input,textarea')) return el; // 글자 입력은 호출한 쪽이 패널을 연다
      if (el.matches('select')) { el.focus(); return null; }
      el.click();
      return null;
    }

    function draw() {
      if (!state.enabled || paused() || !state.current || !state.current.isConnected) { ui.ring(null); return; }
      ui.ring(state.current.getBoundingClientRect());
    }

    // 스크롤·애니메이션 중에도 테두리가 따라가게
    let raf = 0;
    const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
    addEventListener('scroll', schedule, { capture: true, passive: true });
    addEventListener('resize', schedule, { passive: true });
    setInterval(() => {
      if (!state.enabled || paused()) { ui.ring(null); return; }
      ensureCurrent();
      draw();
    }, 400);

    // 검색을 마친 뒤: 입력란 아래에 있는 것 중 첫 번째(위에서부터, 왼쪽부터)
    function firstBelow(el) {
      const a = el.getBoundingClientRect();
      let best = null, bestKey = Infinity;
      for (const c of candidates()) {
        if (c === el) continue;
        const r = c.getBoundingClientRect();
        if (r.top < a.bottom - 2) continue;
        const key = Math.round(r.top / 20) * 100000 + r.left;
        if (key < bestKey) { bestKey = key; best = c; }
      }
      if (best) set(best);
      return !!best;
    }

    return {
      state,
      candidates,
      move,
      firstBelow,
      activate,
      current: ensureCurrent,
      set,
      draw,
      setEnabled(on) { state.enabled = !!on; draw(); },
      visibleTextInput,
    };
  }

  global.SettopFocus = { create };
})(globalThis);
