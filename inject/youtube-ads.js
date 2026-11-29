// 유튜브 광고 줄이기(2026-11-29 사용자 요청: 두 방법을 함께 쓴다).
//  2) 영상 정보(player 응답)에서 광고 항목을 지운다. 페이지 스크립트보다 먼저 실행되므로
//     JSON.parse·Response.json·ytInitialPlayerResponse 를 감싸 둔다(광고 차단기의 json-prune 과 같은 방식).
//  1) 그래도 광고가 나오면(영상에 섞여 오는 광고 등) 소리를 끄고 16배로 감거나 건너뛰기를 누른다.
// 선택자는 2026-11 기준 추정이다. youtube.com/tv 화면에서 확인한 것은 "확인됨"으로 표시한다.
(function (global) {
  'use strict';
  if (global.top !== global || global.__settopAds) return;
  const cfg = global.__SETTOP_CONFIG__ || {};
  if (!/(^|\.)youtube\.com$/.test(location.hostname) && cfg.siteOverride !== 'youtube') return;

  const stats = { pruned: 0, skipped: 0, inAd: false };

  // ---------- 2) 영상 정보에서 광고 항목 지우기 ----------
  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];
  // 영상 정보처럼 생긴 객체에서만 지운다(다른 응답은 건드리지 않게)
  const isPlayerResponse = (x) => x && typeof x === 'object' && !Array.isArray(x) &&
    ('playabilityStatus' in x || 'videoDetails' in x || 'streamingData' in x);
  function strip(x) {
    if (!isPlayerResponse(x)) return 0;
    let n = 0;
    for (const k of AD_KEYS) if (k in x) { delete x[k]; n++; }
    return n;
  }
  function prune(o) {
    try {
      if (!o || typeof o !== 'object') return o;
      let n = strip(o) + strip(o.playerResponse);
      if (Array.isArray(o)) for (const it of o) n += strip(it) + strip(it && it.playerResponse);
      if (n) stats.pruned++;
    } catch (_) { /* 지우다 실패해도 원래 값을 돌려준다 */ }
    return o;
  }
  // 감싼 함수가 원래 함수처럼 보이게(사이트가 toString 으로 검사하는 경우)
  const disguise = (fn, orig) => {
    try { Object.defineProperty(fn, 'toString', { value: () => Function.prototype.toString.call(orig), configurable: true }); } catch (_) { /* 무시 */ }
    return fn;
  };

  const nativeParse = JSON.parse;
  JSON.parse = disguise(function parse(text, reviver) {
    return prune(nativeParse.apply(this, arguments));
  }, nativeParse);

  if (global.Response && Response.prototype.json) {
    const nativeJson = Response.prototype.json;
    Response.prototype.json = disguise(function json() {
      return nativeJson.apply(this, arguments).then(prune);
    }, nativeJson);
  }

  // 일반 유튜브 페이지는 첫 영상 정보를 전역 변수로 심어 둔다
  try {
    let ipr;
    Object.defineProperty(global, 'ytInitialPlayerResponse', {
      configurable: true,
      get: () => ipr,
      set: (v) => { ipr = prune(v); },
    });
  } catch (_) { /* 이미 있으면 그대로 */ }

  // ---------- 1) 나온 광고 넘기기 ----------
  const AD_RATE = 16; // 브라우저가 허용하는 최대 배속
  // 플레이어 바깥 틀에 붙는 광고 표시. TV 화면도 .html5-video-player 를 쓴다(확인됨 2026-11-29).
  // 광고 중 붙는 클래스 이름은 일반 유튜브 기준 추정
  const PLAYER = '.html5-video-player';
  const AD_CLASSES = ['ad-showing', 'ad-interrupting'];
  // 광고 중에만 보이는 요소(추정)
  const AD_MARKERS = [
    '.ytp-ad-player-overlay', '.ytp-ad-player-overlay-layout', '.ytp-ad-preview-container',
    'ytlr-ad-badge-renderer', 'ytlr-ad-preview-renderer', 'ytlr-skip-ad-renderer',
  ].join(',');
  const SKIP_BUTTONS = [
    '.ytp-ad-skip-button', '.ytp-ad-skip-button-modern', '.ytp-skip-ad-button',
    'ytlr-skip-button-renderer', 'ytlr-skip-ad-renderer [role="button"]',
  ].join(',');
  const SEEK_MAX = 120; // 이보다 짧은 광고 영상만 끝으로 넘긴다(영상에 섞인 광고면 본편까지 넘어가지 않게)

  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };

  function adState() {
    const p = document.querySelector(PLAYER);
    if (p && AD_CLASSES.some((c) => p.classList.contains(c))) return 'player';
    const m = document.querySelector(AD_MARKERS);
    return m && visible(m) ? 'marker' : null;
  }

  function video() {
    return document.querySelector(PLAYER + ' video') || document.querySelector('video');
  }

  let saved = null;
  function tick() {
    const ad = adState();
    const v = video();
    if (ad && v) {
      if (!stats.inAd) {
        stats.inAd = true;
        stats.skipped++;
        saved = { muted: v.muted, rate: v.playbackRate };
        if (global.SettopUI) SettopUI.osd('광고 건너뛰는 중');
      }
      if (!v.muted) v.muted = true;
      if (v.playbackRate !== AD_RATE) v.playbackRate = AD_RATE;
      // 끝으로 넘기기는 플레이어가 광고라고 확실히 알릴 때만 한다(추정 표시만으로는 감기만)
      const d = v.duration;
      if (ad === 'player' && isFinite(d) && d > 0 && d <= SEEK_MAX && v.currentTime < d - 0.5) v.currentTime = d - 0.1;
      for (const b of document.querySelectorAll(SKIP_BUTTONS)) {
        if (visible(b)) { b.click(); break; }
      }
    } else if (stats.inAd && !ad) {
      stats.inAd = false;
      if (v && saved) {
        v.muted = saved.muted;
        v.playbackRate = saved.rate;
      }
      saved = null;
    }
  }

  setInterval(tick, 250);
  global.__settopAds = { state: () => ({ ...stats }) };
})(globalThis);
