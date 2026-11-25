//go:build windows

package osctl

import (
	"fmt"
	"math"
	"runtime"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// 윈도우 기본 재생 장치(HDMI 등)의 음량을 Core Audio(IAudioEndpointVolume)로 직접 바꾼다.

var (
	ole32             = windows.NewLazySystemDLL("ole32.dll")
	pCoCreateInstance = ole32.NewProc("CoCreateInstance")

	clsidMMDeviceEnumerator = windows.GUID{Data1: 0xBCDE0395, Data2: 0xE52F, Data3: 0x467C, Data4: [8]byte{0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E}}
	iidMMDeviceEnumerator   = windows.GUID{Data1: 0xA95664D2, Data2: 0x9614, Data3: 0x4F35, Data4: [8]byte{0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6}}
	iidAudioEndpointVolume  = windows.GUID{Data1: 0x5CDF2C82, Data2: 0x841E, Data3: 0x4546, Data4: [8]byte{0x97, 0x22, 0x0C, 0xF7, 0x40, 0x78, 0x22, 0x9A}}

	volumeMu sync.Mutex
)

const clsctxAll = 0x17

// vtable 번호(앞 3개는 IUnknown)
const (
	vtRelease            = 2
	vtGetDefaultEndpoint = 4 // IMMDeviceEnumerator
	vtActivate           = 3 // IMMDevice
	vtSetVolumeScalar    = 7 // IAudioEndpointVolume
	vtGetVolumeScalar    = 9
	vtSetMute            = 14
)

type comObj struct{ vtbl *[32]uintptr }

func (o *comObj) call(method int, args ...uintptr) error {
	all := append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)
	r, _, _ := syscall.SyscallN(o.vtbl[method], all...)
	if int32(r) < 0 {
		return fmt.Errorf("HRESULT 0x%08x", uint32(r))
	}
	return nil
}

func (o *comObj) release() { syscall.SyscallN(o.vtbl[vtRelease], uintptr(unsafe.Pointer(o))) }

// ChangeVolume 은 음량을 delta(%)만큼 바꾸고 바뀐 음량(0~100)을 돌려준다. 음소거되어 있으면 푼다.
// 누를 때마다 기본 장치를 새로 찾는다(TV를 껐다 켜면 HDMI 장치가 바뀔 수 있어서).
func ChangeVolume(delta int) (int, error) {
	volumeMu.Lock()
	defer volumeMu.Unlock()
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	// S_FALSE(1, 이미 초기화됨)도 성공이다
	if err := windows.CoInitializeEx(0, windows.COINIT_MULTITHREADED); err != nil && err != syscall.Errno(1) {
		return 0, fmt.Errorf("CoInitializeEx: %w", err)
	}
	defer windows.CoUninitialize()

	var enum, dev, vol *comObj
	if r, _, _ := pCoCreateInstance.Call(uintptr(unsafe.Pointer(&clsidMMDeviceEnumerator)), 0, clsctxAll,
		uintptr(unsafe.Pointer(&iidMMDeviceEnumerator)), uintptr(unsafe.Pointer(&enum))); int32(r) < 0 {
		return 0, fmt.Errorf("CoCreateInstance: HRESULT 0x%08x", uint32(r))
	}
	defer enum.release()
	// eRender(0), eMultimedia(1)
	if err := enum.call(vtGetDefaultEndpoint, 0, 1, uintptr(unsafe.Pointer(&dev))); err != nil {
		return 0, fmt.Errorf("재생 장치 없음: %w", err)
	}
	defer dev.release()
	if err := dev.call(vtActivate, uintptr(unsafe.Pointer(&iidAudioEndpointVolume)), clsctxAll, 0, uintptr(unsafe.Pointer(&vol))); err != nil {
		return 0, fmt.Errorf("Activate: %w", err)
	}
	defer vol.release()

	get := func() (int, error) {
		var level float32
		err := vol.call(vtGetVolumeScalar, uintptr(unsafe.Pointer(&level)))
		return int(math.Round(float64(level) * 100)), err
	}
	cur, err := get()
	if err != nil {
		return 0, err
	}
	// float 인수: Go는 앞쪽 인수 4개의 비트를 XMM 레지스터에도 넣어 준다
	level := float32(min(100, max(0, cur+delta))) / 100
	if err := vol.call(vtSetVolumeScalar, uintptr(math.Float32bits(level)), 0); err != nil {
		return 0, err
	}
	if err := vol.call(vtSetMute, 0, 0); err != nil {
		return 0, err
	}
	return get()
}
