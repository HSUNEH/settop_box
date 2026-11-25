//go:build windows

package osctl

import (
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	user32 = windows.NewLazySystemDLL("user32.dll")
	ntdll  = windows.NewLazySystemDLL("ntdll.dll")

	pRegisterHotKey           = user32.NewProc("RegisterHotKey")
	pGetMessageW              = user32.NewProc("GetMessageW")
	pGetForegroundWindow      = user32.NewProc("GetForegroundWindow")
	pGetWindowThreadProcessId = user32.NewProc("GetWindowThreadProcessId")
	pSetForegroundWindow      = user32.NewProc("SetForegroundWindow")
	pBringWindowToTop         = user32.NewProc("BringWindowToTop")
	pShowWindow               = user32.NewProc("ShowWindow")
	pIsWindowVisible          = user32.NewProc("IsWindowVisible")
	pIsIconic                 = user32.NewProc("IsIconic")
	pEnumWindows              = user32.NewProc("EnumWindows")
	pGetWindowTextLengthW     = user32.NewProc("GetWindowTextLengthW")
	pAttachThreadInput        = user32.NewProc("AttachThreadInput")
	pSendInput                = user32.NewProc("SendInput")
	pNtSuspendProcess         = ntdll.NewProc("NtSuspendProcess")
)

const (
	modAlt      = 0x0001
	modControl  = 0x0002
	modShift    = 0x0004
	modNoRepeat = 0x4000
	wmHotkey    = 0x0312
	swRestore   = 9

	createNoWindow = 0x08000000
)

// BrowserCandidates 는 Edge를 먼저, 없으면 Chrome을 찾는다(스펙 결정 10).
func BrowserCandidates() []Browser {
	pf := os.Getenv("ProgramFiles")
	pf86 := os.Getenv("ProgramFiles(x86)")
	la := os.Getenv("LOCALAPPDATA")
	return []Browser{
		{Kind: "edge", Path: filepath.Join(pf86, `Microsoft\Edge\Application\msedge.exe`)},
		{Kind: "edge", Path: filepath.Join(pf, `Microsoft\Edge\Application\msedge.exe`)},
		{Kind: "chrome", Path: filepath.Join(pf, `Google\Chrome\Application\chrome.exe`)},
		{Kind: "chrome", Path: filepath.Join(pf86, `Google\Chrome\Application\chrome.exe`)},
		{Kind: "chrome", Path: filepath.Join(la, `Google\Chrome\Application\chrome.exe`)},
	}
}

// ---------- 전역 단축키 ----------

type winMsg struct {
	Hwnd     uintptr
	Message  uint32
	WParam   uintptr
	LParam   uintptr
	Time     uint32
	Pt       struct{ X, Y int32 }
	LPrivate uint32
}

// RegisterHotkeys 는 전용 스레드에서 단축키를 등록하고 메시지를 기다린다.
// 등록된 단축키는 다른 프로그램(브라우저)에 전달되지 않는다.
func RegisterHotkeys(keys []Hotkey, fn func(id string)) error {
	errc := make(chan error, 1)
	go func() {
		runtime.LockOSThread() // 단축키는 등록한 스레드의 메시지 큐로 온다
		var errs []string
		for i, k := range keys {
			mods := uintptr(modNoRepeat)
			if k.Ctrl {
				mods |= modControl
			}
			if k.Alt {
				mods |= modAlt
			}
			if k.Shift {
				mods |= modShift
			}
			if r, _, e := pRegisterHotKey.Call(0, uintptr(i+1), mods, uintptr(k.VK)); r == 0 {
				errs = append(errs, fmt.Sprintf("%s(%v)", k.ID, e))
			}
		}
		if len(errs) == len(keys) {
			errc <- fmt.Errorf("단축키 등록 실패: %s", strings.Join(errs, ", "))
			return
		}
		if len(errs) > 0 {
			log.Printf("일부 단축키 등록 실패: %s", strings.Join(errs, ", "))
		}
		errc <- nil
		var m winMsg
		for {
			r, _, _ := pGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
			if int32(r) <= 0 {
				return
			}
			if m.Message == wmHotkey {
				if i := int(m.WParam) - 1; i >= 0 && i < len(keys) {
					go fn(keys[i].ID)
				}
			}
		}
	}()
	return <-errc
}

