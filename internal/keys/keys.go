// Package keys 는 config/keymap.json 의 pcKey("Ctrl+Alt+Shift+B", "ArrowUp", "5")를 해석한다.
// 규칙은 shared/keys.js 의 parse 와 같다.
package keys

import (
	"encoding/json"
	"fmt"
	"strings"
)

type Key struct {
	Code  string // KeyboardEvent.code (KeyB, Digit5, ArrowUp, Enter)
	Key   string // KeyboardEvent.key
	VK    int    // 윈도우 가상 키 코드
	Ctrl  bool
	Alt   bool
	Shift bool
	Meta  bool
}

// CDPModifiers 는 Input.dispatchKeyEvent 의 modifiers 비트(Alt=1, Ctrl=2, Meta=4, Shift=8).
func (k Key) CDPModifiers() int {
	m := 0
	if k.Alt {
		m |= 1
	}
	if k.Ctrl {
		m |= 2
	}
	if k.Meta {
		m |= 4
	}
	if k.Shift {
		m |= 8
	}
	return m
}

var named = map[string]struct {
	key string
	vk  int
}{
	"ArrowLeft": {"ArrowLeft", 0x25}, "ArrowUp": {"ArrowUp", 0x26},
	"ArrowRight": {"ArrowRight", 0x27}, "ArrowDown": {"ArrowDown", 0x28},
	"Enter": {"Enter", 0x0D}, "Escape": {"Escape", 0x1B}, "Space": {" ", 0x20},
	"Backspace": {"Backspace", 0x08}, "Tab": {"Tab", 0x09},
}

// Parse 는 pcKey 하나를 해석한다.
func Parse(spec string) (Key, error) {
	parts := strings.Split(spec, "+")
	last := parts[len(parts)-1]
	var k Key
	for _, p := range parts[:len(parts)-1] {
		switch strings.ToLower(p) {
		case "ctrl":
			k.Ctrl = true
		case "alt":
			k.Alt = true
		case "shift":
			k.Shift = true
		case "meta":
			k.Meta = true
		default:
			return k, fmt.Errorf("모르는 수식키 %q (%s)", p, spec)
		}
	}
	switch {
	case len(last) == 1 && last[0] >= 'a' && last[0] <= 'z' || len(last) == 1 && last[0] >= 'A' && last[0] <= 'Z':
		up := strings.ToUpper(last)
		k.Code = "Key" + up
		k.VK = int(up[0])
		if k.Shift {
			k.Key = up
		} else {
			k.Key = strings.ToLower(up)
		}
	case len(last) == 1 && last[0] >= '0' && last[0] <= '9':
		k.Code = "Digit" + last
		k.Key = last
		k.VK = int(last[0])
	default:
		n, ok := named[last]
		if !ok {
			return k, fmt.Errorf("모르는 키 %q (%s)", last, spec)
		}
		k.Code = last
		k.Key = n.key
		k.VK = n.vk
	}
	return k, nil
}

// Map 은 버튼 id → 키.
type Map map[string]Key

// Load 는 keymap.json 원문에서 버튼 표를 만든다.
func Load(raw []byte) (Map, error) {
	var doc struct {
		Buttons map[string]struct {
			PCKey string `json:"pcKey"`
		} `json:"buttons"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	m := Map{}
	for id, b := range doc.Buttons {
		if b.PCKey == "" {
			continue
		}
		k, err := Parse(b.PCKey)
		if err != nil {
			return nil, fmt.Errorf("버튼 %s: %w", id, err)
		}
		m[id] = k
	}
	return m, nil
}
