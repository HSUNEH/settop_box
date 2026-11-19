// 주입 묶음 만들기: node tools/bundle.js [--dev] [--site netflix] [--launcher URL] > out.js
// 관리 프로그램(Go)도 같은 규칙으로 묶는다: 설정 한 줄 + manifest.json 순서의 파일들.
'use strict';
const fs = require('fs');
const path = require('path');

function bundle(opts = {}) {
  const root = path.join(__dirname, '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'inject/manifest.json'), 'utf8'));
  const keymap = JSON.parse(fs.readFileSync(path.join(root, 'config/keymap.json'), 'utf8'));
  const config = {
    keymap,
    launcherUrl: opts.launcherUrl || 'http://127.0.0.1:8765/launcher/',
    dev: !!opts.dev,
    siteOverride: opts.site || null,
  };
  const parts = [`window.__SETTOP_CONFIG__ = ${JSON.stringify(config)};`];
  for (const f of manifest.files) {
    parts.push(`// ---- ${f} ----\n` + fs.readFileSync(path.join(root, f), 'utf8'));
  }
  return parts.join('\n');
}

module.exports = { bundle };

if (require.main === module) {
  const args = process.argv.slice(2);
  const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  process.stdout.write(bundle({ dev: args.includes('--dev'), site: get('--site'), launcherUrl: get('--launcher') }));
}
