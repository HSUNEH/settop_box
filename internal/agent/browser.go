package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/HSUNEH/settop_box/internal/cdp"
	"github.com/HSUNEH/settop_box/internal/keys"
	"github.com/HSUNEH/settop_box/internal/osctl"
)

// 실행 방식(스펙 결정 10): Edge 키오스크 → Edge 앱 전체화면 → Chrome 키오스크 → Chrome 앱 전체화면.
// window 는 개발용(전체화면 아님).
type plan struct {
	Name string // 예: "edge-kiosk"
	osctl.Browser
	Mode string // kiosk | app | window
}

type page struct {
	sessionID string
	targetID  string
	url       string
	tvUA      bool    // 유튜브 TV 사용자 에이전트를 씌운 상태
	focusOff  string  // 포커스 끄기 스크립트 식별자(없으면 "")
	mx, my    float64 // 마우스 흉내(윈도우가 아닐 때)
}

type browser struct {
	a *Agent

	life sync.Mutex // 시작·종료를 한 번에 하나씩

	mu        sync.Mutex
	conn      *cdp.Conn
	cmd       *exec.Cmd
	pid       int // 실제 브라우저 프로세스(SystemInfo.getProcessInfo 로 확인)
	plan      plan
	defaultUA string
	pages     map[string]*page // sessionID → page
	order     []string         // 붙은 순서. 마지막이 지금 화면
	healthBad int
}

func newBrowser(a *Agent) *browser {
	return &browser{a: a, pages: map[string]*page{}}
}

func (b *browser) running() bool {
	b.mu.Lock()
	c := b.conn
	b.mu.Unlock()
	if c == nil {
		return false
	}
	select {
	case <-c.Done():
		return false
	default:
		return true
	}
}

func (b *browser) PID() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.conn == nil {
		return 0
	}
	return b.pid
}

func (b *browser) plans() []plan {
	cfg := b.a.cfg
	found := osctl.FindBrowsers()
	if cfg.BrowserPath != "" {
		kind := "chrome"
		if strings.Contains(strings.ToLower(cfg.BrowserPath), "edge") {
			kind = "edge"
		}
		found = []osctl.Browser{{Kind: kind, Path: cfg.BrowserPath}}
	}
	modes := []string{"kiosk", "app"}
	if cfg.BrowserMode != "auto" {
		modes = []string{cfg.BrowserMode}
	}
	var out []plan
	seen := map[string]bool{}
	for _, br := range found {
		if cfg.BrowserKind != "" && br.Kind != cfg.BrowserKind {
			continue
		}
		for _, m := range modes {
			name := br.Kind + "-" + m
			if seen[name] {
				continue
			}
			seen[name] = true
			out = append(out, plan{Name: name, Browser: br, Mode: m})
		}
	}
	// 지난번에 동작한 방식을 먼저
	if saved := b.a.state.GetBrowser(); saved != "" {
		for i, p := range out {
			if p.Name == saved && i > 0 {
				out = append([]plan{p}, append(out[:i:i], out[i+1:]...)...)
				break
			}
		}
	}
	return out
}

func (b *browser) args(p plan) []string {
	cfg := b.a.cfg
	profile := cfg.ProfileDir
	if profile == "" {
		profile = filepath.Join(cfg.DataDir, "browser-"+p.Kind) // Edge·Chrome 프로필은 섞지 않는다
	}
	a := []string{
		fmt.Sprintf("--remote-debugging-port=%d", cfg.CDPPort), // 기본값으로 127.0.0.1 에만 열린다
		"--user-data-dir=" + profile,
		"--no-first-run",
		"--no-default-browser-check",
		"--hide-crash-restore-bubble",
		"--disable-session-crashed-bubble",
		"--autoplay-policy=no-user-gesture-required",
	}
	u := b.a.launcherURL(b.a.startHash())
	switch p.Mode {
	case "kiosk":
		if p.Kind == "edge" {
			a = append(a, "--edge-kiosk-type=fullscreen")
		}
		a = append(a, "--kiosk", u)
	case "app":
		a = append(a, "--app="+u, "--start-fullscreen")
	default:
		a = append(a, "--app="+u)
	}
	return append(a, cfg.BrowserArgs...)
}

