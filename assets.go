// Package settopbox 는 관리 프로그램 실행 파일 안에 넣을 웹 파일(런처, 폰 리모컨, 주입 스크립트, 키 매핑)을 묶는다.
// go:embed 는 상위 폴더를 가리킬 수 없어서 이 파일을 레포 루트에 둔다.
package settopbox

import (
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"strings"
)

//go:embed launcher shared config inject remote
var Files embed.FS

// Keymap 은 config/keymap.json 원문.
func Keymap() (json.RawMessage, error) {
	b, err := Files.ReadFile("config/keymap.json")
	return json.RawMessage(b), err
}

// BundleOptions 는 주입 묶음 맨 앞의 window.__SETTOP_CONFIG__ 값.
type BundleOptions struct {
	LauncherURL  string
	Dev          bool
	SiteOverride string
}

// Bundle 은 tools/bundle.js 와 같은 규칙으로 주입 스크립트를 한 덩어리로 만든다:
// 설정 한 줄 + inject/manifest.json 순서의 파일들.
func Bundle(o BundleOptions) (string, error) {
	return bundleFrom(Files, o)
}

func bundleFrom(fsys fs.FS, o BundleOptions) (string, error) {
	var manifest struct {
		Files []string `json:"files"`
	}
	mb, err := fs.ReadFile(fsys, "inject/manifest.json")
	if err != nil {
		return "", err
	}
	if err := json.Unmarshal(mb, &manifest); err != nil {
		return "", fmt.Errorf("inject/manifest.json: %w", err)
	}
	km, err := fs.ReadFile(fsys, "config/keymap.json")
	if err != nil {
		return "", err
	}
	var keymap any
	if err := json.Unmarshal(km, &keymap); err != nil {
		return "", fmt.Errorf("config/keymap.json: %w", err)
	}
	var site any
	if o.SiteOverride != "" {
		site = o.SiteOverride
	}
	cfg := map[string]any{
		"keymap":       keymap,
		"launcherUrl":  o.LauncherURL,
		"dev":          o.Dev,
		"siteOverride": site,
	}
	cb, err := json.Marshal(cfg)
	if err != nil {
		return "", err
	}
	parts := []string{"window.__SETTOP_CONFIG__ = " + string(cb) + ";"}
	for _, f := range manifest.Files {
		src, err := fs.ReadFile(fsys, f)
		if err != nil {
			return "", err
		}
		parts = append(parts, "// ---- "+f+" ----\n"+string(src))
	}
	return strings.Join(parts, "\n"), nil
}
