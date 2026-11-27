// 사이트별 설정. 사이트가 개편되면 이 파일만 고친다(스펙 리스크 "화면 개편으로 포커스 방식이 깨짐").
// 선택자는 2026-11 기준 추정이며, 실제 화면에서 확인한 것은 "확인됨"으로 표시한다.
(function (global) {
  'use strict';

  const SITES = {
    netflix: {
      name: '넷플릭스',
      match: /(^|\.)netflix\.com$/,
      // 넷플릭스 줄(row)은 스크롤이 아니라 좌우 화살표(handle)로 넘긴다. 화면 밖 카드는 고르지 않는다.
      safeScroll: true,
      onlyOnscreenX: true,
      // 오른쪽 세로 스크롤바가 늘 떠 있었다(2026-11-28 사용자 제보). 리모컨만 쓰므로 숨긴다.
      hideScrollbar: true,
      row: '.lolomoRow, .rowContainer',
      rowNext: '.handleNext, [class*="handleNext"]',
      rowPrev: '.handlePrev, [class*="handlePrev"]',
      ignore: '.handle, .pagination-indicator, .skip-link',
      modal: '.previewModal--container.detail-modal, [role="dialog"], [aria-modal="true"]',
      isPlayer: (loc) => /\/watch(\/|$)/.test(loc.pathname),
      focusRequired: true,
    },
    disney: {
      name: '디즈니+',
      match: /(^|\.)disneyplus\.com$/,
      shadow: true, // 플레이어 등이 shadow DOM 안에 있다
      modal: '[role="dialog"], [aria-modal="true"]',
      isPlayer: (loc) => /\/(play|video)\//.test(loc.pathname),
      focusRequired: true,
    },
    youtube: {
      name: '유튜브',
      match: /(^|\.)youtube\.com$/,
      // youtube.com/tv 는 자체 방향키 조작을 쓴다. 키 변환만 한다.
      mode: 'passthrough',
    },
  };

  function match(hostname, override) {
    if (override && SITES[override]) return { id: override, ...SITES[override] };
    for (const [id, s] of Object.entries(SITES)) {
      if (s.match.test(hostname)) return { id, ...s };
    }
    return null;
  }

  global.SettopSites = { SITES, match };
})(globalThis);
