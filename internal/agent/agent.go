// Package agent 는 셋톱박스 관리 프로그램 본체다(스펙 결정 12, 22~24).
//
//   - TV 모드: 브라우저를 전체화면으로 띄워 런처를 보여 주고, 꺼지거나 멈추면 다시 띄우고, 다른 창이 앞에 오면 되돌린다.
//   - PC 모드: 브라우저를 닫고 감시를 멈춘 뒤 탐색기(바탕화면)를 띄운다. 리모컨 홈이나 "TV 모드" 바로가기로 돌아온다.
//   - 런처 API(127.0.0.1 전용)와 폰 웹 리모컨(같은 와이파이)을 연다.
package agent

import (
	"fmt"
	"log"
	"net"
	"net/http"
	"sync"
	"time"

	settopbox "github.com/HSUNEH/settop_box"
	"github.com/HSUNEH/settop_box/internal/keys"
	"github.com/HSUNEH/settop_box/internal/osctl"
)

type Config struct {
	DataDir     string
	Port        int // 런처·API (127.0.0.1)
	RemotePort  int // 폰 리모컨 (같은 와이파이)
	CDPPort     int
	BrowserKind string   // "" | edge | chrome
	BrowserPath string   // 직접 지정
	BrowserMode string   // auto | kiosk | app | window
	BrowserArgs []string // 추가 인수(시험용 --headless=new 등)
	ProfileDir  string   // 비우면 DataDir/browser-<종류>
	YouTubeUA   string
	Dev         bool          // 런처·주입 스크립트의 개발용 키 별칭
	Lite        bool          // 런처 움직임 끄기
	SignOutOnPC bool          // PC 모드 = 윈도우 로그아웃(TV 계정에서만 켠다. 꺼져 있으면 탐색기를 띄운다)
	LockIdle    time.Duration // 리모컨 입력이 이만큼 없으면 잠금(0이면 끔). 재생 중에는 잠그지 않는다
}

// 유튜브 TV 화면(youtube.com/tv)을 여는 스마트TV 사용자 에이전트. 실제 PC에서 동작을 확인하고 바꾼다(스펙 결정 10).
const DefaultYouTubeUA = "Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36"

const volumeStep = 4 // 음량 버튼 한 번에 바꾸는 크기(%)

const (
	ModeTV = "tv"
	ModePC = "pc"
)

type Agent struct {
	cfg    Config
	state  *State
	keymap keys.Map
	bundle string
	b      *browser

	mu         sync.Mutex
	mode       string
	shell      bool // 관리 프로그램이 윈도우 셸로 시작했다(탐색기 없이)
	startedExp bool // PC 모드에서 우리가 탐색기를 띄웠다
	focusOff   bool
	restarting bool
	failures   int

	// 대기(잠금, 스펙 결정 26): Btv를 보는 동안 리모컨이 PC에 반응하지 않게
	locked    bool
	lastInput time.Time // 마지막 리모컨·폰 입력(또는 재생 중 확인)
	lastHome  time.Time // 잠긴 상태에서 첫 번째 홈을 누른 때
	nextTry   time.Time

	local, remote net.Listener
	auth          *remoteAuth
}

func New(cfg Config) (*Agent, error) {
	if cfg.YouTubeUA == "" {
		cfg.YouTubeUA = DefaultYouTubeUA
	}
	if cfg.BrowserMode == "" {
		cfg.BrowserMode = "auto"
	}
	st, err := LoadState(cfg.DataDir)
	if err != nil {
		return nil, err
	}
	raw, err := settopbox.Keymap()
	if err != nil {
		return nil, err
	}
	km, err := keys.Load(raw)
	if err != nil {
		return nil, fmt.Errorf("config/keymap.json: %w", err)
	}
	a := &Agent{cfg: cfg, state: st, keymap: km, mode: ModeTV, lastInput: time.Now()}
	a.bundle, err = settopbox.Bundle(settopbox.BundleOptions{LauncherURL: a.launcherURL(""), Dev: cfg.Dev})
	if err != nil {
		return nil, err
	}
	a.b = newBrowser(a)
	a.auth = newRemoteAuth(st)
	return a, nil
}

// launcherURL 은 런처 주소. hash 는 "" 또는 "recovery".
func (a *Agent) launcherURL(hash string) string {
	u := fmt.Sprintf("http://127.0.0.1:%d/launcher/", a.cfg.Port)
	q := ""
	if a.cfg.Dev {
		q = "dev"
	}
	if a.cfg.Lite {
		if q != "" {
			q += "&"
		}
		q += "lite"
	}
	if q != "" {
		u += "?" + q
	}
	if hash != "" {
		u += "#" + hash
	}
	return u
}