// start 는 브라우저를 띄우고 디버깅 연결을 연다. 실패하면 다음 실행 방식으로 넘어간다.
func (b *browser) start() error {
	b.life.Lock()
	defer b.life.Unlock()
	if b.running() {
		return nil
	}
	// 관리 프로그램만 다시 켜진 경우: 떠 있는 브라우저를 그대로 쓴다
	if ws, ua, err := cdp.BrowserWSURL(context.Background(), b.a.cfg.CDPPort); err == nil {
		log.Print("이미 떠 있는 브라우저에 연결")
		if err := b.connect(ws, ua, plan{Name: b.a.state.GetBrowser()}); err == nil {
			return nil
		}
	}
	plans := b.plans()
	if len(plans) == 0 {
		return errors.New("Edge·Chrome을 찾지 못했습니다")
	}
	var lastErr error
	for i, p := range plans {
		wait := 20 * time.Second
		if i == 0 {
			wait = 40 * time.Second // 저사양 PC의 첫 실행은 느리다
		}
		if err := b.launch(p, wait); err != nil {
			log.Printf("브라우저 실행 실패(%s): %v", p.Name, err)
			lastErr = err
			b.killLocked()
			continue
		}
		b.a.state.SetBrowser(p.Name)
		return nil
	}
	return lastErr
}

func (b *browser) launch(p plan, wait time.Duration) error {
	args := b.args(p)
	log.Printf("브라우저 실행: %s %s", p.Path, strings.Join(args, " "))
	cmd := exec.Command(p.Path, args...)
	if err := cmd.Start(); err != nil {
		return err
	}
	exited := make(chan struct{})
	go func() { cmd.Wait(); close(exited) }()
	b.mu.Lock()
	b.cmd = cmd
	b.pid = cmd.Process.Pid
	b.mu.Unlock()

	deadline := time.Now().Add(wait)
	for time.Now().Before(deadline) {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		ws, ua, err := cdp.BrowserWSURL(ctx, b.a.cfg.CDPPort)
		cancel()
		if err == nil {
			return b.connect(ws, ua, p)
		}
		select {
		case <-exited:
			// 같은 프로필의 브라우저가 이미 떠 있으면 새 프로세스는 넘겨주고 바로 끝난다. 포트가 열릴 때까지 조금 더 본다.
		default:
		}
		time.Sleep(300 * time.Millisecond)
	}
	return errors.New("디버깅 연결이 열리지 않음")
}

func (b *browser) connect(ws, ua string, p plan) error {
	conn, err := cdp.Dial(context.Background(), ws)
	if err != nil {
		return err
	}
	// b.conn 은 준비가 끝난 뒤에 채운다(그 전에는 '브라우저 없음'으로 본다)
	ready := false
	defer func() {
		if !ready {
			conn.CloseNow()
		}
	}()
	b.mu.Lock()
	b.plan = p
	b.defaultUA = ua
	b.pages = map[string]*page{}
	b.order = nil
	b.healthBad = 0
	b.mu.Unlock()

	// 실제 브라우저 프로세스 번호(실행한 프로세스가 넘겨주고 끝났을 수도 있다)
	var pi struct {
		ProcessInfo []struct {
			Type string `json:"type"`
			ID   int    `json:"id"`
		} `json:"processInfo"`
	}
	if conn.CallTimeout(3*time.Second, "", "SystemInfo.getProcessInfo", nil, &pi) == nil {
		for _, x := range pi.ProcessInfo {
			if x.Type == "browser" {
				b.mu.Lock()
				b.pid = x.ID
				b.mu.Unlock()
			}
		}
	}

	go b.eventLoop(conn)
	if err := conn.CallTimeout(5*time.Second, "", "Target.setDiscoverTargets", map[string]any{"discover": true}, nil); err != nil {
		return err
	}
	if err := conn.CallTimeout(5*time.Second, "", "Target.setAutoAttach", map[string]any{
		"autoAttach": true, "waitForDebuggerOnStart": true, "flatten": true,
		"filter": []map[string]any{{"type": "page", "exclude": false}},
	}, nil); err != nil {
		return err
	}
	// 이미 열려 있던 페이지에도 붙는다
	time.Sleep(300 * time.Millisecond)
	var tl struct {
		TargetInfos []targetInfo `json:"targetInfos"`
	}
	if conn.CallTimeout(5*time.Second, "", "Target.getTargets", nil, &tl) == nil {
		for _, t := range tl.TargetInfos {
			if t.Type == "page" && !t.Attached {
				conn.CallTimeout(5*time.Second, "", "Target.attachToTarget", map[string]any{"targetId": t.TargetID, "flatten": true}, nil)
			}
		}
	}
	b.mu.Lock()
	b.conn = conn
	b.mu.Unlock()
	ready = true
	log.Printf("브라우저 연결됨(%s, pid %d)", p.Name, b.PID())
	return nil
}

