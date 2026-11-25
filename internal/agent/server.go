package agent

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"strings"

	settopbox "github.com/HSUNEH/settop_box"
	qrcode "github.com/skip2/go-qrcode"
)

// localHandler 는 127.0.0.1 전용: 런처 화면과 런처 API(스펙 결정 22).
func (a *Agent) localHandler() http.Handler {
	mux := http.NewServeMux()
	static := http.FileServerFS(settopbox.Files)
	for _, dir := range []string{"/launcher/", "/shared/", "/config/"} {
		mux.Handle("GET "+dir, noCache(static))
	}
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/launcher/", http.StatusFound)
	})

	mux.HandleFunc("GET /api/info", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{"url": a.remoteURL(), "pin": a.state.GetPIN()})
	})
	mux.HandleFunc("GET /api/qr.png", func(w http.ResponseWriter, r *http.Request) {
		png, err := qrcode.Encode(a.remoteURL(), qrcode.Medium, 512)
		if err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(png)
	})
	mux.HandleFunc("GET /api/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, a.status())
	})
	post := func(path string, fn func(w http.ResponseWriter, r *http.Request)) {
		mux.HandleFunc("POST "+path, fn)
	}
	post("/api/restart-browser", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, ok)
		go a.RestartBrowser() // 응답을 보낸 뒤 브라우저를 닫는다
	})
	post("/api/restart-pc", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, ok)
		go a.Reboot()
	})
	post("/api/power-off", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, ok)
		go a.PowerOff()
	})
	post("/api/pin/regenerate", func(w http.ResponseWriter, r *http.Request) {
		pin, err := a.state.RegeneratePIN()
		if err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		writeJSON(w, map[string]any{"pin": pin})
	})
	post("/api/pc-mode", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, ok)
		go a.EnterPCMode()
	})
	post("/api/tv-mode", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, ok)
		go a.EnterTVMode()
	})
	return guardLocal(a.cfg.Port, mux)
}

var ok = map[string]any{"ok": true}

func (a *Agent) status() map[string]any {
	return map[string]any{
		"mode":     a.Mode(),
		"browser":  a.b.running(),
		"pid":      a.b.PID(),
		"plan":     a.b.planName(),
		"focusOff": a.FocusOff(),
		"locked":   a.Locked(),
		"shell":    a.shell,
	}
}