// Listen 은 두 서버의 포트를 연다. 이미 다른 관리 프로그램이 떠 있으면 실패한다(한 번에 하나만).
func (a *Agent) Listen() error {
	l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", a.cfg.Port))
	if err != nil {
		return err
	}
	r, err := net.Listen("tcp", fmt.Sprintf("0.0.0.0:%d", a.cfg.RemotePort))
	if err != nil {
		l.Close()
		return fmt.Errorf("폰 리모컨 포트: %w", err)
	}
	a.local, a.remote = l, r
	return nil
}

// Run 은 서버를 띄우고 TV 모드로 시작한다. 돌아오지 않는다.
func (a *Agent) Run() error {
	a.shell = !osctl.ExplorerRunning()
	log.Printf("시작: 셸 모드=%v, 런처 %s, 폰 리모컨 :%d", a.shell, a.launcherURL(""), a.cfg.RemotePort)

	go func() { log.Fatal(http.Serve(a.local, a.localHandler())) }()
	go func() { log.Fatal(http.Serve(a.remote, a.remoteHandler())) }()

	var hk []osctl.Hotkey
	for _, id := range []string{"home", "shortcut", "input", "vol_up", "vol_down"} {
		if k, ok := a.keymap[id]; ok {
			hk = append(hk, osctl.Hotkey{ID: id, VK: k.VK, Ctrl: k.Ctrl, Alt: k.Alt, Shift: k.Shift})
		}
	}
	if err := osctl.RegisterHotkeys(hk, a.onHotkey); err != nil && err != osctl.ErrUnsupported {
		log.Printf("전역 단축키: %v", err)
	}

	a.watch()
	return nil
}

func (a *Agent) onHotkey(id string) {
	switch id {
	case "home":
		a.Home()
	case "shortcut":
		a.Touch()
		a.Recovery()
	case "input":
		a.Lock("외부입력 버튼")
	case "vol_up", "vol_down":
		a.Volume(id)
	}
}

// Volume 은 PC 음량을 바꾸고 지금 화면(넷플릭스·디즈니+·유튜브·런처) 위에 표시한다(스펙 결정 27).
// 셸을 바꾼 TV 계정에는 탐색기가 없어 윈도우 음량 키가 동작하지 않으므로 재생 장치를 직접 조절한다.
func (a *Agent) Volume(id string) {
	if a.Locked() {
		return // Btv를 보는 동안
	}
	a.Touch()
	delta := volumeStep
	if id == "vol_down" {
		delta = -volumeStep
	}
	percent, err := osctl.ChangeVolume(delta)
	if err != nil {
		log.Printf("음량 조절 실패: %v", err)
		return
	}
	if a.Mode() == ModeTV {
		a.b.eval(fmt.Sprintf("globalThis.SettopUI && SettopUI.osd('음량 %d')", percent))
	}
}

func (a *Agent) Mode() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.mode
}

func (a *Agent) FocusOff() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.focusOff
}

func (a *Agent) SetFocusOff(off bool) {
	a.mu.Lock()
	a.focusOff = off
	a.mu.Unlock()
	a.b.setFocusOff(off)
}

// watch 는 TV 모드 동안 브라우저를 지킨다: 꺼지면 다시 띄우고, 멈추면 다시 시작하고, 앞으로 가져온다.
func (a *Agent) watch() {
	tick := time.NewTicker(2 * time.Second)
	defer tick.Stop()
	n := 0
	for range tick.C {
		n++
		a.mu.Lock()
		tv := a.mode == ModeTV && !a.restarting
		wait := time.Now().Before(a.nextTry)
		a.mu.Unlock()
		if !tv {
			continue
		}
		if !a.b.running() {
			if wait {
				continue
			}
			a.startBrowser()
			continue
		}
		osctl.KeepForeground(a.b.PID())
		a.checkIdleLock() // 입력 없이 정한 시간이 지났을 때만 화면을 들여다본다
		if n%3 == 0 {     // 6초마다 응답 확인
			if a.b.healthy() {
				a.b.mu.Lock()
				a.b.healthBad = 0
				a.b.mu.Unlock()
			} else {
				a.b.mu.Lock()
				a.b.healthBad++
				bad := a.b.healthBad
				a.b.mu.Unlock()
				log.Printf("브라우저 응답 없음(%d/3)", bad)
				if bad >= 3 {
					a.RestartBrowser()
				}
			}
		}
	}
}

func (a *Agent) startBrowser() {
	if err := a.b.start(); err != nil {
		a.mu.Lock()
		a.failures++
		d := time.Duration(1<<min(a.failures, 6)) * time.Second // 2초 … 64초
		a.nextTry = time.Now().Add(d)
		a.mu.Unlock()
		log.Printf("브라우저를 띄우지 못함: %v (%v 뒤 다시)", err, d)
		return
	}
	a.mu.Lock()
	a.failures = 0
	a.mu.Unlock()
	if focusOff := a.FocusOff(); focusOff {
		a.b.setFocusOff(true)
	}
}

