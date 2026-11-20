// Package osctl 은 운영체제별 기능을 모은다. 실제 대상은 윈도우(osctl_windows.go)이고,
// 그 밖의 OS(개발용 Mac)에서는 할 수 있는 만큼만 흉내 내거나 ErrUnsupported 를 돌려준다(osctl_other.go).
package osctl

import "errors"

// ErrUnsupported 는 이 OS에서 지원하지 않는 기능.
var ErrUnsupported = errors.New("이 OS에서는 지원하지 않음")

// Hotkey 는 전역 단축키 하나(윈도우 RegisterHotKey).
type Hotkey struct {
	ID    string
	VK    int
	Ctrl  bool
	Alt   bool
	Shift bool
}

// 마우스 버튼
const (
	MouseLeft  = "left"
	MouseRight = "right"
)
