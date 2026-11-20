package main

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestLoadInstallArgs(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ProgramData", dir)
	os.MkdirAll(filepath.Join(dir, "Settop"), 0o755)
	cases := map[string][]string{
		`{"tvUser":"TV","shell":true,"args":[]}`:                       nil,
		`{"tvUser":"TV","shell":true,"args":["--lite","--lock-idle=10m"]}`: {"--lite", "--lock-idle=10m"},
		"\ufeff" + `{"tvUser":"TV","shell":true,"args":"--lite"}`:        {"--lite"},
	}
	for js, want := range cases {
		os.WriteFile(installPath(), []byte(js), 0o644)
		info := loadInstall()
		if info == nil || info.TVUser != "TV" || !info.Shell || (len(want) > 0 && !reflect.DeepEqual(info.Args, want)) || (len(want) == 0 && len(info.Args) != 0) {
			t.Errorf("%s → %+v", js, info)
		}
	}
}
