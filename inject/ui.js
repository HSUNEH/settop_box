// 페이지 위에 그리는 화면 조각: 포커스 테두리, 안내(OSD), 배너, 글자 입력 패널 자리.
// 사이트 CSS와 섞이지 않게 shadow DOM 안에 둔다.
(function (global) {
  'use strict';

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .root { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
      font-family: "Pretendard", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; color: #fff; }
    .ring { position: fixed; left: 0; top: 0; width: 0; height: 0; border-radius: 10px;
      border: 5px solid #ffd400; box-shadow: 0 0 0 3px rgba(0,0,0,.75), 0 0 28px rgba(255,212,0,.45);
      opacity: 0; transition: transform 140ms cubic-bezier(.22,1,.36,1), width 140ms cubic-bezier(.22,1,.36,1),
      height 140ms cubic-bezier(.22,1,.36,1), opacity 150ms; }
    .ring.show { opacity: 1; }
    .osd { position: fixed; top: 7vh; left: 50%; transform: translate(-50%, -1vh); padding: 1.4vh 2.2vw;
      border-radius: 99vw; background: rgba(15,15,20,.88); border: 1px solid rgba(255,255,255,.14);
      font-size: 2vw; font-weight: 800; opacity: 0; transition: opacity 200ms, transform 300ms cubic-bezier(.34,1.56,.64,1); }
    .osd.show { opacity: 1; transform: translate(-50%, 0); }
    .banner { position: fixed; top: 0; left: 0; right: 0; padding: 1.2vh 2vw; background: #b00020;
      font-size: 1.4vw; font-weight: 700; text-align: center; display: none; }
    .banner.show { display: block; }
    .panel-slot { position: fixed; left: 0; right: 0; bottom: 0; pointer-events: auto; }
    @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
  `;

  let host = null;
  let root = null;
  let els = null;

  function ensure() {
    if (els && host.isConnected) return els;
    if (!document.documentElement) return null;
    host = document.createElement('settop-ui');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${CSS}</style><div class="root"><div class="ring"></div><div class="osd"></div><div class="banner"></div><div class="panel-slot"></div></div>`;
    document.documentElement.appendChild(host);
    root = shadow.querySelector('.root');
    els = {
      shadow,
      ring: root.querySelector('.ring'),
      osd: root.querySelector('.osd'),
      banner: root.querySelector('.banner'),
      panelSlot: root.querySelector('.panel-slot'),
    };
    return els;
  }

  function ring(rect) {
    const e = ensure();
    if (!e) return;
    if (!rect) {
      e.ring.classList.remove('show');
      return;
    }
    const pad = 6;
    e.ring.style.transform = `translate(${Math.round(rect.left - pad)}px, ${Math.round(rect.top - pad)}px)`;
    e.ring.style.width = Math.round(rect.width + pad * 2) + 'px';
    e.ring.style.height = Math.round(rect.height + pad * 2) + 'px';
    e.ring.classList.add('show');
  }

  let osdTimer = 0;
  function osd(text, ms) {
    const e = ensure();
    if (!e) return;
    e.osd.textContent = text;
    e.osd.classList.add('show');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => e.osd.classList.remove('show'), ms || 2000);
  }

  function banner(text) {
    const e = ensure();
    if (!e) return;
    e.banner.textContent = text || '';
    e.banner.classList.toggle('show', !!text);
  }

  // 우리 UI 요소인지(포커스 후보에서 뺄 때 쓴다)
  const isOurs = (el) => !!host && (el === host || host.contains(el));

  global.SettopUI = { ensure, ring, osd, banner, isOurs };
})(globalThis);
