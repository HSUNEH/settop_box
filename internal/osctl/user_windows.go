//go:build windows

package osctl

import (
	"errors"
	"fmt"

	"golang.org/x/sys/windows/registry"
)

// SetupUser 는 TV 계정(지금 로그인한 사용자)의 사용자별 설정을 넣는다(스펙 결정 23).
// 새로 만든 계정은 처음 로그인하기 전에는 설정 파일(NTUSER.DAT)이 없어서 설치 스크립트가 넣을 수 없다.
// 그래서 첫 로그인 때 관리 프로그램이 직접 넣고, 다음 로그인부터 적용된다.
//   - 셸 교체: 탐색기 대신 관리 프로그램(작업 표시줄·바탕화면이 아예 뜨지 않음). shellCmd 가 비면 건너뛴다
//   - 작업 표시줄 자동 숨김(셸 교체가 무시될 때의 대체 방식)
//   - 알림 끄기, "장치 설정 마무리" 같은 권유 화면 끄기
func SetupUser(shellCmd string) error {
	var errs []error
	set := func(path string, fn func(k registry.Key) error) {
		k, _, err := registry.CreateKey(registry.CURRENT_USER, path, registry.SET_VALUE|registry.QUERY_VALUE)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", path, err))
			return
		}
		defer k.Close()
		if err := fn(k); err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", path, err))
		}
	}
	dword := func(name string, v uint32) func(registry.Key) error {
		return func(k registry.Key) error { return k.SetDWordValue(name, v) }
	}

	if shellCmd != "" {
		set(`Software\Microsoft\Windows NT\CurrentVersion\Winlogon`, func(k registry.Key) error {
			if cur, _, err := k.GetStringValue("Shell"); err == nil && cur == shellCmd {
				return nil
			}
			return k.SetStringValue("Shell", shellCmd)
		})
	}

	// 작업 표시줄 자동 숨김: StuckRects3 의 Settings 9번째 바이트 = 3
	if k, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Explorer\StuckRects3`, registry.QUERY_VALUE|registry.SET_VALUE); err == nil {
		if v, _, err := k.GetBinaryValue("Settings"); err == nil && len(v) > 8 && v[8] != 3 {
			v[8] = 3
			if err := k.SetBinaryValue("Settings", v); err != nil {
				errs = append(errs, err)
			}
		}
		k.Close()
	}

	set(`Software\Microsoft\Windows\CurrentVersion\PushNotifications`, dword("ToastEnabled", 0))
	set(`Software\Microsoft\Windows\CurrentVersion\UserProfileEngagement`, dword("ScoobeSystemSettingEnabled", 0))
	set(`Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager`, func(k registry.Key) error {
		for _, n := range []string{
			"SubscribedContent-310093Enabled", // 업데이트 뒤 "새로운 기능" 소개
			"SubscribedContent-338388Enabled",
			"SubscribedContent-338389Enabled", // 팁과 제안
			"SubscribedContent-353698Enabled",
			"SystemPaneSuggestionsEnabled",
			"SoftLandingEnabled",
		} {
			if err := k.SetDWordValue(n, 0); err != nil {
				return err
			}
		}
		return nil
	})
	return errors.Join(errs...)
}