// ---------- 브라우저를 앞으로 ----------

func windowPID(h uintptr) (pid uint32, tid uint32) {
	r, _, _ := pGetWindowThreadProcessId.Call(h, uintptr(unsafe.Pointer(&pid)))
	return pid, uint32(r)
}

func processName(pid uint32) string {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return ""
	}
	defer windows.CloseHandle(h)
	buf := make([]uint16, windows.MAX_PATH)
	n := uint32(len(buf))
	if err := windows.QueryFullProcessImageName(h, 0, &buf[0], &n); err != nil {
		return ""
	}
	return strings.ToLower(filepath.Base(windows.UTF16ToString(buf[:n])))
}

var (
	enumMu    sync.Mutex
	enumPID   uint32
	enumFound uintptr
	enumCB    = windows.NewCallback(func(h, _ uintptr) uintptr {
		if v, _, _ := pIsWindowVisible.Call(h); v == 0 {
			return 1
		}
		if n, _, _ := pGetWindowTextLengthW.Call(h); n == 0 {
			return 1
		}
		if pid, _ := windowPID(h); pid == enumPID {
			enumFound = h
			return 0
		}
		return 1
	})
)

func findWindow(pid uint32) uintptr {
	enumMu.Lock()
	defer enumMu.Unlock()
	enumPID, enumFound = pid, 0
	pEnumWindows.Call(enumCB, 0)
	return enumFound
}

// 앞에 와도 그냥 두는 프로그램(관리자가 쓰는 작업 관리자, 로그인·권한 창, 관리 프로그램 자신)
var allowForeground = map[string]bool{
	"taskmgr.exe": true, "logonui.exe": true, "consent.exe": true,
	"msedge.exe": true, "chrome.exe": true,
}

// KeepForeground 는 다른 창이 앞에 와 있으면 브라우저 창을 다시 앞으로 가져온다(스펙 결정 23).
func KeepForeground(browserPID int) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	fg, _, _ := pGetForegroundWindow.Call()
	var fgTID uint32
	if fg != 0 {
		pid, tid := windowPID(fg)
		fgTID = tid
		if int(pid) == browserPID || pid == uint32(os.Getpid()) {
			return
		}
		if allowForeground[processName(pid)] {
			return
		}
	}
	h := findWindow(uint32(browserPID))
	if h == 0 {
		return
	}
	cur := windows.GetCurrentThreadId()
	if fg != 0 && fgTID != 0 && fgTID != cur {
		// 백그라운드 프로그램은 바로 SetForegroundWindow 할 수 없어서 앞 창의 입력 큐에 잠깐 붙는다
		pAttachThreadInput.Call(uintptr(cur), uintptr(fgTID), 1)
		defer pAttachThreadInput.Call(uintptr(cur), uintptr(fgTID), 0)
	}
	if ic, _, _ := pIsIconic.Call(h); ic != 0 {
		pShowWindow.Call(h, swRestore)
	}
	pBringWindowToTop.Call(h)
	pSetForegroundWindow.Call(h)
}

// ---------- 마우스(폰 리모컨 터치패드) ----------

const (
	inputMouse     = 0
	mouseMove      = 0x0001
	mouseLeftDown  = 0x0002
	mouseLeftUp    = 0x0004
	mouseRightDown = 0x0008
	mouseRightUp   = 0x0010
	mouseWheel     = 0x0800
	mouseHWheel    = 0x1000
)

type mouseInput struct {
	Dx, Dy    int32
	MouseData uint32
	Flags     uint32
	Time      uint32
	ExtraInfo uintptr
}

type input struct {
	Type uint32
	Mi   mouseInput
}

