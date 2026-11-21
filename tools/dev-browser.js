// Mac에서 실제 넷플릭스·디즈니+에 조작 코드를 넣어 보는 개발 도구.
// 윈도우 관리 프로그램이 할 일(전용 프로필로 브라우저 띄우기 → 디버깅 연결 → 주입 → 홈/키 요청 처리)을 그대로 흉내 낸다.
//
//   node tools/dev-browser.js            # Chrome 창을 띄워 런처를 연다
//   node tools/dev-browser.js --headless # 창 없이(시험용)
//
// 넷플릭스·디즈니+ 로그인은 처음 한 번 이 창에서 직접 한다(프로필: ~/.settop-dev-profile).
// 키: 방향키/Enter, Esc=이전, H=홈, S=바로가기, 숫자=글자, -=지우기(*), ==문자 변환(#), [ ]=배속, , .=10초 이동
// 유튜브는 관리 프로그램처럼 youtube.com/tv를 여는 탭에만 스마트TV 사용자 에이전트를 씌운다(스펙 결정 10).
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright-core');
const { bundle } = require('./bundle.js');

const ROOT = path.join(__dirname, '..');
const WEB_PORT = 8765;
const CDP_PORT = 9333;
const LAUNCHER = `http://127.0.0.1:${WEB_PORT}/launcher/?dev`;
const PROFILE = process.env.SETTOP_PROFILE || path.join(os.homedir(), '.settop-dev-profile');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const headless = process.argv.includes('--headless');
// internal/agent/agent.go DefaultYouTubeUA와 같게 유지
const YOUTUBE_TV_UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36';
const isYouTube = (u) => { try { return new URL(u).hostname.endsWith('youtube.com'); } catch (_) { return false; } };
const isYouTubeTV = (u) => { try { const x = new URL(u); return x.hostname.endsWith('youtube.com') && (x.pathname === '/tv' || x.pathname.startsWith('/tv/')); } catch (_) { return false; } };
const ALLOWED = new Set(['www.netflix.com', 'www.disneyplus.com', 'www.youtube.com']);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };

function serveStatic() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      let file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
      if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
      if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.on('error', () => resolve(null)); // 이미 떠 있으면(예: python http.server) 그걸 쓴다
    server.listen(WEB_PORT, '127.0.0.1', () => resolve(server));
  });
}

async function waitForCdp() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (r.ok) return;
    } catch (_) { /* 아직 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Chrome 디버깅 연결을 열지 못했습니다');
}

(async () => {
  await serveStatic();
  const args = [
    `--remote-debugging-port=${CDP_PORT}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${PROFILE}`,
    '--no-first-run',
    '--no-default-browser-check',
    `--app=${LAUNCHER}`,
    '--start-fullscreen',
  ];
  if (headless) args.push('--headless=new');
  const chrome = spawn(CHROME, args, { stdio: 'ignore' });
  await waitForCdp();

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
  const context = browser.contexts()[0];

  // 탭마다 사용자 에이전트를 바꾸는 CDP 세션(관리 프로그램 setTVUA와 같은 일)
  const tvState = new WeakMap();
  async function setTVUA(page, on) {
    let st = tvState.get(page);
    if (!st) {
      const cdp = await context.newCDPSession(page);
      const { userAgent } = await cdp.send('Browser.getVersion');
      st = { cdp, desktopUA: userAgent.replace('HeadlessChrome', 'Chrome'), on: false };
      tvState.set(page, st);
      // 유튜브를 벗어나면(뒤로 가기 등) 원래대로
      page.on('framenavigated', (f) => {
        if (f === page.mainFrame() && st.on && !isYouTube(f.url())) setTVUA(page, false).catch(() => {});
      });
    }
    if (st.on === on) return;
    await st.cdp.send('Emulation.setUserAgentOverride', { userAgent: on ? YOUTUBE_TV_UA : st.desktopUA });
    st.on = on;
  }
  async function open(page, url) {
    let u;
    try { u = new URL(url); } catch (_) { return; }
    if (!url.startsWith(LAUNCHER.split('?')[0]) && !(u.protocol === 'https:' && ALLOWED.has(u.hostname))) return;
    await setTVUA(page, isYouTubeTV(url));
    await page.goto(url);
  }

  // 관리 프로그램 역할: 주입 스크립트의 부탁(홈, 복구 메뉴, 진짜 키 입력, 서비스 열기)을 처리
  await context.exposeBinding('settopHost', async ({ page }, payload) => {
    const msg = JSON.parse(payload);
    console.log('[host]', msg);
    if (msg.type === 'open') await open(page, msg.url);
    else if (msg.type === 'home') await page.goto(LAUNCHER);
    else if (msg.type === 'recovery') await page.goto(LAUNCHER + '#recovery');
    else if (msg.type === 'key') await page.keyboard.press(msg.key === ' ' ? 'Space' : msg.key);
  });
  await context.addInitScript({ content: bundle({ dev: true, launcherUrl: LAUNCHER }) });

  const pages = context.pages();
  if (pages[0]) await pages[0].reload();
  console.log(`런처: ${LAUNCHER}\n프로필: ${PROFILE}\n끝내려면 Ctrl+C`);

  if (headless) {
    // 시험: 런처가 뜨고 주입 대상이 아닌지(런처는 자체 키 처리)만 확인하고 끝낸다
    const p = context.pages()[0];
    await p.waitForTimeout(800);
    console.log('title:', await p.title(), '| settopHost:', await p.evaluate(() => typeof window.settopHost));
    await browser.close().catch(() => {});
    chrome.kill();
    process.exit(0);
  }

  const stop = () => { chrome.kill(); process.exit(0); };
  process.on('SIGINT', stop);
  chrome.on('exit', () => process.exit(0));
})().catch((e) => { console.error(e); process.exit(1); });