type targetInfo struct {
	TargetID string `json:"targetId"`
	Type     string `json:"type"`
	URL      string `json:"url"`
	Attached bool   `json:"attached"`
}

func (b *browser) eventLoop(conn *cdp.Conn) {
	for ev := range conn.Events() {
		switch ev.Method {
		case "Target.attachedToTarget":
			var p struct {
				SessionID          string     `json:"sessionId"`
				TargetInfo         targetInfo `json:"targetInfo"`
				WaitingForDebugger bool       `json:"waitingForDebugger"`
			}
			if json.Unmarshal(ev.Params, &p) == nil {
				go b.setupPage(conn, p.SessionID, p.TargetInfo, p.WaitingForDebugger)
			}
		case "Target.detachedFromTarget":
			var p struct {
				SessionID string `json:"sessionId"`
			}
			if json.Unmarshal(ev.Params, &p) == nil {
				b.mu.Lock()
				delete(b.pages, p.SessionID)
				b.order = remove(b.order, p.SessionID)
				b.mu.Unlock()
			}
		case "Target.targetInfoChanged":
			var p struct {
				TargetInfo targetInfo `json:"targetInfo"`
			}
			if json.Unmarshal(ev.Params, &p) == nil {
				go b.onURL(conn, p.TargetInfo)
			}
		case "Runtime.bindingCalled":
			var p struct {
				Name    string `json:"name"`
				Payload string `json:"payload"`
			}
			if json.Unmarshal(ev.Params, &p) == nil && p.Name == "settopHost" {
				go b.onBinding(ev.SessionID, p.Payload)
			}
		case "Inspector.targetCrashed":
			// 탭이 죽으면(“앗, 이런!” 화면) 런처로 되돌린다
			log.Print("탭이 비정상 종료됨 → 런처로")
			go b.navigate(ev.SessionID, b.a.launcherURL(""))
		}
	}
	log.Print("브라우저 연결 끊김")
}

func remove(s []string, v string) []string {
	out := s[:0]
	for _, x := range s {
		if x != v {
			out = append(out, x)
		}
	}
	return out
}

func (b *browser) setupPage(conn *cdp.Conn, sid string, t targetInfo, waiting bool) {
	call := func(method string, params any, result any) error {
		err := conn.CallTimeout(5*time.Second, sid, method, params, result)
		if err != nil {
			log.Printf("%s 실패(%s): %v", method, t.URL, err)
		}
		return err
	}
	if t.Type != "page" {
		if waiting {
			call("Runtime.runIfWaitingForDebugger", nil, nil)
		}
		return
	}
	p := &page{sessionID: sid, targetID: t.TargetID, url: t.URL, mx: 200, my: 200}
	b.mu.Lock()
	b.pages[sid] = p
	b.order = append(remove(b.order, sid), sid)
	b.mu.Unlock()

	// 순서: 도메인을 켜야 다음 페이지에도 주입이 이어진다(Page.enable 없이는 지금 문서에만 들어간다)
	call("Page.enable", nil, nil)
	call("Runtime.enable", nil, nil)
	call("Runtime.addBinding", map[string]any{"name": "settopHost"}, nil)
	call("Page.addScriptToEvaluateOnNewDocument", map[string]any{"source": b.a.bundle, "runImmediately": true}, nil)
	if b.a.FocusOff() {
		b.applyFocusOff(conn, p, true)
	}
	if isYouTubeTV(t.URL) {
		b.setTVUA(conn, p, true)
	}
	if waiting {
		call("Runtime.runIfWaitingForDebugger", nil, nil)
	}
}

