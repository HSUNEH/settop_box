package main

import (
	"encoding/json"
	"os"
	"os/user"
	"path/filepath"
	"strings"
)

// installInfo 는 install.ps1 이 %ProgramData%\Settop\install.json 에 남기는 설치 정보.
type installInfo struct {
	TVUser string   `json:"tvUser"` // TV 전용 계정 이름. 이 계정에서만 자동으로 뜬다
	Shell  bool     `json:"shell"`  // TV 계정의 셸을 관리 프로그램으로 바꿀지(스펙 결정 23)
	Args   []string `json:"-"`      // 관리 프로그램 추가 인수(예: "--lite", "--lock-idle=10m")

	RawArgs json.RawMessage `json:"args"` // PowerShell 5.1 은 항목이 하나뿐인 배열을 문자열로 쓰기도 해서 둘 다 받는다
}

func installPath() string {
	base := os.Getenv("ProgramData")
	if base == "" {
		home, _ := os.UserHomeDir()
		base = filepath.Join(home, ".settop")
	}
	return filepath.Join(base, "Settop", "install.json")
}

func loadInstall() *installInfo {
	b, err := os.ReadFile(installPath())
	if err != nil {
		return nil
	}
	var info installInfo
	b = []byte(strings.TrimPrefix(string(b), "\ufeff"))
	if json.Unmarshal(b, &info) != nil {
		return nil
	}
	if json.Unmarshal(info.RawArgs, &info.Args) != nil {
		var one string
		if json.Unmarshal(info.RawArgs, &one) == nil && one != "" {
			info.Args = strings.Fields(one)
		}
	}
	return &info
}

// isTVUser 는 지금 로그인한 계정이 TV 계정인지 본다(관리자 계정에서는 뜨지 않게).
func (i *installInfo) isTVUser() bool {
	if i == nil || i.TVUser == "" {
		return true
	}
	u, err := user.Current()
	if err != nil {
		return false
	}
	name := u.Username
	if k := strings.LastIndex(name, `\`); k >= 0 {
		name = name[k+1:]
	}
	return strings.EqualFold(name, i.TVUser)
}

func hasFlag(args []string, names ...string) bool {
	for _, a := range args {
		for _, n := range names {
			if a == "-"+n || a == "--"+n {
				return true
			}
		}
	}
	return false
}
