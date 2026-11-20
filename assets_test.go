package settopbox

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/HSUNEH/settop_box/internal/keys"
)

func TestBundle(t *testing.T) {
	js, err := Bundle(BundleOptions{LauncherURL: "http://127.0.0.1:8780/launcher/"})
	if err != nil {
		t.Fatal(err)
	}
	first, _, _ := strings.Cut(js, "\n")
	var cfg map[string]any
	if err := json.Unmarshal([]byte(strings.TrimSuffix(strings.TrimPrefix(first, "window.__SETTOP_CONFIG__ = "), ";")), &cfg); err != nil {
		t.Fatalf("설정 줄: %v", err)
	}
	if cfg["launcherUrl"] != "http://127.0.0.1:8780/launcher/" || cfg["keymap"] == nil {
		t.Errorf("설정 = %v", cfg)
	}
	// manifest 순서대로 들어가야 한다(keys.js 가 맨 앞, main.js 가 맨 뒤)
	if i, j := strings.Index(js, "// ---- shared/keys.js"), strings.Index(js, "// ---- inject/main.js"); i < 0 || j < i {
		t.Errorf("파일 순서가 이상함: %d %d", i, j)
	}
}

func TestKeymapParses(t *testing.T) {
	raw, _ := Keymap()
	m, err := keys.Load(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(m) != 26 || m["home"].Code != "KeyH" {
		t.Errorf("버튼 %d개, home=%+v", len(m), m["home"])
	}
}
