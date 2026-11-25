//go:build windows

package osctl

import "testing"

// 실제 재생 장치의 음량을 바꿨다가 되돌린다. 장치가 없으면 건너뛴다.
func TestChangeVolume(t *testing.T) {
	start, err := ChangeVolume(0)
	if err != nil {
		t.Skip(err)
	}
	d := 4
	if start > 90 {
		d = -4
	}
	if got, err := ChangeVolume(d); err != nil || got != start+d {
		t.Errorf("ChangeVolume(%d): %d → %d, %v", d, start, got, err)
	}
	if back, err := ChangeVolume(-d); err != nil || back != start {
		t.Errorf("되돌리기: %d, %v", back, err)
	}
}
