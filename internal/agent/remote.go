package agent

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	cookieName  = "settop_remote"
	rememberFor = 30 * 24 * time.Hour // 접속한 폰은 30일 동안 기억(스펙 결정 15)
	maxFails    = 5                   // 이만큼 틀리면
	lockFor     = time.Minute         // 이 시간 동안 PIN을 받지 않는다(4자리라 마구 넣어 보기를 막는다)
)

type remoteAuth struct {
	st *State

	mu     sync.Mutex
	fails  map[string]int
	locked map[string]time.Time
}

func newRemoteAuth(st *State) *remoteAuth {
	return &remoteAuth{st: st, fails: map[string]int{}, locked: map[string]time.Time{}}
}

// 쿠키 값: <만료 유닉스초>.<HMAC(secret, 만료|PIN)>. PIN을 새로 만들면 예전 쿠키는 모두 무효가 된다.
func (ra *remoteAuth) sign(exp int64) string {
	m := hmac.New(sha256.New, []byte(ra.st.GetSecret()))
	m.Write([]byte(strconv.FormatInt(exp, 10) + "|" + ra.st.GetPIN()))
	return hex.EncodeToString(m.Sum(nil))
}

func (ra *remoteAuth) valid(r *http.Request) bool {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return false
	}
	expS, sig, found := strings.Cut(c.Value, ".")
	if !found {
		return false
	}
	exp, err := strconv.ParseInt(expS, 10, 64)
	if err != nil || time.Now().Unix() > exp {
		return false
	}
	return hmac.Equal([]byte(sig), []byte(ra.sign(exp)))
}

func clientIP(r *http.Request) string {
	h, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return h
}

func (ra *remoteAuth) login(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)
	ra.mu.Lock()
	until := ra.locked[ip]
	ra.mu.Unlock()
	if time.Now().Before(until) {
		w.Header().Set("Retry-After", strconv.Itoa(int(time.Until(until).Seconds())+1))
		http.Error(w, "too many attempts", http.StatusTooManyRequests)
		return
	}
	var b struct {
		PIN string `json:"pin"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&b); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if subtle.ConstantTimeCompare([]byte(b.PIN), []byte(ra.st.GetPIN())) != 1 {
		ra.mu.Lock()
		ra.fails[ip]++
		if ra.fails[ip] >= maxFails {
			ra.locked[ip] = time.Now().Add(lockFor)
			ra.fails[ip] = 0
		}
		ra.mu.Unlock()
		http.Error(w, "wrong pin", http.StatusUnauthorized)
		return
	}
	ra.mu.Lock()
	delete(ra.fails, ip)
	ra.mu.Unlock()
	exp := time.Now().Add(rememberFor).Unix()
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    strconv.FormatInt(exp, 10) + "." + ra.sign(exp),
		Path:     "/",
		MaxAge:   int(rememberFor.Seconds()),
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
	})
	writeJSON(w, ok)
}