// Home 은 어떤 상태에서도 런처로 돌아온다(스펙 성공 기준 5). PC 모드면 TV 모드로 돌아간다.
func (a *Agent) Home() {
	if a.Mode() == ModePC {
		a.EnterTVMode()
		return
	}
	a.mu.Lock()
	locked := a.locked
	if locked {
		// 잠긴 상태: 1.5초 안에 홈을 두 번 누르면 풀린다
		if time.Since(a.lastHome) < 1500*time.Millisecond {
			a.locked = false
			a.lastHome = time.Time{}
			a.lastInput = time.Now()
			locked = false
			log.Print("잠금 해제(홈 두 번)")
		} else {
			a.lastHome = time.Now()
		}
	} else {
		a.lastInput = time.Now()
	}
	a.mu.Unlock()
	if locked {
		a.b.eval(`window.__settopLockHint && window.__settopLockHint()`)
		if !a.b.running() {
			go a.startBrowser()
		}
		return
	}
	a.goLauncher("")
}

// Touch 는 리모컨·폰 입력이 있었다고 기록한다(자동 잠금 시간 계산).
func (a *Agent) Touch() {
	a.mu.Lock()
	a.lastInput = time.Now()
	a.mu.Unlock()
}

func (a *Agent) Locked() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.locked
}

// Lock 은 대기 화면으로 바꾸고 홈 두 번 말고는 리모컨을 무시한다(스펙 결정 26).
// TV 외부입력 버튼(=Btv로 넘어감)이나 입력 없이 5분이면 잠근다. PC 모드에서는 잠그지 않는다.
func (a *Agent) Lock(reason string) {
	a.mu.Lock()
	if a.mode != ModeTV || a.locked {
		a.mu.Unlock()
		return
	}
	a.locked = true
	a.lastHome = time.Time{}
	a.mu.Unlock()
	log.Printf("잠금(%s)", reason)
	a.goLauncher("")
}

// Unlock 은 폰 리모컨의 잠금 해제 버튼.
func (a *Agent) Unlock() {
	a.mu.Lock()
	was := a.locked
	a.locked = false
	a.lastInput = time.Now()
	a.mu.Unlock()
	if was {
		log.Print("잠금 해제(폰)")
		a.goLauncher("")
	}
}

const playingJS = `(() => {
  try { if (navigator.mediaSession && navigator.mediaSession.playbackState === 'playing') return true; } catch (_) {}
  const vids = [...document.querySelectorAll('video')];
  for (const host of document.querySelectorAll('*')) if (host.shadowRoot) vids.push(...host.shadowRoot.querySelectorAll('video'));
  return vids.some((v) => !v.paused && !v.ended && v.readyState > 2);
})()`

func (a *Agent) checkIdleLock() {
	a.mu.Lock()
	skip := a.cfg.LockIdle <= 0 || a.locked || a.mode != ModeTV
	idle := time.Since(a.lastInput)
	a.mu.Unlock()
	if skip || idle < a.cfg.LockIdle {
		return
	}
	if playing, err := a.b.evalBool(playingJS); err == nil && playing {
		a.Touch() // 재생 중이면 잠그지 않고, 재생이 끝난 뒤부터 다시 센다
		return
	}
	a.Lock(fmt.Sprintf("입력 없이 %v", a.cfg.LockIdle))
}

// Recovery 는 런처의 문제 해결 메뉴를 연다.
func (a *Agent) Recovery() {
	if a.Locked() {
		return // 잠긴 동안에는 홈 두 번만 받는다
	}
	if a.Mode() == ModePC {
		a.EnterTVMode()
	}
	a.goLauncher("recovery")
}

// startHash 는 브라우저를 새로 띄울 때 런처 해시(잠긴 상태면 대기 화면).
func (a *Agent) startHash() string {
	if a.Locked() {
		return "locked"
	}
	return ""
}

func (a *Agent) goLauncher(hash string) {
	if a.Locked() {
		hash = "locked"
	}
	if !a.b.running() {
		go a.startBrowser()
		return
	}
	if err := a.b.navigate("", a.launcherURL(hash)); err != nil {
		log.Printf("런처로 이동 실패(%v) → 브라우저 다시 시작", err)
		a.RestartBrowser()
		return
	}
	osctl.KeepForeground(a.b.PID())
}

