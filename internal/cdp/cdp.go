// Package cdp 는 Chrome DevTools Protocol 최소 클라이언트다(브라우저 연결 하나 + flatten 세션).
// 관리 프로그램이 Edge/Chrome에 조작 코드를 주입하고 키·글자·마우스를 보낼 때 쓴다(스펙 결정 10).
package cdp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"
)

type Event struct {
	Method    string
	Params    json.RawMessage
	SessionID string
}

type response struct {
	Result json.RawMessage
	Err    error
}

type Conn struct {
	ws      *websocket.Conn
	writeMu sync.Mutex

	mu      sync.Mutex
	nextID  int64
	pending map[int64]chan response

	events chan Event
	done   chan struct{}
	err    error
}

// ErrClosed 는 연결이 끊겼을 때.
var ErrClosed = errors.New("cdp: 연결 끊김")

// BrowserWSURL 은 http://127.0.0.1:<port>/json/version 에서 브라우저 웹소켓 주소를 얻는다.
func BrowserWSURL(ctx context.Context, port int) (wsURL, userAgent string, err error) {
	req, _ := http.NewRequestWithContext(ctx, "GET", fmt.Sprintf("http://127.0.0.1:%d/json/version", port), nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", "", err
	}
	defer res.Body.Close()
	var v struct {
		WS string `json:"webSocketDebuggerUrl"`
		UA string `json:"User-Agent"`
	}
	if err := json.NewDecoder(res.Body).Decode(&v); err != nil {
		return "", "", err
	}
	if v.WS == "" {
		return "", "", errors.New("cdp: webSocketDebuggerUrl 없음")
	}
	return v.WS, v.UA, nil
}

func Dial(ctx context.Context, wsURL string) (*Conn, error) {
	ws, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		return nil, err
	}
	ws.SetReadLimit(64 << 20)
	c := &Conn{
		ws:      ws,
		pending: map[int64]chan response{},
		events:  make(chan Event, 256),
		done:    make(chan struct{}),
	}
	go c.readLoop()
	return c, nil
}

// Events 는 받은 이벤트. 연결이 끊기면 닫힌다.
func (c *Conn) Events() <-chan Event { return c.events }

// Done 은 연결이 끊기면 닫힌다.
func (c *Conn) Done() <-chan struct{} { return c.done }

func (c *Conn) Close() error {
	return c.ws.Close(websocket.StatusNormalClosure, "")
}

// CloseNow 는 상대 응답을 기다리지 않고 끊는다(멈춘 브라우저용).
func (c *Conn) CloseNow() error { return c.ws.CloseNow() }

func (c *Conn) readLoop() {
	defer func() {
		c.mu.Lock()
		for id, ch := range c.pending {
			ch <- response{Err: ErrClosed}
			delete(c.pending, id)
		}
		c.mu.Unlock()
		close(c.events)
		close(c.done)
	}()
	for {
		_, data, err := c.ws.Read(context.Background())
		if err != nil {
			c.err = err
			return
		}
		var msg struct {
			ID        int64           `json:"id"`
			Method    string          `json:"method"`
			Params    json.RawMessage `json:"params"`
			Result    json.RawMessage `json:"result"`
			SessionID string          `json:"sessionId"`
			Error     *struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(data, &msg) != nil {
			continue
		}
		if msg.ID != 0 {
			c.mu.Lock()
			ch := c.pending[msg.ID]
			delete(c.pending, msg.ID)
			c.mu.Unlock()
			if ch != nil {
				r := response{Result: msg.Result}
				if msg.Error != nil {
					r.Err = fmt.Errorf("cdp: %s (%d)", msg.Error.Message, msg.Error.Code)
				}
				ch <- r
			}
			continue
		}
		if msg.Method != "" {
			select {
			case c.events <- Event{Method: msg.Method, Params: msg.Params, SessionID: msg.SessionID}:
			default:
				// 이벤트를 처리하는 쪽이 밀리면 버린다(응답 대기가 막히지 않게)
			}
		}
	}
}

// Call 은 명령 하나를 보내고 응답을 기다린다. sessionID가 비면 브라우저 대상.
func (c *Conn) Call(ctx context.Context, sessionID, method string, params, result any) error {
	c.mu.Lock()
	c.nextID++
	id := c.nextID
	ch := make(chan response, 1)
	c.pending[id] = ch
	c.mu.Unlock()

	msg := map[string]any{"id": id, "method": method}
	if params != nil {
		msg["params"] = params
	}
	if sessionID != "" {
		msg["sessionId"] = sessionID
	}
	data, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	c.writeMu.Lock()
	err = c.ws.Write(ctx, websocket.MessageText, data)
	c.writeMu.Unlock()
	if err != nil {
		c.forget(id)
		return err
	}
	select {
	case r := <-ch:
		if r.Err != nil {
			return r.Err
		}
		if result != nil && len(r.Result) > 0 {
			return json.Unmarshal(r.Result, result)
		}
		return nil
	case <-ctx.Done():
		c.forget(id)
		return ctx.Err()
	}
}

func (c *Conn) forget(id int64) {
	c.mu.Lock()
	delete(c.pending, id)
	c.mu.Unlock()
}

// CallTimeout 은 시간 제한을 둔 Call.
func (c *Conn) CallTimeout(d time.Duration, sessionID, method string, params, result any) error {
	ctx, cancel := context.WithTimeout(context.Background(), d)
	defer cancel()
	return c.Call(ctx, sessionID, method, params, result)
}
