package osctl

import "os"

// Browser 는 실행할 브라우저 후보.
type Browser struct {
	Kind string // "edge" | "chrome"
	Path string
}

// FindBrowsers 는 이 PC에 실제로 있는 후보만 돌려준다.
func FindBrowsers() []Browser {
	var out []Browser
	for _, b := range BrowserCandidates() {
		if st, err := os.Stat(b.Path); err == nil && !st.IsDir() {
			out = append(out, b)
		}
	}
	return out
}
