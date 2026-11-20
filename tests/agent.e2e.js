// 관리 프로그램 통합 시험(Mac): dist/settop 을 창 없는 Chrome으로 띄우고 런처 API·폰 리모컨·주입·복구를 확인한다.
// 실행: go build -o dist/settop ./cmd/settop && node tests/agent.e2e.js
// 가짜 화면(tests/fixtures)은 http://127.0.0.1:8765 정적 서버가 떠 있어야 한다.
// 유튜브 TV 항목은 인터넷이 필요하다(안 되면 건너뜀).
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { chromium } = require('playwright-core');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'dist', 'settop');
const PORT = 18790, REMOTE = 18791, CDP = 9335;
const LOCAL = `http://127.0.0.1:${PORT}`;
const PHONE = `http://127.0.0.1:${REMOTE}`;
const FIX = process.env.BASE || 'http://127.0.0.1:8765';
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'settop-e2e-'));

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail !== undefined ? '  → ' + JSON.stringify(detail) : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 15000, step = 300) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (_) { /* 다시 */ }
    await sleep(step);
  }
  return last;
}

const status = () => fetch(LOCAL + '/api/status').then((r) => r.json());
const localPost = (p, headers = { 'X-Settop': '1' }) => fetch(LOCAL + '/api/' + p, { method: 'POST', headers });
let cookie = '';
const phone = (p, body) => fetch(PHONE + '/api/' + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Settop': '1', Cookie: cookie },
  body: JSON.stringify(body || {}),
});

