package keys

import "testing"

func TestParse(t *testing.T) {
	cases := []struct {
		spec string
		want Key
	}{
		{"Ctrl+Alt+Shift+B", Key{Code: "KeyB", Key: "B", VK: 'B', Ctrl: true, Alt: true, Shift: true}},
		{"ArrowUp", Key{Code: "ArrowUp", Key: "ArrowUp", VK: 0x26}},
		{"5", Key{Code: "Digit5", Key: "5", VK: '5'}},
		{"Escape", Key{Code: "Escape", Key: "Escape", VK: 0x1B}},
	}
	for _, c := range cases {
		got, err := Parse(c.spec)
		if err != nil || got != c.want {
			t.Errorf("Parse(%q) = %+v, %v; want %+v", c.spec, got, err, c.want)
		}
	}
	if _, err := Parse("Hyper+Q"); err == nil {
		t.Error("모르는 수식키는 오류여야 함")
	}
	if k, _ := Parse("Ctrl+Alt+Shift+H"); k.CDPModifiers() != 11 {
		t.Errorf("modifiers = %d, want 11", k.CDPModifiers())
	}
}