func send(in ...input) error {
	r, _, e := pSendInput.Call(uintptr(len(in)), uintptr(unsafe.Pointer(&in[0])), unsafe.Sizeof(in[0]))
	if int(r) != len(in) {
		return fmt.Errorf("SendInput: %v", e)
	}
	return nil
}

func MouseMove(dx, dy int) error {
	return send(input{Type: inputMouse, Mi: mouseInput{Dx: int32(dx), Dy: int32(dy), Flags: mouseMove}})
}

func MouseClick(button string) error {
	down, up := uint32(mouseLeftDown), uint32(mouseLeftUp)
	if button == MouseRight {
		down, up = mouseRightDown, mouseRightUp
	}
	return send(input{Type: inputMouse, Mi: mouseInput{Flags: down}}, input{Type: inputMouse, Mi: mouseInput{Flags: up}})
}

// MouseScroll: dy > 0 이면 내용이 아래로(웹의 deltaY 방향), dx > 0 이면 오른쪽.
func MouseScroll(dx, dy int) error {
	var in []input
	if dy != 0 {
		in = append(in, input{Type: inputMouse, Mi: mouseInput{MouseData: uint32(int32(-dy)), Flags: mouseWheel}})
	}
	if dx != 0 {
		in = append(in, input{Type: inputMouse, Mi: mouseInput{MouseData: uint32(int32(dx)), Flags: mouseHWheel}})
	}
	if len(in) == 0 {
		return nil
	}
	return send(in...)
}

// ---------- 프로세스·전원·탐색기 ----------

// HideCmd 는 콘솔 창이 깜빡이지 않게 한다(관리 프로그램은 창 없는 GUI 프로그램으로 빌드한다).
func HideCmd(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
}

func run(name string, args ...string) error {
	cmd := exec.Command(name, args...)
	HideCmd(cmd)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s %s: %v %s", name, strings.Join(args, " "), err, strings.TrimSpace(string(out)))
	}
	return nil
}

func KillTree(pid int) error { return run("taskkill", "/PID", strconv.Itoa(pid), "/T", "/F") }

func Reboot() error { return run("shutdown", "/r", "/t", "0") }

// PowerOff 는 PC를 끈다(빠른 시작이 켜져 있어도 완전 종료가 아니라 윈도우 기본 종료와 같다).
func PowerOff() error { return run("shutdown", "/s", "/t", "0") }

// SignOut 은 지금 계정에서 로그아웃한다.
func SignOut() error { return run("shutdown", "/l") }

// Suspend 는 시험용: 브라우저를 멈춘 상태로 만든다(스펙 성공 기준 5).
func Suspend(pid int) error {
	h, err := windows.OpenProcess(0x0800 /* PROCESS_SUSPEND_RESUME */, false, uint32(pid))
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	if r, _, _ := pNtSuspendProcess.Call(uintptr(h)); r != 0 {
		return fmt.Errorf("NtSuspendProcess: 0x%x", r)
	}
	return nil
}

// ExplorerRunning 은 이 로그인 세션에 탐색기가 떠 있는지 본다.
// 관리 프로그램이 셸로 시작했는지(결정 23) 알아내는 데 쓴다.
func ExplorerRunning() bool {
	var mySession uint32
	if windows.ProcessIdToSessionId(uint32(os.Getpid()), &mySession) != nil {
		return false
	}
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return false
	}
	defer windows.CloseHandle(snap)
	var e windows.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err := windows.Process32First(snap, &e); err == nil; err = windows.Process32Next(snap, &e) {
		if strings.EqualFold(windows.UTF16ToString(e.ExeFile[:]), "explorer.exe") {
			var s uint32
			if windows.ProcessIdToSessionId(e.ProcessID, &s) == nil && s == mySession {
				return true
			}
		}
	}
	return false
}

func StartExplorer() error {
	cmd := exec.Command(filepath.Join(os.Getenv("WINDIR"), "explorer.exe"))
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}

func StopExplorer() error { return run("taskkill", "/F", "/IM", "explorer.exe") }