func isYouTubeTV(u string) bool {
	pu, err := url.Parse(u)
	if err != nil {
		return false
	}
	return strings.HasSuffix(pu.Hostname(), "youtube.com") && (pu.Path == "/tv" || strings.HasPrefix(pu.Path, "/tv/"))
}

func isYouTube(u string) bool {
	pu, err := url.Parse(u)
	return err == nil && strings.HasSuffix(pu.Hostname(), "youtube.com")
}

// setTVUA 는 유튜브 TV 화면용 스마트TV 사용자 에이전트를 이 탭에만 씌우거나 되돌린다.
func (b *browser) setTVUA(conn *cdp.Conn, p *page, on bool) {
	b.mu.Lock()
	ua := b.defaultUA
	b.mu.Unlock()
	if on {
		ua = b.a.cfg.YouTubeUA
	}
	if ua == "" {
		return
	}
	if err := conn.CallTimeout(3*time.Second, p.sessionID, "Emulation.setUserAgentOverride", map[string]any{"userAgent": ua}, nil); err == nil {
		b.mu.Lock()
		p.tvUA = on
		b.mu.Unlock()
	}
}

func (b *browser) onURL(conn *cdp.Conn, t targetInfo) {
	b.mu.Lock()
	var p *page
	for _, x := range b.pages {
		if x.targetID == t.TargetID {
			p = x
		}
	}
	if p != nil {
		p.url = t.URL
	}
	b.mu.Unlock()
	// 유튜브를 벗어나면(뒤로 가기 등) 원래 사용자 에이전트로 되돌린다. 넷플릭스·디즈니+에 영향이 없게.
	if p != nil && p.tvUA && !isYouTube(t.URL) {
		b.setTVUA(conn, p, false)
	}
}

type hostMsg struct {
	Type string `json:"type"`
	Key  string `json:"key"`
	URL  string `json:"url"`
}

// onBinding 은 페이지의 window.settopHost(JSON) 부탁을 처리한다(inject/main.js, launcher.js).
func (b *browser) onBinding(sid, payload string) {
	var m hostMsg
	if json.Unmarshal([]byte(payload), &m) != nil {
		return
	}
	switch m.Type {
	case "home":
		b.a.Home()
	case "recovery":
		b.a.Touch()
		b.a.Recovery()
	case "lock":
		b.a.Lock("외부입력 버튼")
	case "activity":
		b.a.Touch()
	case "key":
		b.pressKey(sid, m.Key)
	case "open":
		b.open(sid, m.URL)
	default:
		log.Printf("모르는 부탁: %s", payload)
	}
}

func (b *browser) session(sid string) (*cdp.Conn, *page) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if sid == "" && len(b.order) > 0 {
		sid = b.order[len(b.order)-1]
	}
	return b.conn, b.pages[sid]
}

// 런처에서 열 수 있는 주소(아무 주소나 열지 않게)
func (b *browser) allowedURL(u string) bool {
	if strings.HasPrefix(u, b.a.launcherURL("")) {
		return true
	}
	pu, err := url.Parse(u)
	if err != nil || pu.Scheme != "https" {
		return false
	}
	switch pu.Hostname() {
	case "www.netflix.com", "www.disneyplus.com", "www.youtube.com":
		return true
	}
	return false
}

func (b *browser) open(sid, u string) {
	if !b.allowedURL(u) {
		log.Printf("열지 않음(허용 목록 밖): %s", u)
		return
	}
	b.navigate(sid, u)
}

// navigate 는 탭을 이동한다. 유튜브 TV면 그 탭에만 TV 사용자 에이전트를 씌운다.
func (b *browser) navigate(sid, u string) error {
	conn, p := b.session(sid)
	if conn == nil {
		return errors.New("브라우저 없음")
	}
	if p == nil {
		return conn.CallTimeout(4*time.Second, "", "Target.createTarget", map[string]any{"url": u}, nil)
	}
	want := isYouTubeTV(u)
	if want != p.tvUA {
		b.setTVUA(conn, p, want)
	}
	return conn.CallTimeout(4*time.Second, p.sessionID, "Page.navigate", map[string]any{"url": u}, nil)
}

