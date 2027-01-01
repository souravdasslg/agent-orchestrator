package browsercdp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"

	"github.com/coder/websocket"
)

const maxCDPReadBytes = 32 << 20

// CDPError represents a protocol error returned by Chromium's DevTools endpoint.
type CDPError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    string `json:"data,omitempty"`
}

func (e *CDPError) Error() string {
	if e == nil {
		return ""
	}
	if e.Data != "" {
		return fmt.Sprintf("cdp error %d: %s (%s)", e.Code, e.Message, e.Data)
	}
	return fmt.Sprintf("cdp error %d: %s", e.Code, e.Message)
}

// Event is an asynchronous CDP notification from Chromium.
type Event struct {
	SessionID string          `json:"sessionId,omitempty"`
	Method    string          `json:"method"`
	Params    json.RawMessage `json:"params,omitempty"`
}

type cdpRequest struct {
	ID        int64  `json:"id"`
	SessionID string `json:"sessionId,omitempty"`
	Method    string `json:"method"`
	Params    any    `json:"params,omitempty"`
}

type cdpMessage struct {
	ID        int64           `json:"id,omitempty"`
	SessionID string          `json:"sessionId,omitempty"`
	Method    string          `json:"method,omitempty"`
	Params    json.RawMessage `json:"params,omitempty"`
	Result    json.RawMessage `json:"result,omitempty"`
	Error     *CDPError       `json:"error,omitempty"`
}

type cdpResponse struct {
	result json.RawMessage
	err    error
}

// Client multiplexes CDP commands and flattened-session events over one WebSocket.
type Client struct {
	conn *websocket.Conn

	nextID  atomic.Int64
	writeMu sync.Mutex

	mu        sync.Mutex
	closed    bool
	closeErr  error
	pending   map[int64]chan cdpResponse
	listeners map[uint64]func(Event)
	nextSub   uint64

	done chan struct{}
}

// DialCDP connects to a Chromium WebSocket debugger URL.
func DialCDP(ctx context.Context, wsURL string) (*Client, error) {
	conn, res, err := websocket.Dial(ctx, wsURL, nil)
	if res != nil && res.Body != nil {
		_ = res.Body.Close()
	}
	if err != nil {
		return nil, fmt.Errorf("dial cdp %s: %w", wsURL, err)
	}
	conn.SetReadLimit(maxCDPReadBytes)
	c := &Client{
		conn:      conn,
		pending:   make(map[int64]chan cdpResponse),
		listeners: make(map[uint64]func(Event)),
		done:      make(chan struct{}),
	}
	go c.readLoop() //nolint:gosec // The connection outlives the call that opened it.
	return c, nil
}

// OnEvent registers a listener for incoming CDP events and returns an unsubscribe function.
func (c *Client) OnEvent(fn func(Event)) func() {
	c.mu.Lock()
	c.nextSub++
	id := c.nextSub
	c.listeners[id] = fn
	c.mu.Unlock()
	return func() {
		c.mu.Lock()
		delete(c.listeners, id)
		c.mu.Unlock()
	}
}

// Call executes one CDP command (browser-level when sessionID is empty, or on a flattened target session).
func (c *Client) Call(ctx context.Context, sessionID, method string, params, out any) error {
	wait, err := c.start(ctx, sessionID, method, params)
	if err != nil {
		return err
	}
	return wait(ctx, out)
}

// start writes one CDP command and returns a function that waits for its reply,
// so a caller can keep command order without blocking on a slow page.
func (c *Client) start(ctx context.Context, sessionID, method string, params any) (func(context.Context, any) error, error) {
	if c == nil || c.conn == nil {
		return nil, errors.New("cdp client not connected")
	}
	id := c.nextID.Add(1)
	respCh := make(chan cdpResponse, 1)

	c.mu.Lock()
	if c.closed {
		err := c.closeErr
		c.mu.Unlock()
		if err == nil {
			err = errors.New("cdp client closed")
		}
		return nil, err
	}
	c.pending[id] = respCh
	c.mu.Unlock()
	forget := func() {
		c.mu.Lock()
		delete(c.pending, id)
		c.mu.Unlock()
	}

	if err := c.write(ctx, cdpRequest{ID: id, SessionID: sessionID, Method: method, Params: params}); err != nil {
		forget()
		return nil, err
	}

	return func(ctx context.Context, out any) error {
		defer forget()
		select {
		case resp := <-respCh:
			if resp.err != nil {
				return resp.err
			}
			if out != nil && len(resp.result) > 0 {
				if err := json.Unmarshal(resp.result, out); err != nil {
					return fmt.Errorf("cdp decode %s: %w", method, err)
				}
			}
			return nil
		case <-ctx.Done():
			return ctx.Err()
		case <-c.done:
			c.mu.Lock()
			err := c.closeErr
			c.mu.Unlock()
			if err == nil {
				err = errors.New("cdp connection closed")
			}
			return err
		}
	}, nil
}

// notify writes one CDP command and ignores its reply.
func (c *Client) notify(ctx context.Context, sessionID, method string, params any) error {
	if c == nil || c.conn == nil {
		return errors.New("cdp client not connected")
	}
	return c.write(ctx, cdpRequest{ID: c.nextID.Add(1), SessionID: sessionID, Method: method, Params: params})
}

func (c *Client) write(ctx context.Context, req cdpRequest) error {
	body, err := json.Marshal(req)
	if err != nil {
		return err
	}
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	if err := c.conn.Write(ctx, websocket.MessageText, body); err != nil {
		return fmt.Errorf("cdp write %s: %w", req.Method, err)
	}
	return nil
}

// Done closes when the underlying CDP connection terminates.
func (c *Client) Done() <-chan struct{} {
	return c.done
}

// Close shuts down the WebSocket connection and fails any pending calls.
func (c *Client) Close() error {
	if c == nil {
		return nil
	}
	c.failAll(errors.New("cdp client closed"))
	if c.conn == nil {
		return nil
	}
	return c.conn.Close(websocket.StatusNormalClosure, "closed")
}

func (c *Client) readLoop() {
	defer close(c.done)
	for {
		_, data, err := c.conn.Read(context.Background())
		if err != nil {
			c.failAll(err)
			return
		}
		var msg cdpMessage
		if err := json.Unmarshal(data, &msg); err != nil {
			continue
		}
		if msg.ID != 0 {
			c.mu.Lock()
			ch := c.pending[msg.ID]
			delete(c.pending, msg.ID)
			c.mu.Unlock()
			if ch != nil {
				if msg.Error != nil {
					ch <- cdpResponse{err: msg.Error}
				} else {
					ch <- cdpResponse{result: msg.Result}
				}
			}
			continue
		}
		if msg.Method != "" {
			ev := Event{SessionID: msg.SessionID, Method: msg.Method, Params: msg.Params}
			c.mu.Lock()
			fns := make([]func(Event), 0, len(c.listeners))
			for _, fn := range c.listeners {
				fns = append(fns, fn)
			}
			c.mu.Unlock()
			for _, fn := range fns {
				fn(ev)
			}
		}
	}
}

func (c *Client) failAll(err error) {
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return
	}
	c.closed = true
	c.closeErr = err
	for id, ch := range c.pending {
		ch <- cdpResponse{err: err}
		delete(c.pending, id)
	}
	c.mu.Unlock()
}
