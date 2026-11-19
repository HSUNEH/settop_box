// 재생 중 조작(스펙 결정 8): 일시정지·10초 이동·배속·재생 종료.
// 넷플릭스는 영상 위치(currentTime)를 직접 바꾸면 오류가 나므로, 이동은 사이트의 방향키 단축키를 쓴다.
(function (global) {
  'use strict';

  const RATE_MIN = 0.5;
  const RATE_MAX = 2;
  const RATE_STEP = 0.25;

  function create(site, ui, host) {
    let wanted = 1;
    try { wanted = Number(sessionStorage.getItem('settop.rate')) || 1; } catch (_) { /* 없어도 동작 */ }

    function videos() {
      const list = [...document.querySelectorAll('video')];
      if (site.shadow) {
        const tw = document.createTreeWalker(document, NodeFilter.SHOW_ELEMENT);
        for (let n = tw.currentNode; n; n = tw.nextNode()) {
          if (n.shadowRoot) list.push(...n.shadowRoot.querySelectorAll('video'));
        }
      }
      return list;
    }

    function video() {
      let best = null, area = 0;
      for (const v of videos()) {
        const r = v.getBoundingClientRect();
        const a = r.width * r.height;
        if (a > area) { area = a; best = v; }
      }
      return best && area > innerWidth * innerHeight * 0.3 ? best : null;
    }

    function active() {
      if (site.isPlayer && site.isPlayer(location)) return true;
      return false;
    }

    const label = (r) => `${r % 1 === 0 ? r.toFixed(1) : String(r)}배`;

    function setRate(r) {
      const v = video();
      wanted = Math.min(RATE_MAX, Math.max(RATE_MIN, Math.round(r / RATE_STEP) * RATE_STEP));
      try { sessionStorage.setItem('settop.rate', String(wanted)); } catch (_) { /* 무시 */ }
      if (v) v.playbackRate = wanted;
      ui.osd(`속도 ${label(wanted)}`);
    }

    // 다음 화로 넘어가거나 사이트가 속도를 되돌려도 고른 배속을 유지
    document.addEventListener('playing', (e) => {
      const v = e.target;
      if (v instanceof HTMLVideoElement && wanted !== 1 && Math.abs(v.playbackRate - wanted) > 0.01) {
        v.playbackRate = wanted;
      }
    }, true);

    function revealControls() {
      const v = video();
      const target = (v && v.parentElement) || document.body;
      const r = target.getBoundingClientRect();
      const opts = { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      target.dispatchEvent(new MouseEvent('mousemove', opts));
      target.dispatchEvent(new PointerEvent('pointermove', opts));
    }

    function exit() {
      if (site.exitPlayer) site.exitPlayer();
      else history.back();
    }

    // true면 이 버튼을 처리했다(페이지로 보내지 않음)
    function handle(btn) {
      const v = video();
      switch (btn) {
        case 'ok':
          if (!v) return false;
          if (v.paused) { v.play().catch(() => {}); ui.osd('▶ 재생'); } else { v.pause(); ui.osd('❚❚ 일시정지'); }
          revealControls();
          return true;
        case 'left': case 'right':
          return false; // 사이트 기본 동작(10초 이동)
        case 'rewind':
          host.pressKey('ArrowLeft'); ui.osd('◀◀ 10초 뒤로'); return true;
        case 'forward':
          host.pressKey('ArrowRight'); ui.osd('10초 앞으로 ▶▶'); return true;
        case 'up': case 'down':
          revealControls(); return true; // 사이트 기본 동작(음량)은 막는다
        case 'ch_up': setRate(wanted + RATE_STEP); return true;
        case 'ch_down': setRate(wanted - RATE_STEP); return true;
        case 'back': case 'exit':
          exit(); return true;
        default:
          return false;
      }
    }

    return { active, handle, video, setRate, get rate() { return wanted; } };
  }

  global.SettopPlayer = { create };
})(globalThis);