// pressKey 는 진짜 키 입력(신뢰된 이벤트)을 페이지에 보낸다. spec 은 "ArrowLeft", "Escape", " ", "Ctrl+Alt+Shift+B" 같은 형식.
func (b *browser) pressKey(sid, spec string) error {
	if spec == " " {
		spec = "Space"
	}
	k, err := keys.Parse(spec)
	if err != nil {
		return err
	}
	return b.dispatchKey(sid, k)
}

func (b *browser) dispatchKey(sid string, k keys.Key) error {
	conn, p := b.session(sid)
	if conn == nil || p == nil {
		return errors.New("브라우저 없음")
	}
	down := map[string]any{
		"type": "rawKeyDown", "key": k.Key, "code": k.Code,
		"windowsVirtualKeyCode": k.VK, "nativeVirtualKeyCode": k.VK, "modifiers": k.CDPModifiers(),
	}
	if !k.Ctrl && !k.Alt && !k.Meta {
		switch {
		case k.Code == "Enter":
			down["type"], down["text"] = "keyDown", "\r"
		case len(k.Key) == 1:
			down["type"], down["text"] = "keyDown", k.Key
		}
	}
	if err := conn.CallTimeout(3*time.Second, p.sessionID, "Input.dispatchKeyEvent", down, nil); err != nil {
		return err
	}
	up := map[string]any{
		"type": "keyUp", "key": k.Key, "code": k.Code,
		"windowsVirtualKeyCode": k.VK, "nativeVirtualKeyCode": k.VK, "modifiers": k.CDPModifiers(),
	}
	return conn.CallTimeout(3*time.Second, p.sessionID, "Input.dispatchKeyEvent", up, nil)
}

// insertText 는 지금 포커스된 입력란에 글자를 넣는다(폰 리모컨 글자 입력).
func (b *browser) insertText(text string) error {
	conn, p := b.session("")
	if conn == nil || p == nil {
		return errors.New("브라우저 없음")
	}
	return conn.CallTimeout(3*time.Second, p.sessionID, "Input.insertText", map[string]any{"text": text}, nil)
}

// mouse 는 윈도우가 아닌 개발 환경에서 터치패드를 흉내 낸다(윈도우는 진짜 커서를 움직인다).
func (b *browser) mouse(op string, dx, dy float64) error {
	conn, p := b.session("")
	if conn == nil || p == nil {
		return errors.New("브라우저 없음")
	}
	b.mu.Lock()
	if op == "move" {
		p.mx = clamp(p.mx+dx, 0, 3839)
		p.my = clamp(p.my+dy, 0, 2159)
	}
	x, y := p.mx, p.my
	b.mu.Unlock()
	ev := func(params map[string]any) error {
		params["x"], params["y"] = x, y
		return conn.CallTimeout(3*time.Second, p.sessionID, "Input.dispatchMouseEvent", params, nil)
	}
	switch op {
	case "move":
		return ev(map[string]any{"type": "mouseMoved"})
	case "click":
		if err := ev(map[string]any{"type": "mousePressed", "button": "left", "clickCount": 1}); err != nil {
			return err
		}
		return ev(map[string]any{"type": "mouseReleased", "button": "left", "clickCount": 1})
	case "scroll":
		return ev(map[string]any{"type": "mouseWheel", "deltaX": dx, "deltaY": dy})
	}
	return fmt.Errorf("모르는 마우스 동작 %q", op)
}

