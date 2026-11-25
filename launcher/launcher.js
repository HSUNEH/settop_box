// 런처: 서비스 타일 3개 + 복구 메뉴. 리모컨 버튼은 config/keymap.json의 pcKey로 들어온다.
// 관리 프로그램(Go)이 이 폴더를 http://127.0.0.1:<port>/launcher/ 로 서비스하고 /api/* 를 제공한다(스펙 결정 22).
// 개발 중(정적 서버)에는 /api/* 가 없으므로 "관리 프로그램 연결 안 됨"으로 표시한다.
(async function () {
  'use strict';

  const SERVICES = [
    {
      id: 'netflix', name: '넷플릭스', logo: 'assets/netflix.svg',
      url: 'https://www.netflix.com/browse',
      loginUrl: 'https://www.netflix.com/login',
    },
    {
      id: 'disney', name: '디즈니+', logo: 'assets/disneyplus-white.svg',
      url: 'https://www.disneyplus.com/',
      loginUrl: 'https://www.disneyplus.com/login',
    },
    {
      id: 'youtube', name: '유튜브', logo: 'assets/youtube-white.svg',
      url: 'https://www.youtube.com/tv',
    },
  ];

  const ICONS = {
    refresh: '<svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>',
    power: '<svg viewBox="0 0 24 24"><path d="M12 3v9"/><path d="M6.3 6.3a8 8 0 1 0 11.4 0"/></svg>',
    login: '<svg viewBox="0 0 24 24"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/></svg>',
    qr: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M21 14v.01M14 21h7v-4"/></svg>',
    key: '<svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/></svg>',
    desktop: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
  };

  const params = new URLSearchParams(location.search);
  const DEV = params.has('dev');
  if (params.has('lite')) document.documentElement.classList.add('lite');
  const $ = (id) => document.getElementById(id);

  // ---------- 저장(마지막으로 고른 타일) ----------
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* 없어도 동작 */ } },
  };

  // ---------- 관리 프로그램 API ----------
  async function api(path, opts) {
    // X-Settop: 관리 프로그램이 다른 웹 페이지의 요청을 거절하는 데 쓰는 표시(스펙 결정 22)
    const res = await fetch('/api/' + path, { cache: 'no-store', ...opts, headers: { 'X-Settop': '1' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const type = res.headers.get('content-type') || '';
    return type.includes('json') ? res.json() : null;
  }
  const post = (path) => api(path, { method: 'POST' });

  // ---------- 보이기/숨기기(전환 효과용) ----------
  function show(el) {
    el.hidden = false;
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
  }
  function hide(el) {
    el.classList.remove('show');
    setTimeout(() => { if (!el.classList.contains('show')) el.hidden = true; }, 320);
  }

  // ---------- 화면 조각 ----------
  let toastTimer = 0;
  function toast(msg, ms) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 4000);
  }

  function banner(msg) {
    const el = $('banner');
    el.textContent = msg;
    el.hidden = !msg;
  }

  function updateClock() {
    const now = new Date();
    const h = now.getHours();
    $('hello').textContent =
      h < 5 ? '편안한 밤 되세요' :
      h < 11 ? '좋은 아침이에요' :
      h < 17 ? '좋은 오후예요' :
      h < 22 ? '좋은 저녁이에요' : '편안한 밤 되세요';
    $('time').textContent = now.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
    $('date').textContent = now.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
    $('lock-time').textContent = $('time').textContent;
    $('lock-date').textContent = $('date').textContent;
  }

  // ---------- 폰 리모컨 정보 ----------
  let info = null; // { url, pin }
  async function loadInfo() {
    try {
      info = await api('info');
      $('phone-remote-text').innerHTML = `폰 리모컨 <b>${info.url}</b> · PIN <b>${info.pin}</b>`;
    } catch (_) {
      info = null;
      $('phone-remote-text').textContent = '폰 리모컨: 관리 프로그램 연결 안 됨';
    }
  }

  // ---------- 포커스 레이어 ----------
  // 각 레이어는 items(포커스할 요소 목록)와 move(dir) / ok() / back()을 가진다.
  const layers = [];
  const top = () => layers[layers.length - 1];

  function paint() {
    document.querySelectorAll('.focused').forEach((el) => el.classList.remove('focused'));
    const L = top();
    const el = L && L.items()[L.index];
    if (el) {
      el.classList.add('focused');
      if (el.classList.contains('tile')) el.parentElement.classList.add('focused');
    }
    // 확인 창이 복구 메뉴 위에 떠 있어도 메뉴의 선택 표시는 유지한다
    if (L !== recoveryLayer && layers.includes(recoveryLayer)) {
      menuItems[recoveryLayer.index].classList.add('focused');
    }
    const onTile = L === homeLayer && L.index < SERVICES.length;
    $('hint').classList.toggle('off', !onTile);
    document.body.dataset.glow = onTile ? SERVICES[L.index].id : 'neutral';
    if (L === recoveryLayer && el) moveHighlight(el);
  }

  function push(layer) { layers.push(layer); if (layer.open) layer.open(); paint(); }
  function pop() {
    if (layers.length <= 1) return;
    const L = layers.pop();
    if (L.close) L.close();
    paint();
  }

  // 홈: 타일 3개(가로) + 아래 "문제 해결" 버튼 + 그 아래 "PC 모드" 버튼
  const tilesEl = $('tiles');
  const tileEls = SERVICES.map((s) => {
    const wrap = document.createElement('div');
    wrap.className = 'tile-wrap';
    wrap.innerHTML =
      `<button class="tile ${s.id}" aria-label="${s.name}"><img src="${s.logo}" alt=""></button>` +
      `<div class="caption">${s.name}</div>`;
    tilesEl.appendChild(wrap);
    return wrap.firstElementChild;
  });
  const helpEl = $('help');
  const pcEl = $('pc-mode-btn');
  const HELP = SERVICES.length;
  const PC = SERVICES.length + 1;

  const savedIndex = Number(store.get('launcher.lastTile'));
  const homeLayer = {
    index: Number.isInteger(savedIndex) && savedIndex >= 0 && savedIndex < SERVICES.length ? savedIndex : 0,
    lastTile: 0,
    items: () => [...tileEls, helpEl, pcEl],
    move(dir) {
      if (this.index === PC) {
        if (dir === 'up') this.index = HELP;
        return;
      }
      if (this.index === HELP) {
        if (dir === 'up') this.index = this.lastTile;
        else if (dir === 'down') this.index = PC;
        return;
      }
      if (dir === 'left' && this.index > 0) this.index--;
      else if (dir === 'right' && this.index < SERVICES.length - 1) this.index++;
      else if (dir === 'down') { this.lastTile = this.index; this.index = HELP; }
    },
    ok() {
      if (this.index === HELP) { openRecovery(); return; }
      if (this.index === PC) { PC_MODE.run(); return; }
      store.set('launcher.lastTile', String(this.index));
      openService(SERVICES[this.index], 'url');
    },
    back() { /* 홈에서는 할 일 없음 */ },
  };

  function openService(service, which) {
    $('loading-logo').src = service.logo;
    $('loading-text').textContent = which === 'loginUrl' ? `${service.name} 로그인 화면 여는 중…` : `${service.name} 여는 중…`;
    $('loading').hidden = false;
    // 로딩 화면이 한 번 그려진 뒤 이동
    // 관리 프로그램이 있으면 그쪽에서 연다(유튜브 TV 화면은 그 탭에만 스마트TV 사용자 에이전트를 씌워야 해서)
    setTimeout(() => {
      const url = service[which];
      if (typeof window.settopHost === 'function') window.settopHost(JSON.stringify({ type: 'open', url }));
      else location.href = url;
    }, 250);
  }

  // 목록형 레이어(복구 메뉴, 확인 창 공용)
  function listLayer({ open, close, items, onOk, vertical, initial }) {
    return {
      index: initial || 0,
      items,
      open,
      close,
      move(dir) {
        const n = this.items().length;
        const prev = vertical ? 'up' : 'left';
        const next = vertical ? 'down' : 'right';
        if (dir === prev && this.index > 0) this.index--;
        else if (dir === next && this.index < n - 1) this.index++;
      },
      ok() { onOk(this.index); },
      back() { pop(); },
    };
  }

  // ---------- 복구 메뉴 ----------
  // PC 모드 = TV 계정 로그아웃(스펙 결정 24). 윈도우 로그인 화면에서 관리자 계정을 고른다.
  const PC_MODE = {
    icon: 'desktop', label: 'PC 모드로 나가기', desc: 'TV 계정에서 로그아웃해요 · 키보드·마우스 필요',
    run: () => confirmThen({
      title: 'PC 모드로 나갈까요?', body: 'TV 계정에서 로그아웃하고 윈도우 로그인 화면이 나와요. TV로 돌아오려면 로그인 화면에서 TV 계정을 고르거나 PC를 다시 켜세요.', yes: 'PC 모드로', icon: 'desktop',
      action: async () => { await post('pc-mode'); toast('로그아웃하는 중이에요…', 60000); },
    }),
  };

  const RECOVERY = [
    {
      icon: 'refresh', label: '앱 다시 시작', desc: '화면이 멈췄거나 이상할 때',
      run: () => confirmThen({
        title: '앱을 다시 시작할까요?', body: '브라우저를 껐다가 다시 켭니다.', yes: '다시 시작', icon: 'refresh',
        action: async () => { await post('restart-browser'); toast('앱을 다시 시작하는 중이에요…'); },
      }),
    },
    {
      icon: 'power', label: 'PC 다시 시작', desc: '앱을 다시 시작해도 안 될 때', danger: true,
      run: () => confirmThen({
        title: 'PC를 다시 시작할까요?', body: '1~2분 뒤에 이 화면이 다시 나와요.', yes: '다시 시작', icon: 'power', danger: true,
        action: async () => { await post('restart-pc'); toast('PC를 다시 시작하는 중이에요…', 60000); },
      }),
    },
    {
      icon: 'power', label: 'PC 끄기', desc: '다 보고 전원을 끌 때', danger: true,
      run: () => confirmThen({
        title: 'PC를 끌까요?', body: '다시 켤 때는 PC 본체의 전원 버튼을 누르세요.', yes: '끄기', icon: 'power', danger: true,
        action: async () => { await post('power-off'); toast('PC를 끄는 중이에요…', 60000); },
      }),
    },
    PC_MODE,
    { icon: 'login', label: '넷플릭스 다시 로그인', desc: '로그인 화면을 엽니다', run: () => openService(SERVICES[0], 'loginUrl') },
    { icon: 'login', label: '디즈니+ 다시 로그인', desc: '로그인 화면을 엽니다', run: () => openService(SERVICES[1], 'loginUrl') },
    { icon: 'qr', label: '폰 리모컨 주소 보기', desc: 'QR 코드와 PIN', run: () => push(qrLayer) },
    {
      icon: 'key', label: '폰 리모컨 PIN 새로 만들기', desc: '접속해 둔 폰은 다시 접속해야 해요',
      run: () => confirmThen({
        title: 'PIN을 새로 만들까요?', body: '접속해 둔 폰은 새 PIN으로 다시 접속해야 해요.', yes: '새로 만들기', icon: 'key',
        action: async () => {
          const r = await post('pin/regenerate');
          await loadInfo();
          toast(`새 PIN: ${(r && r.pin) || (info && info.pin) || '확인 필요'}`, 8000);
        },
      }),
    },
  ];

  const menuEl = $('recovery-menu');
  const highlightEl = menuEl.querySelector('.menu-highlight');
  const menuItems = RECOVERY.map((r) => {
    const li = document.createElement('li');
    li.className = 'menu-item' + (r.danger ? ' danger' : '');
    li.innerHTML = `<span class="icon">${ICONS[r.icon]}</span><span><span class="label">${r.label}</span><span class="desc">${r.desc}</span></span>`;
    menuEl.appendChild(li);
    return li;
  });

  function moveHighlight(item) {
    highlightEl.style.transform = `translateY(${item.offsetTop}px)`;
    highlightEl.style.height = item.offsetHeight + 'px';
  }

  const sheetEl = $('recovery');
  const recoveryLayer = listLayer({
    open() {
      show($('scrim'));
      sheetEl.classList.add('show');
      sheetEl.setAttribute('aria-hidden', 'false');
    },
    close() {
      hide($('scrim'));
      sheetEl.classList.remove('show');
      sheetEl.setAttribute('aria-hidden', 'true');
    },
    items: () => menuItems,
    vertical: true,
    onOk: (i) => RECOVERY[i].run(),
  });

  function openRecovery() {
    if (layers.includes(recoveryLayer)) {
      while (top() !== recoveryLayer) pop();
      return;
    }
    while (layers.length > 1) pop();
    recoveryLayer.index = 0;
    push(recoveryLayer);
  }

  // ---------- 확인 창 ----------
  // 실수로 누르지 않게 기본 포커스는 "아니요"(왼쪽)
  function confirmThen({ title, body, yes, icon, danger, action }) {
    $('confirm-icon').innerHTML = ICONS[icon] || '';
    $('confirm-title').textContent = title;
    $('confirm-body').textContent = body;
    const box = $('confirm-buttons');
    box.innerHTML = '';
    const noBtn = document.createElement('button');
    noBtn.textContent = '아니요';
    const yesBtn = document.createElement('button');
    yesBtn.textContent = yes;
    if (danger) yesBtn.classList.add('danger');
    box.append(noBtn, yesBtn);
    // 마우스로도 누를 수 있게: 누른 버튼으로 포커스를 옮긴 뒤 확인과 같은 동작
    [noBtn, yesBtn].forEach((btn, i) => btn.addEventListener('click', () => {
      const L = top();
      if (!L || !L.items().includes(btn)) return;
      L.index = i; paint(); L.ok();
    }));
    push(listLayer({
      open() { show($('confirm')); },
      close() { hide($('confirm')); },
      items: () => [noBtn, yesBtn],
      onOk: async (i) => {
        pop();
        if (i !== 1) return;
        try {
          await action();
        } catch (_) {
          toast('관리 프로그램에 연결할 수 없어요. 관리자에게 알려주세요.', 6000);
        }
      },
    }));
  }

  // ---------- QR ----------
  const qrLayer = {
    index: 0,
    items: () => [],
    open() {
      const img = $('qr-img');
      if (info) {
        img.hidden = false;
        img.src = '/api/qr.png?t=' + Date.now();
        $('qr-url').textContent = info.url;
        $('qr-pin').innerHTML = `PIN <b>${info.pin}</b>`;
      } else {
        img.hidden = true;
        $('qr-url').textContent = '관리 프로그램에 연결할 수 없어요';
        $('qr-pin').textContent = '';
      }
      show($('qr'));
    },
    close() { hide($('qr')); },
    move() {},
    ok() { pop(); },
    back() { pop(); },
  };

  // ---------- 키 입력 ----------
  const { keys, error: keymapError } = await SettopKeys.load('../config/keymap.json', { dev: DEV });
  if (keymapError) banner('리모컨 설정 파일을 읽지 못했어요. 방향키와 가운데 버튼만 동작해요. 관리자에게 알려주세요.');

  // ---------- 대기(잠금) 화면(스펙 결정 26) ----------
  // 관리 프로그램이 launcher/#locked 로 보내면 켜진다. 잠긴 동안에는 홈 말고는 모든 버튼을 무시하고,
  // 홈은 관리 프로그램에 알린다(홈 두 번이면 관리 프로그램이 잠금을 풀고 launcher/ 로 보낸다).
  const hasHost = () => typeof window.settopHost === 'function';
  const isLocked = () => !$('lock').hidden;
  let lockKeyTimer = 0;
  function lockHint(n) {
    $('lock-key1').classList.toggle('on', n >= 1);
    $('lock-key2').classList.toggle('on', n >= 2);
    clearTimeout(lockKeyTimer);
    if (n) lockKeyTimer = setTimeout(() => lockHint(0), 1500);
  }
  window.__settopLockHint = () => lockHint(1); // 관리 프로그램이 첫 번째 홈을 받았을 때 부른다
  function setLocked(on) {
    if (on === isLocked()) return;
    $('lock').hidden = !on;
    lockHint(0);
    if (on) { while (layers.length > 1) pop(); }
  }
  let localHomeAt = 0; // 관리 프로그램 없이(개발 중) 볼 때만 쓰는 홈 두 번
  function onLockedKey(btn) {
    if (btn !== 'home') return;
    if (hasHost()) { window.settopHost(JSON.stringify({ type: 'home' })); return; }
    const now = Date.now();
    if (now - localHomeAt < 1500) { localHomeAt = 0; lockHint(2); setTimeout(() => { setLocked(false); history.replaceState(null, '', location.pathname + location.search); }, 250); }
    else { localHomeAt = now; lockHint(1); }
  }

  document.addEventListener('keydown', (e) => {
    const btn = keys.buttonFor(e);
    if (!btn) return;
    e.preventDefault();
    if (isLocked()) { onLockedKey(btn); return; }
    if (btn === 'input' && !hasHost()) { setLocked(true); return; } // 개발 중 미리 보기
    if (!$('loading').hidden) return; // 서비스로 넘어가는 중
    const L = top();
    switch (btn) {
      case 'up': case 'down': case 'left': case 'right':
        L.move(btn); break;
      case 'ok':
        L.ok(); break;
      case 'back': case 'exit':
        L.back(); break;
      case 'home':
        while (layers.length > 1) pop(); break;
      case 'shortcut':
        openRecovery(); break;
      default:
        return;
    }
    paint();
  });

  // 마우스로 눌러도 동작하게(폰 리모컨 터치패드 대비)
  tileEls.forEach((el, i) => el.addEventListener('click', () => { homeLayer.index = i; paint(); homeLayer.ok(); }));
  helpEl.addEventListener('click', () => openRecovery());
  menuItems.forEach((el, i) => el.addEventListener('click', () => {
    while (layers.length && top() !== recoveryLayer && layers.includes(recoveryLayer)) pop();
    recoveryLayer.index = i; paint(); recoveryLayer.ok();
  }));
  $('scrim').addEventListener('click', () => { while (layers.length > 1) pop(); });
  $('qr').addEventListener('click', () => { if (top() === qrLayer) pop(); });
  pcEl.addEventListener('click', () => {
    while (layers.length > 1) pop();
    homeLayer.index = PC; paint(); homeLayer.ok();
  });

  // 마우스를 움직이면 커서를 보이고, 4초 동안 가만히 있거나 리모컨을 누르면 숨긴다.
  // 화면이 바뀔 때 브라우저가 만드는 제자리 mousemove(좌표가 같음)는 무시한다.
  const rootEl = document.documentElement;
  let mouseTimer = 0, mouseX = null, mouseY = null;
  const hideCursor = () => { clearTimeout(mouseTimer); rootEl.classList.remove('mouse'); };
  addEventListener('mousemove', (e) => {
    const moved = mouseX !== null && (e.screenX !== mouseX || e.screenY !== mouseY);
    mouseX = e.screenX; mouseY = e.screenY;
    if (!moved) return;
    rootEl.classList.add('mouse');
    clearTimeout(mouseTimer);
    mouseTimer = setTimeout(hideCursor, 4000);
  }, true);
  addEventListener('keydown', hideCursor, true);
  window.addEventListener('resize', paint);

  // ---------- 시작 ----------
  layers.push(homeLayer);
  updateClock();
  setInterval(updateClock, 15000);
  paint();
  loadInfo();
  setInterval(loadInfo, 60000);

  // 다른 화면에서 바로가기 버튼 → 관리 프로그램/확장이 launcher/#recovery 로 보낸다
  const onHash = () => {
    setLocked(location.hash === '#locked');
    if (location.hash === '#recovery') openRecovery();
  };
  onHash();
  window.addEventListener('hashchange', onHash);

  // 뒤로 가기로 돌아왔을 때 "여는 중" 화면이 남지 않게
  window.addEventListener('pageshow', () => { $('loading').hidden = true; });

  if (DEV) {
    const lines = ['[dev] 키 안내', '방향키 / Enter: 이동·선택'];
    const names = { back: '이전', exit: '나가기', home: '홈', shortcut: '바로가기(문제 해결)', input: '외부입력(잠금)' };
    for (const [id, codes] of Object.entries(keys.devAliases)) {
      if (names[id]) lines.push(`${codes.join(', ')}: ${names[id]}`);
    }
    $('dev-legend').textContent = lines.join('\n');
    $('dev-legend').hidden = false;
  }
})();
