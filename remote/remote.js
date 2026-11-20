// 폰 웹 리모컨(스펙 결정 15). 관리 프로그램이 같은 와이파이에 이 페이지를 연다.
// 버튼은 리모컨 버튼 id(config/keymap.json)로 보낸다. 로그인(PIN)은 30일 동안 기억된다(쿠키).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  async function call(path, body, method) {
    const res = await fetch('/api/' + path, {
      method: method || 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Settop': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    if (res.status === 401) { showLogin(); throw new Error('login'); }
    if (!res.ok) throw new Error((await res.text()).trim() || 'HTTP ' + res.status);
    return res.headers.get('content-type')?.includes('json') ? res.json() : null;
  }

  let toastTimer = 0;
  function toast(text, ms) {
    const t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms || 1800);
  }
  const buzz = () => { try { navigator.vibrate && navigator.vibrate(8); } catch (_) { /* 없음 */ } };
  const fail = (e) => { if (e.message !== 'login') toast('안 됐어요: ' + e.message, 3000); };

  // ---------- 로그인 ----------
  function showLogin() {
    $('app').hidden = true;
    $('login').hidden = false;
    setTimeout(() => $('pin').focus(), 50);
  }
  function showApp() {
    $('login').hidden = true;
    $('app').hidden = false;
    refresh();
  }
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('pin').value.trim();
    $('login-error').textContent = '';
    try {
      const res = await fetch('/api/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }),
      });
      if (res.status === 429) { $('login-error').textContent = '너무 많이 틀렸어요. 1분 뒤에 다시 해 주세요.'; return; }
      if (!res.ok) { $('login-error').textContent = 'PIN이 맞지 않아요.'; $('pin').select(); return; }
      $('pin').value = '';
      showApp();
    } catch (_) {
      $('login-error').textContent = 'TV에 연결할 수 없어요. 같은 와이파이인지 확인해 주세요.';
    }
  });

  // ---------- 상태 ----------
  async function refresh() {
    try {
      const s = await call('session', undefined, 'GET');
      const m = $('mode');
      m.className = 'pill ' + (s.mode === 'pc' ? 'pc' : s.locked ? 'lock' : s.browser ? 'tv' : 'off');
      m.textContent = s.mode === 'pc' ? 'PC 모드' : s.locked ? '대기(잠김)' : s.browser ? 'TV 모드' : '브라우저 꺼짐';
      $('unlock').hidden = !(s.locked && s.mode !== 'pc');
      document.querySelectorAll('.focus-toggle').forEach((t) => { t.checked = !s.focusOff; });
    } catch (e) {
      if (e.message !== 'login') { $('mode').className = 'pill off'; $('mode').textContent = '연결 끊김'; }
    }
  }
  setInterval(() => { if (!document.hidden && !$('app').hidden) refresh(); }, 4000);

  // ---------- 탭 ----------
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.id === 'tab-' + b.dataset.tab));
  }));

  // ---------- 버튼 ----------
  // 방향키는 누르고 있으면 반복한다
  document.querySelectorAll('[data-btn]').forEach((el) => {
    const id = el.dataset.btn;
    const repeat = /^(up|down|left|right)$/.test(id);
    let timer = 0;
    const send = () => { buzz(); call('button', { id }).catch(fail); };
    const stop = () => { clearTimeout(timer); clearInterval(timer); timer = 0; };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      send();
      if (repeat) timer = setTimeout(() => { timer = setInterval(send, 120); }, 400);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => el.addEventListener(t, stop));
    el.addEventListener('click', (e) => e.preventDefault());
  });

  // 관리 동작
  document.querySelectorAll('[data-action]').forEach((el) => el.addEventListener('click', async () => {
    if (el.dataset.confirm && !confirm(el.dataset.confirm)) return;
    try {
      await call(el.dataset.action, {});
      toast('보냈어요');
      setTimeout(refresh, 1500);
    } catch (e) { fail(e); }
  }));

  document.querySelectorAll('.focus-toggle').forEach((t) => t.addEventListener('change', async () => {
    try {
      await call('focus', { on: t.checked });
      document.querySelectorAll('.focus-toggle').forEach((x) => { x.checked = t.checked; });
      toast(t.checked ? '포커스 기능 켬' : '포커스 기능 끔 — 터치패드를 쓰세요');
    } catch (e) { t.checked = !t.checked; fail(e); }
  }));

  // 글자 보내기
  $('text-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('text').value;
    if (!text) return;
    try {
      await call('text', { text });
      $('text').value = '';
      toast('보냈어요');
    } catch (err) { fail(err); }
  });

  // 제목을 3초 누르면 시험 버튼(브라우저 멈추기, 스펙 성공 기준 5)
  let holdTimer = 0;
  $('title').addEventListener('pointerdown', () => {
    holdTimer = setTimeout(() => { $('freeze').hidden = false; toast('시험 버튼을 켰어요(관리 탭)'); }, 3000);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => $('title').addEventListener(t, () => clearTimeout(holdTimer)));

  // ---------- 터치패드 ----------
  // 움직임을 모아 두었다가 이전 요청이 끝나면 한 번에 보낸다(와이파이가 느려도 밀리지 않게)
  const pad = $('pad');
  const pending = { move: [0, 0], scroll: [0, 0] };
  let inflight = false;
  async function flush() {
    if (inflight) return;
    let op = null, d = null;
    if (pending.scroll[0] || pending.scroll[1]) { op = 'scroll'; d = pending.scroll; pending.scroll = [0, 0]; }
    else if (pending.move[0] || pending.move[1]) { op = 'move'; d = pending.move; pending.move = [0, 0]; }
    if (!op) return;
    inflight = true;
    try { await call('mouse', { op, dx: Math.round(d[0]), dy: Math.round(d[1]) }); }
    catch (e) { fail(e); }
    finally { inflight = false; flush(); }
  }
  const click = () => { buzz(); call('mouse', { op: 'click' }).catch(fail); };
  $('pad-click').addEventListener('click', click);

  const pts = new Map();
  let downAt = 0, travel = 0, maxPts = 0;
  pad.addEventListener('pointerdown', (e) => {
    pad.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { downAt = performance.now(); travel = 0; maxPts = 1; }
    maxPts = Math.max(maxPts, pts.size);
    pad.classList.add('active');
  });
  pad.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    travel += Math.abs(dx) + Math.abs(dy);
    if (pts.size >= 2) {
      // 두 손가락: 각 손가락 움직임의 평균만큼 스크롤(손가락을 올리면 내용이 아래로)
      pending.scroll[0] -= (dx / pts.size) * 4;
      pending.scroll[1] -= (dy / pts.size) * 4;
    } else {
      const speed = Math.hypot(dx, dy);
      const gain = 1.6 + Math.min(2.4, speed / 10); // 빠르게 밀면 더 멀리
      pending.move[0] += dx * gain;
      pending.move[1] += dy * gain;
    }
    flush();
  });
  const up = (e) => {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size === 0) {
      pad.classList.remove('active');
      if (maxPts === 1 && travel < 10 && performance.now() - downAt < 250) click();
    }
  };
  pad.addEventListener('pointerup', up);
  pad.addEventListener('pointercancel', up);

  // ---------- 시작 ----------
  fetch('/api/session', { cache: 'no-store' })
    .then((r) => (r.ok ? showApp() : showLogin()))
    .catch(showLogin);
})();