// guardLocal 은 런처 API를 이 PC의 런처만 부르게 한다.
//   - Host 가 127.0.0.1/localhost 가 아니면 거절(DNS 리바인딩 방지)
//   - POST 는 X-Settop 헤더가 있어야 한다. 아무 웹 페이지나 fetch로 'PC 다시 시작'을 부르지 못하게
//     (이 헤더를 붙이면 브라우저가 사전 확인 요청을 보내는데, 우리는 응답하지 않으므로 다른 출처는 막힌다).
func guardLocal(port int, next http.Handler) http.Handler {
	allowed := map[string]bool{
		fmt.Sprintf("127.0.0.1:%d", port): true,
		fmt.Sprintf("localhost:%d", port): true,
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !allowed[r.Host] {
			http.Error(w, "forbidden host", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			if r.Header.Get("X-Settop") != "1" {
				http.Error(w, "missing X-Settop header", http.StatusForbidden)
				return
			}
			if o := r.Header.Get("Origin"); o != "" && !allowed[strings.TrimPrefix(o, "http://")] {
				http.Error(w, "forbidden origin", http.StatusForbidden)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func noCache(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		h.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(v)
}

// remoteURL 은 폰에서 접속할 주소(같은 와이파이의 이 PC 주소).
func (a *Agent) remoteURL() string {
	return fmt.Sprintf("http://%s:%d", lanIP(), a.cfg.RemotePort)
}

// lanIP 는 사설망 IPv4 하나를 고른다(192.168 > 10 > 172.16-31 순).
func lanIP() string {
	best, bestRank := "127.0.0.1", 99
	ifs, _ := net.Interfaces()
	for _, ifc := range ifs {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := ifc.Addrs()
		for _, ad := range addrs {
			ipn, okk := ad.(*net.IPNet)
			if !okk {
				continue
			}
			ip := ipn.IP.To4()
			if ip == nil {
				continue
			}
			rank := 99
			switch {
			case ip[0] == 192 && ip[1] == 168:
				rank = 0
			case ip[0] == 10:
				rank = 1
			case ip[0] == 172 && ip[1] >= 16 && ip[1] < 32:
				rank = 2
			}
			if rank < bestRank {
				best, bestRank = ip.String(), rank
			}
		}
	}
	return best
}

// remoteHandler 는 같은 와이파이의 폰 리모컨(스펙 결정 15). 화면 파일은 누구나, API는 PIN 로그인 뒤에만.
func (a *Agent) remoteHandler() http.Handler {
	mux := http.NewServeMux()
	sub, _ := fs.Sub(settopbox.Files, "remote")
	mux.Handle("GET /", noCache(http.FileServerFS(sub)))
	font, _ := fs.Sub(settopbox.Files, "launcher/assets")
	mux.Handle("GET /assets/", http.StripPrefix("/assets/", http.FileServerFS(font)))

	mux.HandleFunc("POST /api/login", a.auth.login)
	mux.HandleFunc("GET /api/session", func(w http.ResponseWriter, r *http.Request) {
		if !a.auth.valid(r) {
			http.Error(w, "login required", http.StatusUnauthorized)
			return
		}
		writeJSON(w, a.status())
	})

	api := func(path string, fn func(r *http.Request) error) {
		mux.HandleFunc("POST "+path, func(w http.ResponseWriter, r *http.Request) {
			if !a.auth.valid(r) {
				http.Error(w, "login required", http.StatusUnauthorized)
				return
			}
			if r.Header.Get("X-Settop") != "1" {
				http.Error(w, "missing X-Settop header", http.StatusForbidden)
				return
			}
			if path != "/api/button" && path != "/api/lock" {
				a.Touch()
			}
			if err := fn(r); err != nil {
				log.Printf("폰 리모컨 %s: %v", path, err)
				http.Error(w, err.Error(), http.StatusConflict)
				return
			}
			writeJSON(w, ok)
		})
	}
	type body struct {
		ID   string  `json:"id"`
		Text string  `json:"text"`
		Op   string  `json:"op"`
		DX   float64 `json:"dx"`
		DY   float64 `json:"dy"`
		On   bool    `json:"on"`
	}
	read := func(r *http.Request) (body, error) {
		var b body
		err := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 64<<10)).Decode(&b)
		return b, err
	}
	api("/api/button", func(r *http.Request) error {
		b, err := read(r)
		if err != nil {
			return err
		}
		return a.PressButton(b.ID)
	})
	api("/api/text", func(r *http.Request) error {
		b, err := read(r)
		if err != nil {
			return err
		}
		return a.b.insertText(b.Text)
	})
	api("/api/mouse", func(r *http.Request) error {
		b, err := read(r)
		if err != nil {
			return err
		}
		return a.Mouse(b.Op, b.DX, b.DY)
	})
	api("/api/focus", func(r *http.Request) error {
		b, err := read(r)
		if err != nil {
			return err
		}
		a.SetFocusOff(!b.On)
		return nil
	})
	api("/api/restart-browser", func(r *http.Request) error { go a.RestartBrowser(); return nil })
	api("/api/restart-pc", func(r *http.Request) error { go a.Reboot(); return nil })
	api("/api/power-off", func(r *http.Request) error { go a.PowerOff(); return nil })
	api("/api/tv-mode", func(r *http.Request) error { go a.EnterTVMode(); return nil })
	api("/api/pc-mode", func(r *http.Request) error { go a.EnterPCMode(); return nil })
	api("/api/test/freeze", func(r *http.Request) error { return a.Freeze() })
	api("/api/unlock", func(r *http.Request) error { go a.Unlock(); return nil })
	api("/api/lock", func(r *http.Request) error { go a.Lock("폰"); return nil })
	return mux
}