// 시험 쪽도 디버깅 연결로 브라우저를 들여다본다(브라우저를 다시 띄우면 다시 연결)
let browser = null;
async function pageMatching(re) {
  return until(async () => {
    if (!browser || !browser.isConnected()) browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP}`);
    for (const c of browser.contexts()) for (const p of c.pages()) if (re.test(p.url())) return p;
    return null;
  }, 15000, 400);
}

(async () => {
  const agent = spawn(BIN, [
    '--data', DATA, '--dev', '--browser', 'chrome', '--browser-mode', 'window',
    '--browser-arg=--headless=new', '--browser-arg=--window-size=1920,1080',
    '--port', String(PORT), '--remote-port', String(REMOTE), '--cdp-port', String(CDP),
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  const log = [];
  agent.stderr.on('data', (d) => log.push(String(d)));
  const done = async (code) => {
    if (browser) await browser.close().catch(() => {});
    agent.kill('SIGTERM');
    await sleep(1500);
    if (fail) console.log('\n--- 관리 프로그램 로그 ---\n' + log.join(''));
    process.exit(code);
  };

  try {
    // ---------- 시작 ----------
    console.log('시작');
    const st0 = await until(async () => { const s = await status(); return s.browser && s; }, 30000);
    check('브라우저를 띄우고 디버깅 연결', st0 && st0.browser && st0.mode === 'tv', st0);
    let launcher = await pageMatching(/\/launcher\//);
    await launcher.waitForLoadState('load');
    await sleep(800);
    check('런처가 열림', (await launcher.title()) === 'TV 홈', await launcher.title());
    check('런처에 settopHost 연결', (await launcher.evaluate(() => typeof window.settopHost)) === 'function');
    const chip = await launcher.evaluate(() => document.getElementById('phone-remote-text').textContent);
    check('런처 하단에 폰 리모컨 주소·PIN', /폰 리모컨 http:\/\/[\d.]+:\d+ · PIN \d{4}/.test(chip), chip);

    // ---------- 런처 API 보호 ----------
    console.log('런처 API');
    const info = await (await fetch(LOCAL + '/api/info')).json();
    check('/api/info', /^\d{4}$/.test(info.pin) && info.url.endsWith(':' + REMOTE), info);
    check('X-Settop 없는 POST 거절', (await localPost('pc-mode', {})).status === 403);
    // fetch 는 Host 헤더를 못 바꿔서 http 모듈로 보낸다
    const badHost = await new Promise((resolve) => {
      require('http').get({ host: '127.0.0.1', port: PORT, path: '/api/info', headers: { Host: 'evil.example:' + PORT } },
        (res) => { res.resume(); resolve(res.statusCode); }).on('error', () => resolve(0));
    });
    check('다른 Host 거절(DNS 리바인딩)', badHost === 403, badHost);
    const qr = await fetch(LOCAL + '/api/qr.png');
    check('QR 그림', qr.ok && qr.headers.get('content-type') === 'image/png');

    // ---------- 폰 리모컨 로그인 ----------
    console.log('폰 리모컨');
    check('로그인 전 API 거절', (await phone('button', { id: 'right' })).status === 401);
    const wrong = await fetch(PHONE + '/api/login', { method: 'POST', body: JSON.stringify({ pin: info.pin === '0000' ? '1111' : '0000' }) });
    check('틀린 PIN 거절', wrong.status === 401);
    const login = await fetch(PHONE + '/api/login', { method: 'POST', body: JSON.stringify({ pin: info.pin }) });
    cookie = (login.headers.get('set-cookie') || '').split(';')[0];
    check('맞는 PIN → 30일 쿠키', login.ok && /Max-Age=2592000/.test(login.headers.get('set-cookie')), login.headers.get('set-cookie'));
    const page = await (await fetch(PHONE + '/')).text();
    check('폰 리모컨 화면', page.includes('TV 폰 리모컨'));

    // 버튼 → 런처 포커스 이동(진짜 키 입력으로 전달)
    const focused = () => launcher.evaluate(() => document.querySelector('.tile.focused')?.getAttribute('aria-label'));
    const before = await focused();
    await phone('button', { id: 'right' });
    await sleep(400);
    const after = await focused();
    check('폰 오른쪽 버튼 → 런처 타일 이동', before && after && before !== after, { before, after });
    await phone('button', { id: 'left' });

    // ---------- 주입과 settopHost ----------
    console.log('주입');
    await launcher.goto(FIX + '/tests/fixtures/login.html');
    await sleep(600);
    check('다른 페이지에도 주입 묶음이 들어감', await launcher.evaluate(() => !!window.__SETTOP_CONFIG__ && typeof SettopHangul === 'object'));
    await launcher.evaluate(() => document.querySelector('[name=userLoginId]').focus());
    await phone('text', { text: 'Mom@Example.com' });
    await sleep(300);
    const typed = await launcher.evaluate(() => document.querySelector('[name=userLoginId]').value);
    check('폰 글자 보내기 → 입력란', typed === 'Mom@Example.com', typed);

    await launcher.evaluate(() => { window.__clicks = 0; addEventListener('click', () => window.__clicks++); });
    await phone('mouse', { op: 'move', dx: 300, dy: 100 });
    await phone('mouse', { op: 'click' });
    await sleep(300);
    check('터치패드 클릭(개발 환경은 페이지 안 마우스로 흉내)', (await launcher.evaluate(() => window.__clicks)) >= 1);

    await launcher.evaluate(() => window.settopHost(JSON.stringify({ type: 'open', url: 'https://evil.example/' })));
    await sleep(800);
    check('허용 목록 밖 주소는 열지 않음', /login\.html/.test(launcher.url()), launcher.url());

    await launcher.evaluate(() => window.settopHost(JSON.stringify({ type: 'home' })));
    await until(() => /\/launcher\//.test(launcher.url()), 5000);
    check('settopHost 홈 → 런처', /\/launcher\//.test(launcher.url()), launcher.url());

    await phone('button', { id: 'shortcut' });
    await until(() => /#recovery/.test(launcher.url()), 5000);
    await sleep(600);
    const sheet = await launcher.evaluate(() => document.querySelector('.sheet') && !document.querySelector('.sheet').hidden);
    check('폰 바로가기 → 문제 해결 메뉴', /#recovery/.test(launcher.url()) && sheet, launcher.url());

    // ---------- 유튜브 TV 사용자 에이전트 ----------
    console.log('유튜브');
    const online = await fetch('https://www.youtube.com/tv', { method: 'HEAD' }).then(() => true).catch(() => false);
    if (!online) console.log('  skip 인터넷 없음');
    else {
      await phone('button', { id: 'home' });
      await sleep(1200);
      launcher = await pageMatching(/\/launcher\//);
      await launcher.evaluate(() => window.settopHost(JSON.stringify({ type: 'open', url: 'https://www.youtube.com/tv' })));
      await until(() => /youtube\.com/.test(launcher.url()), 10000);
      await sleep(4000);
      const ua = await launcher.evaluate(() => navigator.userAgent).catch(() => '');
      check('유튜브 TV 탭에만 스마트TV 사용자 에이전트', /SMART-TV|Tizen/.test(ua), ua);
      const url = launcher.url();
      check('youtube.com/tv 가 TV 화면으로 열림(다른 주소로 돌려보내지 않음)', /youtube\.com\/tv/.test(url), url);
      await launcher.screenshot({ path: path.join(ROOT, '.shots', 'agent-youtube-tv.png') }).catch(() => {});
      await phone('button', { id: 'home' });
      await until(() => /\/launcher\//.test(launcher.url()), 6000);
      await sleep(500);
      const ua2 = await launcher.evaluate(() => navigator.userAgent);
      check('런처로 돌아오면 원래 사용자 에이전트', !/SMART-TV|Tizen/.test(ua2), ua2);
    }

    // ---------- 대기(잠금) ----------
    console.log('대기(잠금)');
    launcher = await pageMatching(/\/launcher\//);
    await launcher.keyboard.press('KeyL'); // 개발용 별칭: L = TV 외부입력 버튼
    await until(async () => (await status()).locked, 5000);
    check('외부입력 버튼 → 바로 잠금', (await status()).locked);
    await until(() => /#locked/.test(launcher.url()), 5000);
    await sleep(500);
    check('대기 화면 표시', await launcher.evaluate(() => !document.getElementById('lock').hidden));
    await launcher.screenshot({ path: path.join(ROOT, '.shots', 'agent-lock.png') });
    check('잠긴 동안 폰 방향키 거절', (await phone('button', { id: 'right' })).status === 409);
    await launcher.keyboard.press('ArrowRight');
    await launcher.keyboard.press('Enter');
    await sleep(700);
    check('잠긴 동안 리모컨 확인 버튼 무시(서비스 안 열림)',
      /#locked/.test(launcher.url()) && await launcher.evaluate(() => document.getElementById('loading').hidden), launcher.url());
    await launcher.keyboard.press('KeyH');
    await sleep(500);
    check('홈 한 번 → 아직 잠김 + "한 번 더" 표시',
      (await status()).locked && await launcher.evaluate(() => document.getElementById('lock-key1').classList.contains('on')));
    await sleep(1800); // 1.5초가 지나면 처음부터 다시 센다
    await launcher.keyboard.press('KeyH');
    await sleep(200);
    await launcher.keyboard.press('KeyH');
    await until(async () => !(await status()).locked, 5000);
    check('홈 두 번 → 잠금 해제', !(await status()).locked);
    await until(() => !/#locked/.test(launcher.url()), 5000);
    await sleep(800);
    launcher = await pageMatching(/\/launcher\//);
    check('잠금 해제 후 런처 조작 가능', await launcher.evaluate(() => document.getElementById('lock').hidden), launcher.url());
    await phone('lock');
    await until(async () => (await status()).locked, 5000);
    await phone('unlock');
    check('폰으로 잠그기·잠금 해제', !!(await until(async () => !(await status()).locked, 5000)));

    // ---------- 복구 ----------
    console.log('복구');
    const pid1 = (await status()).pid;
    await localPost('restart-browser');
    const s2 = await until(async () => { const s = await status(); return s.browser && s.pid !== pid1 && s; }, 30000);
    check('앱 다시 시작 → 새 브라우저', !!s2, await status());

    browser = null;
    await pageMatching(/\/launcher\//);
    const pid2 = (await status()).pid;
    const fr = await phone('test/freeze');
    check('시험: 브라우저 멈추기', fr.ok, fr.status);
    const t0 = Date.now();
    await phone('button', { id: 'home' });
    const s3 = await until(async () => { const s = await status(); return s.browser && s.pid !== pid2 && s; }, 20000);
    browser = null;
    const back = s3 && await pageMatching(/\/launcher\//);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    check(`멈춘 브라우저에서 홈 → 15초 안에 런처 (${secs}초)`, !!back && Date.now() - t0 < 15000, { secs, s3 });

    // ---------- PC 모드 ----------
    console.log('PC 모드');
    await localPost('pc-mode');
    const pc = await until(async () => { const s = await status(); return s.mode === 'pc' && !s.browser && s; }, 10000);
    check('PC 모드 → 브라우저 닫힘', !!pc, await status());
    await sleep(3000);
    check('PC 모드에서는 다시 띄우지 않음', !(await status()).browser);
    await phone('button', { id: 'home' });
    const tv = await until(async () => { const s = await status(); return s.mode === 'tv' && s.browser && s; }, 30000);
    check('홈 → TV 모드로 복귀', !!tv, await status());

    // ---------- PIN 새로 만들기 ----------
    const regen = await (await localPost('pin/regenerate')).json();
    check('PIN 새로 만들기', /^\d{4}$/.test(regen.pin) && regen.pin !== info.pin, regen);
    check('PIN을 바꾸면 예전 폰 로그인은 풀림', (await phone('button', { id: 'right' })).status === 401);

    // 잘못된 PIN 5번 → 잠금
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await fetch(PHONE + '/api/login', { method: 'POST', body: '{"pin":"abcd"}' })).status;
    check('PIN 5번 틀리면 1분 잠금', last === 429, last);

    // ---------- 자동 잠금(입력 없이 4초로 줄여서) ----------
    console.log('자동 잠금');
    const A2 = { port: PORT + 100, remote: REMOTE + 100, cdp: CDP + 100 };
    const agent2 = spawn(BIN, [
      '--data', fs.mkdtempSync(path.join(os.tmpdir(), 'settop-e2e-')), '--browser', 'chrome', '--browser-mode', 'window',
      '--browser-arg=--headless=new', '--lock-idle', '4s',
      '--port', String(A2.port), '--remote-port', String(A2.remote), '--cdp-port', String(A2.cdp),
    ], { stdio: 'ignore' });
    try {
      const st2 = () => fetch(`http://127.0.0.1:${A2.port}/api/status`).then((r) => r.json());
      await until(async () => (await st2()).browser, 30000);
      const b2 = await chromium.connectOverCDP(`http://127.0.0.1:${A2.cdp}`);
      const p2 = b2.contexts()[0].pages()[0];
      await p2.evaluate(() => { navigator.mediaSession.playbackState = 'playing'; });
      await sleep(9000);
      check('재생 중에는 입력이 없어도 잠그지 않음', !(await st2()).locked);
      await p2.evaluate(() => { navigator.mediaSession.playbackState = 'paused'; });
      const locked2 = await until(async () => (await st2()).locked, 12000);
      check('재생이 멈추고 입력 없이 4초 → 자동 잠금', !!locked2);
      await b2.close().catch(() => {});
    } finally {
      agent2.kill('SIGTERM');
    }
  } catch (e) {
    fail++;
    console.log('  FAIL 예외', e);
  }
  console.log(`\n${pass}/${pass + fail} 통과`);
  await done(fail ? 1 : 0);
})();