// RestartBrowser 는 브라우저를 완전히 닫고 다시 띄운다(복구 메뉴 '앱 다시 시작').
func (a *Agent) RestartBrowser() {
	a.mu.Lock()
	if a.restarting {
		a.mu.Unlock()
		return
	}
	a.restarting = true
	a.mu.Unlock()
	defer func() {
		a.mu.Lock()
		a.restarting = false
		a.mu.Unlock()
	}()
	log.Print("브라우저 다시 시작")
	a.b.stop()
	if a.Mode() == ModeTV {
		a.startBrowser()
	}
}

// EnterPCMode 는 브라우저를 닫고 TV 계정에서 로그아웃한다(스펙 결정 24).
// TV 계정이 아닌 곳(개발)에서는 로그아웃하지 않고 바탕화면만 띄운다.
func (a *Agent) EnterPCMode() {
	a.mu.Lock()
	if a.mode == ModePC {
		a.mu.Unlock()
		return
	}
	a.mode = ModePC
	a.mu.Unlock()
	log.Printf("PC 모드(로그아웃=%v)", a.cfg.SignOutOnPC)
	a.b.stop()
	if a.cfg.SignOutOnPC {
		if err := osctl.SignOut(); err != nil {
			log.Printf("로그아웃 실패(%v) → TV 모드로 되돌림", err)
			a.EnterTVMode()
		}
		return
	}
	if !osctl.ExplorerRunning() {
		if err := osctl.StartExplorer(); err != nil {
			log.Printf("탐색기 시작 실패: %v", err)
		} else {
			a.mu.Lock()
			a.startedExp = true
			a.mu.Unlock()
		}
	}
}

// EnterTVMode 는 (우리가 띄운) 탐색기를 닫고 런처를 다시 띄운다.
func (a *Agent) EnterTVMode() {
	a.mu.Lock()
	if a.mode == ModeTV {
		a.mu.Unlock()
		return
	}
	a.mode = ModeTV
	closeExp := a.startedExp && a.shell // 탐색기가 원래 셸이면(대체 방식) 닫지 않는다
	a.startedExp = false
	a.mu.Unlock()
	log.Print("TV 모드")
	if closeExp {
		if err := osctl.StopExplorer(); err != nil {
			log.Printf("탐색기 종료 실패: %v", err)
		}
	}
	a.startBrowser()
}

// Freeze 는 시험용: 브라우저 프로세스를 멈춘다(성공 기준 5의 '브라우저가 멈춘 상태' 재현).
func (a *Agent) Freeze() error {
	pid := a.b.PID()
	if pid == 0 {
		return fmt.Errorf("브라우저 없음")
	}
	log.Printf("시험: 브라우저(pid %d) 일시 정지", pid)
	return osctl.Suspend(pid)
}

// PressButton 은 리모컨 버튼 하나를 누른 것처럼 한다(폰 리모컨).
func (a *Agent) PressButton(id string) error {
	if id != "home" && a.Locked() {
		return fmt.Errorf("잠금 상태예요. 홈 두 번 또는 '잠금 해제'를 누르세요")
	}
	a.Touch()
	switch id {
	case "home":
		go a.Home()
		return nil
	case "shortcut":
		go a.Recovery()
		return nil
	case "vol_up", "vol_down":
		go a.Volume(id)
		return nil
	}
	k, ok := a.keymap[id]
	if !ok {
		return fmt.Errorf("모르는 버튼 %q", id)
	}
	return a.b.dispatchKey("", k)
}

// Mouse 는 폰 터치패드 동작. 윈도우는 진짜 커서를, 그 밖에서는 페이지 안 마우스 이벤트로 흉내 낸다.
func (a *Agent) Mouse(op string, dx, dy float64) error {
	var err error
	switch op {
	case "move":
		err = osctl.MouseMove(int(dx), int(dy))
	case "click":
		err = osctl.MouseClick(osctl.MouseLeft)
	case "scroll":
		err = osctl.MouseScroll(int(dx), int(dy))
	default:
		return fmt.Errorf("모르는 마우스 동작 %q", op)
	}
	if err == osctl.ErrUnsupported {
		return a.b.mouse(op, dx, dy)
	}
	return err
}

func (a *Agent) Reboot() {
	log.Print("PC 다시 시작")
	a.b.stop()
	if err := osctl.Reboot(); err != nil {
		log.Printf("PC 다시 시작 실패: %v", err)
	}
}

// PowerOff 는 브라우저를 닫고 PC를 끈다(복구 메뉴 'PC 끄기').
func (a *Agent) PowerOff() {
	log.Print("PC 끄기")
	a.b.stop()
	if err := osctl.PowerOff(); err != nil {
		log.Printf("PC 끄기 실패: %v", err)
	}
}

// Shutdown 은 관리 프로그램을 끝낼 때 브라우저를 닫는다.
func (a *Agent) Shutdown() {
	a.mu.Lock()
	a.mode = ModePC // 감시가 다시 띄우지 않게
	a.mu.Unlock()
	a.b.stop()
}
