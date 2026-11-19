# settop_box

사양 낮은 윈도우 미니PC를 TV용 셋톱박스처럼 쓰기 위한 프로젝트.
키보드·마우스 없이 리모컨이나 휴대폰으로 넷플릭스·디즈니+ 등을 켜고 조작하는 것이 목표.

스펙은 `specs/` 폴더에 정리한다.

## 폴더

- `config/keymap.json` — Btv 리모컨 버튼 → PC 키 매핑(단일 원본)
- `shared/keys.js` — 키 매핑 해석(런처·주입 스크립트 공용)
- `launcher/` — PC가 켜지면 뜨는 첫 화면(서비스 타일 3개 + 문제 해결 메뉴)
- `inject/` — 넷플릭스·디즈니+·유튜브 페이지에 넣는 조작 코드(포커스 이동, 천지인 입력 패널, 재생 조작). 순서는 `inject/manifest.json`
- `tools/bundle.js` — 주입 코드를 한 덩어리로 묶기
- `tools/dev-browser.js` — Mac에서 실제 사이트에 주입해 보는 개발 도구
- `tests/` — 천지인 단위 시험, 가짜 화면(`tests/fixtures/`) 통합 시험

## 런처를 Mac에서 보기

```sh
python3 -m http.server 8765 --bind 127.0.0.1   # 레포 루트에서
open "http://127.0.0.1:8765/launcher/?dev"
```

`?lite`를 붙이면 움직임이 모두 꺼진다(저사양 PC용). `?dev`를 붙이면 키 안내가 뜨고 Esc=이전, Backspace=나가기, H=홈, S=바로가기(문제 해결)로 시험할 수 있다.
실제 리모컨 키(Ctrl+Alt+Shift+글자)도 그대로 동작한다. 관리 프로그램이 아직 없으므로 폰 리모컨·재시작은 "연결 안 됨"으로 나온다.

## 시험

```sh
npm install
python3 -m http.server 8765 --bind 127.0.0.1 &   # 통합 시험용
npm test            # 천지인 35개 + 가짜 화면 통합 25개 (캡처: .shots/)
```

## 실제 넷플릭스·디즈니+에서 해 보기 (Mac)

```sh
node tools/dev-browser.js
```

전용 프로필(`~/.settop-dev-profile`)로 Chrome 창이 뜬다. 처음 한 번은 그 창에서 넷플릭스·디즈니+에 직접 로그인한다.
키: 방향키·Enter, Esc=이전, H=홈, S=바로가기, 숫자=글자, `-`=지우기(*), `=`=문자 변환(#), `[` `]`=배속, `,` `.`=10초 이동.
