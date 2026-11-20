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
- `cmd/settop`, `internal/` — 관리 프로그램(Go). 브라우저 띄우기·감시·조작 코드 주입, 런처 API, 폰 리모컨, TV/PC 모드, 전역 홈 키
- `remote/` — 폰 웹 리모컨 화면
- `install/` — 윈도우 설치 스크립트(`install.cmd` → `install.ps1`)
- `docs/pc-checklist.md` — PC 앞에서 성공 기준 1~7을 확인하는 절차
- `assets.go` — 웹 파일(런처·폰 리모컨·주입 스크립트·키 매핑)을 실행 파일 안에 넣는다
- `tests/` — 천지인 단위 시험, 가짜 화면(`tests/fixtures/`) 통합 시험, 관리 프로그램 통합 시험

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
npm test            # 천지인 35개 + 가짜 화면 통합 25개 + 관리 프로그램 41개 (캡처: .shots/)
```

관리 프로그램 시험에는 Go가 필요하다(`brew install go`). 유튜브 항목은 인터넷이 없으면 건너뛴다.

## PC에 설치

```sh
npm run package:win      # dist/settop-win.zip (settop.exe + install.cmd + install.ps1 + 체크리스트)
```

PC의 관리자 계정에서 압축을 풀고 `install.cmd`를 더블클릭한다. TV 전용 계정 만들기, 자동 로그인(동의 후),
자동 실행, 방화벽, Edge·Chrome 팝업 정책, 업데이트 재시작 억제, 전원을 설정한다.
TV 계정의 첫 로그인 때 관리 프로그램이 셸 교체·알림 끄기를 넣고, 두 번째 부팅부터 작업 표시줄 없이 런처만 뜬다.
옵션: `-AlwaysOn`(절전 안 함, 결정 17), `-NoShell`(셸 교체 대신 전체화면으로 덮기), `-EnableWake`(IR 장치 꽂은 뒤), `-Uninstall`.
그다음 `docs/pc-checklist.md` 순서대로 확인한다.

## 관리 프로그램

```sh
npm run build:win                      # dist/settop.exe (윈도우용, 창 없는 프로그램)
go run ./cmd/settop --dev --browser-mode window   # Mac에서 돌려 보기
```

- 런처: `http://127.0.0.1:8780/launcher/`, 폰 리모컨: `http://<PC 주소>:8781` (PIN은 런처 하단)
- 데이터 폴더: 윈도우 `%LOCALAPPDATA%\Settop`(Mac `~/.settop`) — `state.json`(PIN), `settop.log`, 브라우저 프로필
- `settop.exe --tv`: 떠 있는 관리 프로그램을 TV 모드로 되돌린다(바탕화면 "TV 모드" 바로가기용)
- 브라우저는 Edge 키오스크 → Edge 앱 전체화면 → Chrome 키오스크 → Chrome 앱 전체화면 순으로 시도하고, 디버깅 연결이 열린 방식을 기억한다
- 대기(잠금): Btv 리모컨 외부입력 버튼을 누르거나 입력 없이 5분(`--lock-idle`, 재생 중 제외)이면 대기 화면으로 잠그고 리모컨을 무시한다. 홈 두 번으로 푼다. Mac 개발 별칭: L = 외부입력
- 윈도우에서만 하는 일(Mac에서는 시험 못 함): 전역 홈·바로가기 키, 브라우저 창 앞으로 가져오기, 터치패드 진짜 커서, PC 재시작, 탐색기 켜고 끄기

## 실제 넷플릭스·디즈니+에서 해 보기 (Mac)

```sh
node tools/dev-browser.js
```

전용 프로필(`~/.settop-dev-profile`)로 Chrome 창이 뜬다. 처음 한 번은 그 창에서 넷플릭스·디즈니+에 직접 로그인한다.
키: 방향키·Enter, Esc=이전, H=홈, S=바로가기, 숫자=글자, `-`=지우기(*), `=`=문자 변환(#), `[` `]`=배속, `,` `.`=10초 이동.
