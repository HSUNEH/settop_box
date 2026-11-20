package agent

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"sync"
)

// State 는 데이터 폴더의 state.json. PIN은 설치 후 한 번 만들고 고정한다(스펙 결정 15).
type State struct {
	PIN    string `json:"pin"`
	Secret string `json:"secret"` // 폰 리모컨 로그인 쿠키 서명용
	// Browser 는 디버깅 연결이 실제로 열린 브라우저 실행 방식(결정 10의 대체 순서). 다음 부팅에 먼저 쓴다.
	Browser string `json:"browser,omitempty"`

	path string
	mu   sync.Mutex
}

func newPIN() string {
	n, _ := rand.Int(rand.Reader, big.NewInt(10000))
	return fmt.Sprintf("%04d", n.Int64())
}

func newSecret() string {
	b := make([]byte, 32)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func LoadState(dir string) (*State, error) {
	s := &State{path: filepath.Join(dir, "state.json")}
	if b, err := os.ReadFile(s.path); err == nil {
		if err := json.Unmarshal(b, s); err != nil {
			return nil, fmt.Errorf("%s: %w", s.path, err)
		}
	}
	changed := false
	if len(s.PIN) != 4 {
		s.PIN, changed = newPIN(), true
	}
	if len(s.Secret) < 32 {
		s.Secret, changed = newSecret(), true
	}
	if changed {
		if err := s.save(); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func (s *State) save() error {
	b, _ := json.MarshalIndent(s, "", "  ")
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

func (s *State) GetPIN() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.PIN
}

func (s *State) GetSecret() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.Secret
}

// RegeneratePIN 은 새 PIN을 만든다. 쿠키 서명에 PIN이 들어가므로 기존 폰 로그인도 함께 풀린다.
func (s *State) RegeneratePIN() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	old := s.PIN
	for s.PIN == old {
		s.PIN = newPIN()
	}
	return s.PIN, s.save()
}

func (s *State) GetBrowser() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.Browser
}

func (s *State) SetBrowser(v string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.Browser != v {
		s.Browser = v
		s.save()
	}
}
