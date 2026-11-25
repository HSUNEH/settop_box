// settop: 셋톱박스 관리 프로그램.
//
//	settop.exe            TV 모드로 시작(윈도우 셸 또는 로그인 자동 실행으로 뜬다)
//	settop.exe --tv       이미 떠 있는 관리 프로그램을 TV 모드로 되돌린다(바탕화면 "TV 모드" 바로가기)
//
// Mac 개발: go run ./cmd/settop --dev --browser-mode window
package main

import (
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/HSUNEH/settop_box/internal/agent"
	"github.com/HSUNEH/settop_box/internal/osctl"
)

// version 은 빌드할 때 넣는다(tools/package-win.sh). 체크리스트 결과와 로그를 맞춰 보는 데 쓴다.
var version = "dev"

type listFlag []string

func (l *listFlag) String() string     { return strings.Join(*l, " ") }
func (l *listFlag) Set(v string) error { *l = append(*l, v); return nil }

func defaultDataDir() string {
	if runtime.GOOS == "windows" {
		if d := os.Getenv("LOCALAPPDATA"); d != "" {
			return filepath.Join(d, "Settop")
		}
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".settop")
}

func main() {
	var cfg agent.Config
	var extra listFlag
	tv := flag.Bool("tv", false, "떠 있는 관리 프로그램을 TV 모드로 되돌린다(없으면 TV 계정에서만 새로 띄운다)")
	autostart := flag.Bool("autostart", false, "로그인 때 자동 실행(셸 또는 시작 프로그램). TV 계정이 아니면 바로 끝난다")
	flag.StringVar(&cfg.DataDir, "data", defaultDataDir(), "설정·로그·브라우저 프로필 폴더")
	flag.IntVar(&cfg.Port, "port", 8780, "런처·API 포트(127.0.0.1)")
	flag.IntVar(&cfg.RemotePort, "remote-port", 8781, "폰 리모컨 포트(같은 와이파이)")
	flag.IntVar(&cfg.CDPPort, "cdp-port", 9222, "브라우저 디버깅 연결 포트(127.0.0.1)")
	flag.StringVar(&cfg.BrowserKind, "browser", "", "edge 또는 chrome (비우면 Edge 먼저)")
	flag.StringVar(&cfg.BrowserPath, "browser-path", "", "브라우저 실행 파일 직접 지정")
	flag.StringVar(&cfg.BrowserMode, "browser-mode", "auto", "auto | kiosk | app | window")
	flag.Var(&extra, "browser-arg", "브라우저 추가 인수(여러 번 가능)")
	flag.StringVar(&cfg.ProfileDir, "profile", "", "브라우저 프로필 폴더(비우면 <data>/browser-<종류>)")
	flag.StringVar(&cfg.YouTubeUA, "youtube-ua", "", "유튜브 TV 화면용 사용자 에이전트")
	flag.BoolVar(&cfg.Dev, "dev", false, "개발용 키 별칭(Esc=이전, H=홈 …)")
	flag.BoolVar(&cfg.Lite, "lite", false, "런처 움직임 끄기(저사양)")
	flag.DurationVar(&cfg.LockIdle, "lock-idle", 5*time.Minute, "리모컨 입력이 이만큼 없으면 대기 화면으로 잠금(0이면 끔, 재생 중 제외)")
	// 자동 실행·바로가기: 설치 정보(install.json)의 추가 인수를 먼저 적용한다(명령줄이 우선)
	args := os.Args[1:]
	info := loadInstall()
	if info != nil && hasFlag(args, "autostart", "tv") {
		args = append(append([]string{}, info.Args...), args...)
	}
	flag.CommandLine.Parse(args)
	cfg.BrowserArgs = extra
	tvUser := info.isTVUser()
	// 설치된 TV 계정에서만 PC 모드가 로그아웃한다(개발 중 관리자 계정이 로그아웃되지 않게)
	cfg.SignOutOnPC = info != nil && info.TVUser != "" && tvUser

	if err := os.MkdirAll(cfg.DataDir, 0o755); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	setupLog(filepath.Join(cfg.DataDir, "settop.log"))
	log.Printf("settop %s", version)

	if *autostart && !tvUser {
		return // 관리자 계정 등: TV 화면을 띄우지 않는다
	}
	if *autostart && info != nil && info.Shell {
		// TV 계정에 처음 로그인했을 때 사용자별 설정(셸 교체, 작업 표시줄 숨김, 알림 끄기)을 넣는다. 다음 로그인부터 적용된다.
		exe, _ := os.Executable()
		if err := osctl.SetupUser(`"` + exe + `" --autostart`); err != nil {
			log.Printf("사용자 설정 일부 실패: %v", err)
		}
	}

	a, err := agent.New(cfg)
	if err != nil {
		log.Fatal(err)
	}
	if err := a.Listen(); err != nil {
		// 이미 떠 있다: --tv 면 그쪽에 TV 모드를 부탁한다
		if *tv {
			if askTV(cfg.Port) == nil {
				return
			}
		}
		if *autostart {
			log.Printf("이미 실행 중이라 끝냄: %v", err)
			return
		}
		log.Fatalf("시작 실패(이미 실행 중일 수 있음): %v", err)
	}
	if *tv && !tvUser {
		return // 관리자 계정의 "TV 모드" 바로가기: 띄울 관리 프로그램이 없다
	}
	// Ctrl+C·종료 신호: 브라우저도 함께 닫는다(개발할 때 브라우저가 남지 않게)
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-sig
		log.Print("종료")
		a.Shutdown()
		os.Exit(0)
	}()
	log.Fatal(a.Run())
}

func askTV(port int) error {
	req, _ := http.NewRequest("POST", fmt.Sprintf("http://127.0.0.1:%d/api/tv-mode", port), nil)
	req.Header.Set("X-Settop", "1")
	c := &http.Client{Timeout: 3 * time.Second}
	res, err := c.Do(req)
	if err != nil {
		return err
	}
	res.Body.Close()
	return nil
}

// setupLog 는 로그를 파일(5MB 넘으면 새로)과 표준 오류에 함께 쓴다. 윈도우 창 없는 빌드에서는 파일만 남는다.
func setupLog(path string) {
	if st, err := os.Stat(path); err == nil && st.Size() > 5<<20 {
		os.Rename(path, path+".old")
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	log.SetOutput(io.MultiWriter(f, os.Stderr))
	log.SetFlags(log.LstdFlags)
}
