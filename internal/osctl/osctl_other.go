//go:build !windows

package osctl

import (
	"log"
	"os/exec"
	"syscall"
)

// BrowserCandidates 는 개발용 Mac에서 찾을 브라우저(먼저 있는 것을 쓴다).
func BrowserCandidates() []Browser {
	return []Browser{
		{Kind: "chrome", Path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"},
		{Kind: "edge", Path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"},
	}
}

// RegisterHotkeys: 개발 환경에서는 전역 단축키가 없다. 주입 스크립트의 settopHost 호출로 대신한다.
func RegisterHotkeys(keys []Hotkey, fn func(id string)) error { return ErrUnsupported }

// KeepForeground: 개발 환경에서는 하지 않는다.
func KeepForeground(browserPID int) {}

func MouseMove(dx, dy int) error     { return ErrUnsupported }
func MouseClick(button string) error { return ErrUnsupported }
func MouseScroll(dx, dy int) error   { return ErrUnsupported }
func HideCmd(cmd *exec.Cmd)          {}
func ExplorerRunning() bool          { return false }
func StartExplorer() error           { log.Print("(개발 환경) 탐색기 시작 생략"); return nil }
func StopExplorer() error            { log.Print("(개발 환경) 탐색기 종료 생략"); return nil }
func Reboot() error                  { log.Print("(개발 환경) PC 다시 시작 생략"); return nil }
func PowerOff() error                { log.Print("(개발 환경) PC 끄기 생략"); return nil }
func SignOut() error                 { return ErrUnsupported }
func Suspend(pid int) error          { return syscall.Kill(pid, syscall.SIGSTOP) }
func KillTree(pid int) error         { return syscall.Kill(pid, syscall.SIGKILL) }

func ChangeVolume(delta int) (int, error) { return 0, ErrUnsupported }

// SetupUser: 개발 환경에서는 할 일이 없다.
func SetupUser(shellCmd string) error { return nil }
