// 주입 스크립트 시험: 넷플릭스 비슷한 가짜 화면(tests/fixtures)에 묶음을 넣고 리모컨 키를 눌러 본다.
// 실행: node tests/inject.e2e.js   (레포 루트를 http://127.0.0.1:8765 로 띄워 둔 상태여야 한다)
// 캡처는 .shots/ 에 저장된다.
'use strict';
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');
const { bundle } = require('../tools/bundle.js');

const BASE = process.env.BASE || 'http://127.0.0.1:8765';
const SHOTS = path.join(__dirname, '..', '.shots');
fs.mkdirSync(SHOTS, { recursive: true });

const K = {
  back: 'Control+Alt+Shift+KeyB',
  rewind: 'Control+Alt+Shift+KeyR',
  forward: 'Control+Alt+Shift+KeyF',
  chUp: 'Control+Alt+Shift+KeyU',
  chDown: 'Control+Alt+Shift+KeyD',
  star: 'Control+Alt+Shift+KeyK',
  hash: 'Control+Alt+Shift+KeyM',
};

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail !== undefined ? '  → ' + JSON.stringify(detail) : ''}`); }
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript({ content: bundle({ site: 'netflix', launcherUrl: BASE + '/launcher/' }) });

  const state = () => page.evaluate(() => window.__settop && window.__settop.state());
  const cur = async () => (await state()).current;
  const press = async (k, wait = 250) => { await page.keyboard.press(k); await page.waitForTimeout(wait); };
  const shot = (n) => page.screenshot({ path: path.join(SHOTS, n + '.png') });
  const typeKeys = async (digits) => {
    for (const d of digits.split(' ')) {
      if (d === '>') { await press('ArrowRight', 60); continue; }
      for (const k of d) await press(k, 60);
    }
  };

  // ---------- 목록 화면 ----------
  console.log('목록 화면');
  await page.goto(BASE + '/tests/fixtures/browse.html');
  await page.waitForTimeout(900);
  check('처음 포커스는 왼쪽 위(홈)', (await cur()) === '홈', await cur());
  await press('ArrowDown', 500);
  check('아래 → 첫 줄 첫 카드', (await cur()) === '지금 1', await cur());
  for (let i = 0; i < 5; i++) await press('ArrowRight', 150);
  check('오른쪽 5번 → 6번째 카드', (await cur()) === '지금 6', await cur());
  await shot('e2e-01-row');
  await press('ArrowRight', 1200);
  check('줄 끝에서 오른쪽 → 줄 화살표로 다음 묶음(7번째 카드)', (await cur()) === '지금 7', await cur());
  const ringInView = () => page.evaluate(() => {
    const r = document.querySelector('settop-ui').shadowRoot.querySelector('.ring').getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth;
  });
  check('다음 묶음의 첫 카드가 화면 안에 다 보임', await ringInView());
  await press('ArrowRight', 300);
  check('오른쪽 → 8번째 카드', (await cur()) === '지금 8', await cur());
  await press('ArrowLeft', 300);
  await press('ArrowLeft', 1200);
  check('왼쪽 끝에 걸친 카드 → 이전 묶음으로 넘김(6번째 카드)', (await cur()) === '지금 6' && await ringInView(), await cur());
  check('스크롤바 숨김 스타일', await page.evaluate(() => !!document.getElementById('settop-noscrollbar')));
  await press('ArrowDown', 600);
  check('아래 → 둘째 줄', /^한국/.test(await cur()), await cur());
  await press('Enter', 600);
  check('확인 → 상세 창 안의 재생 버튼', (await cur()) === '▶ 재생', await cur());
  await shot('e2e-02-modal');
  await press('ArrowRight');
  check('상세 창 안에서만 이동(닫기)', (await cur()) === '닫기', await cur());
  await press('Enter', 600);
  check('닫기 → 상세 창 닫힘', await page.evaluate(() => document.querySelector('.modal').hidden));

  // ---------- 검색 ----------
  console.log('검색');
  for (let i = 0; i < 6; i++) await press('ArrowUp', 200);
  for (let i = 0; i < 8; i++) await press('ArrowRight', 120);
  check('위·오른쪽 → 검색 버튼', (await cur()) === '검색', await cur());
  await press('Enter', 900);
  check('검색 버튼 → 입력 패널이 자동으로 열림', (await state()).panel === true, await state());
  await typeKeys('0 12 5 > 5 221 0');
  const v1 = await page.evaluate(() => document.querySelector('.searchInput').value);
  check('천지인으로 "안녕" 입력 → 검색창 값', v1 === '안녕', v1);
  const results = await page.evaluate(() => document.querySelectorAll('#results a').length);
  check('입력하자마자 검색 결과가 갱신됨', results === 6, results);
  await shot('e2e-03-search-panel');
  await press(K.back, 1200);
  check('이전 → 패널 닫히고 결과로 포커스 이동', !(await state()).panel && /결과 1/.test(await cur()), await state());
  await shot('e2e-04-search-results');

  // ---------- 플레이어 ----------
  console.log('재생 화면');
  await page.goto(BASE + '/tests/fixtures/watch/index.html');
  await page.waitForTimeout(600);
  check('재생 화면 인식', (await state()).player === true, await state());
  await press(K.chUp, 150);
  await press(K.chUp, 400);
  const rate = await page.evaluate(() => document.getElementById('v').playbackRate);
  check('채널▲ 두 번 → 1.5배', rate === 1.5, rate);
  await shot('e2e-05-player-rate');
  await press('ArrowRight');
  await press('ArrowUp');
  await press(K.rewind);
  const log = await page.evaluate(() => document.getElementById('log').textContent.trim());
  check('좌우는 사이트로 그대로(10초 이동), 위아래 음량은 막고, ⏪는 왼쪽 키로 변환', log === 'seek+10 seek-10', log);
  await press(K.chDown, 150);
  await press(K.chDown, 150);
  await press(K.chDown, 150);
  await press(K.chDown, 150);
  const rate2 = await page.evaluate(() => document.getElementById('v').playbackRate);
  check('채널▼ 여러 번 → 최저 0.5배에서 멈춤', rate2 === 0.5, rate2);
  await press(K.back, 900);
  check('이전 → 재생 종료(목록으로)', /browse\.html/.test(page.url()), page.url());

  // ---------- 로그인 ----------
  console.log('로그인');
  await page.goto(BASE + '/tests/fixtures/login.html');
  await page.waitForTimeout(900);
  check('로그인 화면 첫 포커스 = 이메일 입력란', (await cur()) === 'userLoginId', await cur());
  await typeKeys('2 2 > 2');
  check('숫자키를 누르면 바로 패널이 열리고 영문 소문자로 시작', (await state()).panel === true);
  await press('ArrowDown');
  await press('ArrowRight');
  await press('Enter');
  await shot('e2e-06-login-keyboard');
  await press(K.back, 900);
  const email = await page.evaluate(() => document.querySelector('[name=userLoginId]').value);
  check('영문 연타 + 화면 자판 "@"', email === 'ba@', email);
  check('입력 후 포커스가 비밀번호 칸으로', (await cur()) === 'password', await cur());
  await press('Enter', 500);
  await press(K.hash, 100); // abc → ABC
  await typeKeys('8 8 8');
  await press(K.hash, 100); // ABC → 123
  await typeKeys('1 2');
  await shot('e2e-07-password');
  await press(K.back, 900);
  const pw = await page.evaluate(() => document.querySelector('[name=password]').value);
  check('비밀번호: 대문자 + 숫자', pw === 'V12', pw);
  await press('Enter', 500);
  const out = await page.evaluate(() => document.getElementById('out').textContent);
  check('아래로 이동해 로그인 버튼 누름', out === '로그인: ba@ / 3자', out);

  // ---------- 유튜브 광고 ----------
  console.log('유튜브 광고');
  const yt = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  yt.on('pageerror', (e) => errors.push(String(e)));
  await yt.addInitScript({ content: bundle({ site: 'youtube', launcherUrl: BASE + '/launcher/' }) });
  await yt.goto(BASE + '/tests/fixtures/youtube/index.html');
  await yt.waitForFunction(() => window.result && window.result.fetch, null, { timeout: 3000 }).catch(() => {});
  const r = await yt.evaluate(() => window.result);
  const noAds = (o) => !!o && !('adPlacements' in o) && !('playerAds' in o) && !('adSlots' in o);
  check('JSON.parse 영상 정보에서 광고 항목 지움', noAds(r.parse) && 'playabilityStatus' in r.parse, r.parse);
  check('fetch 응답(r.json())에서 광고 항목 지움', noAds(r.fetch) && r.fetch.videoDetails.videoId === 'x', r.fetch);
  check('ytInitialPlayerResponse 에서 광고 항목 지움', noAds(r.initial), r.initial);
  check('playerResponse 로 감싼 응답에서도 지움', noAds(r.wrapped.playerResponse), r.wrapped);
  check('영상 정보가 아닌 응답은 그대로', Array.isArray(r.other.adSlots), r.other);
  check('JSON.parse 가 원래 함수처럼 보임', await yt.evaluate(() => JSON.parse.toString().includes('[native code]')));
  await yt.evaluate(() => { const v = document.getElementById('v'); v.muted = false; v.playbackRate = 1.5; window.startAd(15); });
  await yt.waitForTimeout(600);
  const during = await yt.evaluate(() => { const v = document.getElementById('v'); return { muted: v.muted, rate: v.playbackRate, t: v.currentTime, clicks: window.skipClicks, s: window.__settopAds.state() }; });
  check('광고 중: 소리 끔 + 16배', during.muted && during.rate === 16, during);
  check('짧은 광고는 끝으로 넘김', Math.abs(during.t - 14.9) < 0.01, during);
  check('건너뛰기 버튼을 누름', during.clicks > 0, during);
  await yt.evaluate(() => window.endAd());
  await yt.waitForTimeout(500);
  const after = await yt.evaluate(() => { const v = document.getElementById('v'); return { muted: v.muted, rate: v.playbackRate, s: window.__settopAds.state() }; });
  check('광고가 끝나면 소리·배속 되돌림', !after.muted && after.rate === 1.5 && !after.s.inAd && after.s.skipped === 1, after);
  await yt.evaluate(() => window.startAd(600));
  await yt.waitForTimeout(600);
  const long = await yt.evaluate(() => ({ t: document.getElementById('v').currentTime, rate: document.getElementById('v').playbackRate }));
  check('긴 영상(섞인 광고일 수 있음)은 넘기지 않고 16배만', long.t === 0 && long.rate === 16, long);
  await yt.close();

  check('페이지 오류 없음', errors.length === 0, errors);
  console.log(`\n${pass}/${pass + fail} 통과`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