func clamp(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

const focusOffJS = `window.__settop && window.__settop.setFocusEnabled && window.__settop.setFocusEnabled(false);`
const focusOnJS = `window.__settop && window.__settop.setFocusEnabled && window.__settop.setFocusEnabled(true);`

// applyFocusOff 는 포커스 기능(노란 테두리 조작)을 끄거나 켠다. 끈 상태는 페이지를 옮겨도 유지한다.
func (b *browser) applyFocusOff(conn *cdp.Conn, p *page, off bool) {
	if off && p.focusOff == "" {
		var r struct {
			Identifier string `json:"identifier"`
		}
		if conn.CallTimeout(3*time.Second, p.sessionID, "Page.addScriptToEvaluateOnNewDocument", map[string]any{"source": focusOffJS}, &r) == nil {
			b.mu.Lock()
			p.focusOff = r.Identifier
			b.mu.Unlock()
		}
	}
	if !off && p.focusOff != "" {
		conn.CallTimeout(3*time.Second, p.sessionID, "Page.removeScriptToEvaluateOnNewDocument", map[string]any{"identifier": p.focusOff}, nil)
		b.mu.Lock()
		p.focusOff = ""
		b.mu.Unlock()
	}
	js := focusOnJS
	if off {
		js = focusOffJS
	}
	conn.CallTimeout(3*time.Second, p.sessionID, "Runtime.evaluate", map[string]any{"expression": js}, nil)
}

func (b *browser) setFocusOff(off bool) {
	b.mu.Lock()
	conn := b.conn
	pages := make([]*page, 0, len(b.pages))
	for _, p := range b.pages {
		pages = append(pages, p)
	}
	b.mu.Unlock()
	if conn == nil {
		return
	}
	for _, p := range pages {
		b.applyFocusOff(conn, p, off)
	}
}

// healthy 는 지금 화면의 탭이 응답하는지 본다.
func (b *browser) healthy() bool {
	conn, p := b.session("")
	if conn == nil {
		return false
	}
	if err := conn.CallTimeout(4*time.Second, "", "Browser.getVersion", nil, nil); err != nil {
		return false
	}
	if p == nil {
		return true
	}
	return conn.CallTimeout(4*time.Second, p.sessionID, "Runtime.evaluate", map[string]any{"expression": "1"}, nil) == nil
}

// stop 은 브라우저를 닫는다. 정상 종료를 먼저 부탁하고, 안 되면 프로세스 트리를 강제로 끝낸다.
func (b *browser) stop() {
	b.life.Lock()
	defer b.life.Unlock()
	b.mu.Lock()
	conn := b.conn
	b.mu.Unlock()
	if conn != nil {
		conn.CallTimeout(2*time.Second, "", "Browser.close", nil, nil)
		select {
		case <-conn.Done():
		case <-time.After(3 * time.Second):
		}
	}
	b.killLocked()
}

func (b *browser) killLocked() {
	b.mu.Lock()
	conn, cmd, pid := b.conn, b.cmd, b.pid
	b.conn, b.cmd, b.pid = nil, nil, 0
	b.pages = map[string]*page{}
	b.order = nil
	b.mu.Unlock()
	if conn != nil {
		conn.CloseNow()
	}
	if pid != 0 {
		osctl.KillTree(pid) // 이미 끝났으면 실패해도 괜찮다
	}
	if cmd != nil && cmd.Process != nil && cmd.Process.Pid != pid {
		cmd.Process.Kill()
	}
	// 디버깅 포트가 닫힐 때까지 잠깐 기다린다(다음 실행이 옛 브라우저에 붙지 않게)
	for i := 0; i < 30; i++ {
		ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
		_, _, err := cdp.BrowserWSURL(ctx, b.a.cfg.CDPPort)
		cancel()
		if err != nil {
			return
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func (b *browser) planName() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.plan.Name
}

// eval 은 지금 화면의 탭에서 식 하나를 실행한다(결과는 버린다).
func (b *browser) eval(expr string) error {
	conn, p := b.session("")
	if conn == nil || p == nil {
		return errors.New("브라우저 없음")
	}
	return conn.CallTimeout(3*time.Second, p.sessionID, "Runtime.evaluate", map[string]any{"expression": expr}, nil)
}

func (b *browser) evalBool(expr string) (bool, error) {
	conn, p := b.session("")
	if conn == nil || p == nil {
		return false, errors.New("브라우저 없음")
	}
	var r struct {
		Result struct {
			Value any `json:"value"`
		} `json:"result"`
	}
	if err := conn.CallTimeout(3*time.Second, p.sessionID, "Runtime.evaluate", map[string]any{"expression": expr, "returnByValue": true}, &r); err != nil {
		return false, err
	}
	v, _ := r.Result.Value.(bool)
	return v, nil
}
