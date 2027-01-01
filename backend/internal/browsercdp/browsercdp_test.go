package browsercdp

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/browserstream"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

func TestDiscoverBinaryExplicitAndFallback(t *testing.T) {
	dir := t.TempDir()
	fakeBin := filepath.Join(dir, "fake-chrome")
	if err := os.WriteFile(fakeBin, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	got, err := DiscoverBinary(DiscoverOptions{ExplicitPath: fakeBin, GOOS: "darwin"})
	if err != nil || got != fakeBin {
		t.Fatalf("DiscoverBinary explicit = (%q, %v), want (%q, nil)", got, err, fakeBin)
	}

	_, err = DiscoverBinary(DiscoverOptions{
		GOOS:     "linux",
		LookPath: func(string) (string, error) { return "", errors.New("missing") },
		Stat:     func(string) (os.FileInfo, error) { return nil, os.ErrNotExist },
	})
	if !errors.Is(err, ErrBrowserNotFound) {
		t.Fatalf("DiscoverBinary missing = %v, want ErrBrowserNotFound", err)
	}
}

func TestManagerIdleReap(t *testing.T) {
	var launches atomic.Int32
	mgr := NewManager(ProcessConfig{
		DataDir:     t.TempDir(),
		IdleTimeout: 60 * time.Millisecond,
	})
	mgr.launchFn = func(_ context.Context, _ ProcessConfig) (*Instance, error) {
		launches.Add(1)
		return &Instance{
			exited: make(chan struct{}),
			client: &Client{done: make(chan struct{})},
		}, nil
	}
	defer mgr.Close()

	_, rel1, err := mgr.Acquire(context.Background())
	if err != nil {
		t.Fatalf("Acquire 1: %v", err)
	}
	_, rel2, err := mgr.Acquire(context.Background())
	if err != nil {
		t.Fatalf("Acquire 2: %v", err)
	}
	if launches.Load() != 1 {
		t.Fatalf("launches = %d, want 1", launches.Load())
	}
	rel1()
	time.Sleep(100 * time.Millisecond)
	if !mgr.Running() {
		t.Fatal("manager reaped while second lease still held")
	}
	rel2()
	waitUntil(t, time.Second, "idle Chrome to close", func() bool { return !mgr.Running() })
}

func waitUntil(t *testing.T, timeout time.Duration, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestRenderSOCKS5Isolation(t *testing.T) {
	targetSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("ok"))
	}))
	defer targetSrv.Close()
	targetHost := strings.TrimPrefix(targetSrv.URL, "http://")

	otherSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("secret"))
	}))
	defer otherSrv.Close()
	otherHost := strings.TrimPrefix(otherSrv.URL, "http://")

	var refused atomic.Int32
	proxy, err := startRenderSOCKS5(targetHost, "none", func(string) { refused.Add(1) })
	if err != nil {
		t.Fatalf("startRenderSOCKS5: %v", err)
	}
	defer proxy.Close()

	// Allowed host succeeds.
	if code := socks5Connect(t, proxy.Addr(), targetHost); code != 0x00 {
		t.Fatalf("allowed host reply = 0x%02x, want 0x00", code)
	}
	// Another loopback host is refused on "none".
	if code := socks5Connect(t, proxy.Addr(), otherHost); code != 0x02 {
		t.Fatalf("blocked host reply = 0x%02x, want 0x02", code)
	}
	// External hostname is refused on "none" without DNS lookup.
	if code := socks5Connect(t, proxy.Addr(), "example.com:80"); code != 0x02 {
		t.Fatalf("external host on none reply = 0x%02x, want 0x02", code)
	}
	if refused.Load() < 2 {
		t.Fatalf("refused callback count = %d, want >= 2", refused.Load())
	}

	// Private IP helper checks.
	for _, tc := range []struct {
		ip   string
		want bool
	}{
		{"127.0.0.1", true},
		{"10.0.0.1", true},
		{"192.168.1.5", true},
		{"169.254.169.254", true},
		{"100.64.0.1", true},
		{"::1", true},
		{"8.8.8.8", false},
		{"1.1.1.1", false},
	} {
		if got := isPrivateOrLocalIP(netip.MustParseAddr(tc.ip)); got != tc.want {
			t.Errorf("isPrivateOrLocalIP(%s) = %v, want %v", tc.ip, got, tc.want)
		}
	}
}

func socks5Connect(t *testing.T, proxyAddr, dest string) byte {
	t.Helper()
	conn, err := net.DialTimeout("tcp", proxyAddr, 2*time.Second)
	if err != nil {
		t.Fatalf("dial proxy: %v", err)
	}
	defer conn.Close()
	_, _ = conn.Write([]byte{0x05, 0x01, 0x00})
	var authReply [2]byte
	if _, err := io.ReadFull(conn, authReply[:]); err != nil {
		t.Fatalf("auth reply: %v", err)
	}
	host, portStr, err := net.SplitHostPort(dest)
	if err != nil {
		t.Fatalf("split host port: %v", err)
	}
	var port uint16
	_, _ = fmt.Sscanf(portStr, "%d", &port)
	req := []byte{0x05, 0x01, 0x00, 0x03, byte(len(host))}
	req = append(req, []byte(host)...)
	var pb [2]byte
	binary.BigEndian.PutUint16(pb[:], port)
	req = append(req, pb[:]...)
	_, _ = conn.Write(req)

	var resp [10]byte
	if _, err := io.ReadFull(conn, resp[:]); err != nil {
		t.Fatalf("connect reply: %v", err)
	}
	return resp[1]
}

func TestLiveSystemChromeRuntimeAndStream(t *testing.T) {
	if _, err := DiscoverBinary(DiscoverOptions{}); err != nil {
		t.Skip("no system Chrome installed; skipping live browsercdp integration test")
	}

	pageSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/v1/sessions/s1/renders/"):
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(`<!doctype html><html><body style="margin:0"><div style="height:320px;background:#222;color:#fff">Render OK</div><script>console.log("hello-render");</script></body></html>`))
		default:
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(`<!doctype html><html><head><title>AO Test Page</title></head><body><h1>Welcome</h1><input id="name" placeholder="Name" /><button id="go" onclick="document.title='Clicked:' + document.getElementById('name').value">Submit</button></body></html>`))
		}
	}))
	defer pageSrv.Close()

	rt := NewRuntime(ProcessConfig{
		DataDir:     t.TempDir(),
		IdleTimeout: 30 * time.Second,
	})
	defer rt.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	sid := domain.SessionID("s1")

	// Open, snapshot, fill, click, screenshot, tabs.
	if _, err := rt.Execute(ctx, sid, "open", map[string]any{"url": pageSrv.URL}); err != nil {
		t.Fatalf("open: %v", err)
	}
	snapRes, err := rt.Execute(ctx, sid, "snapshot", map[string]any{"interactive": true})
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	snapMap := snapRes.Value.(map[string]any)
	snapText, _ := snapMap["snapshot"].(string)
	if !strings.Contains(snapText, "@e1") || !strings.Contains(snapText, "Submit") {
		t.Fatalf("unexpected snapshot: %q", snapText)
	}

	if _, err := rt.Execute(ctx, sid, "fill", map[string]any{"ref": "@e1", "text": "Tauri"}); err != nil {
		t.Fatalf("fill: %v", err)
	}
	if _, err := rt.Execute(ctx, sid, "click", map[string]any{"ref": "@e2"}); err != nil {
		t.Fatalf("click: %v", err)
	}
	titleRes, err := rt.Execute(ctx, sid, "get", map[string]any{"property": "title"})
	if err != nil {
		t.Fatalf("get title: %v", err)
	}
	if got := titleRes.Value.(map[string]any)["value"]; got != "Clicked:Tauri" {
		t.Fatalf("title = %v, want Clicked:Tauri", got)
	}

	shotRes, err := rt.Execute(ctx, sid, "screenshot", nil)
	if err != nil {
		t.Fatalf("screenshot: %v", err)
	}
	pngBytes, err := base64.StdEncoding.DecodeString(shotRes.Value.(map[string]any)["data"].(string))
	if err != nil || len(pngBytes) < 8 || string(pngBytes[1:4]) != "PNG" {
		t.Fatalf("invalid screenshot PNG (len=%d err=%v)", len(pngBytes), err)
	}

	// Live screencast stream receives initial state + JPEG frame.
	sub, err := rt.Subscribe(ctx, string(sid))
	if err != nil {
		t.Fatalf("Subscribe: %v", err)
	}
	select {
	case ev := <-sub.Events:
		if ev.Type != "state" {
			t.Fatalf("first event type = %q, want state", ev.Type)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for initial live browser state")
	}
	if err := rt.Send(ctx, string(sid), "navigate", map[string]any{"action": "reload"}); err != nil {
		t.Fatalf("live reload: %v", err)
	}
	select {
	case ev := <-sub.Frames:
		if ev.Frame == nil || len(ev.Frame.JPEG) < 100 || ev.Frame.Width == 0 {
			t.Fatalf("invalid live JPEG frame: %+v", ev.Frame)
		}
	case <-time.After(8 * time.Second):
		t.Fatal("timed out waiting for live JPEG screencast frame")
	}
	sub.Close()

	// Sandboxed RenderCheck + RenderMeasure.
	renderURL := pageSrv.URL + "/api/v1/sessions/s1/renders/r1"
	rcVal, err := rt.RenderCheck(ctx, sid, map[string]any{"url": renderURL, "width": 720, "network": "none"})
	if err != nil {
		t.Fatalf("RenderCheck: %v", err)
	}
	rcMap := rcVal.(map[string]any)
	if rcMap["contentHeight"].(int) < 300 || rcMap["data"].(string) == "" {
		t.Fatalf("unexpected RenderCheck result: %+v", rcMap)
	}

	rmVal, err := rt.RenderMeasure(ctx, sid, map[string]any{"url": renderURL, "widths": []int{400, 800}, "network": "none"})
	if err != nil {
		t.Fatalf("RenderMeasure: %v", err)
	}
	heights := rmVal.(map[string]any)["heights"].([][]int)
	if len(heights) != 2 || heights[0][0] != 400 || heights[1][0] != 800 || heights[0][1] < 300 {
		t.Fatalf("unexpected RenderMeasure heights: %+v", heights)
	}

	if err := rt.DestroySession(ctx, sid); err != nil {
		t.Fatalf("DestroySession: %v", err)
	}
}

// desktopViewer plays the desktop Browser tab against a real Chrome.
type desktopViewer struct {
	t      *testing.T
	rt     *Runtime
	id     string
	sub    *browserstream.Subscription
	state  liveStatePayload
	copied string
	frame  *browserstream.Frame
}

func (v *desktopViewer) send(typ string, payload map[string]any) {
	v.t.Helper()
	if err := v.rt.Send(context.Background(), v.id, typ, payload); err != nil {
		v.t.Fatalf("send %s %v: %v", typ, payload, err)
	}
}

func (v *desktopViewer) until(what string, ok func() bool) {
	v.t.Helper()
	timeout := time.After(10 * time.Second)
	for !ok() {
		select {
		case ev := <-v.sub.Events:
			switch ev.Type {
			case "state":
				v.state = liveStatePayload{}
				if err := json.Unmarshal(ev.Payload, &v.state); err != nil {
					v.t.Fatal(err)
				}
			case "clipboard":
				var p struct{ Text string }
				_ = json.Unmarshal(ev.Payload, &p)
				v.copied = p.Text
			}
		case ev := <-v.sub.Frames:
			v.frame = ev.Frame
		case <-timeout:
			v.t.Fatalf("timed out waiting for %s; state %+v", what, v.state)
		}
	}
}

// drawn waits for the new page's picture: Chrome drops input sent before it.
func (v *desktopViewer) drawn(title string) {
	v.t.Helper()
	v.until(title, func() bool { return v.state.Title == title && !v.state.Loading })
	v.frame = nil
	v.send("view", map[string]any{"visible": false})
	v.send("view", map[string]any{"visible": true, "width": 400, "height": 300, "scale": 1})
	v.until("a picture of "+title, func() bool { return v.frame != nil })
}

func (v *desktopViewer) click(x, y float64) {
	v.t.Helper()
	at := func(phase string) map[string]any {
		return map[string]any{"kind": "pointer", "phase": phase, "x": x / 399, "y": y / 299}
	}
	v.send("input", at("down"))
	v.send("input", at("up"))
}

func (v *desktopViewer) key(key string, modifiers ...string) {
	v.t.Helper()
	for _, phase := range []string{"down", "up"} {
		v.send("input", map[string]any{"kind": "key", "phase": phase, "key": key, "modifiers": modifiers})
	}
}

func TestDesktopBrowserTabAgainstChrome(t *testing.T) {
	if _, err := DiscoverBinary(DiscoverOptions{}); err != nil {
		t.Skip("no system Chrome installed")
	}
	const box = `style="position:absolute;left:0;width:200px;height:40px;`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		if r.URL.Path != "/" {
			_, _ = fmt.Fprintf(w, `<title>page %s %s</title>`, r.URL.Path, r.URL.Query().Get("q"))
			return
		}
		_, _ = w.Write([]byte(`<title>home</title><body style="margin:0;height:3000px">
			<a href="/next" ` + box + `top:0">next</a>
			<form action="/form"><input name="q" ` + box + `top:50px"></form>
			<a href="/popup" target="_blank" ` + box + `top:100px">popup</a>
			<button onclick="document.title='answered '+confirm('sure?')" ` + box + `top:150px">ask</button>
			<script>addEventListener('scroll',()=>document.title='scrolled '+(scrollY>0))</script>`))
	}))
	defer srv.Close()

	rt := NewRuntime(ProcessConfig{DataDir: t.TempDir(), IdleTimeout: 300 * time.Millisecond})
	defer rt.Close()
	sub, err := rt.SubscribeDesktop(context.Background(), "s1")
	if err != nil {
		t.Fatal(err)
	}
	defer sub.Close()
	v := &desktopViewer{t: t, rt: rt, id: "s1", sub: sub}
	view := map[string]any{"visible": true, "width": 400, "height": 300, "scale": 1}

	v.send("view", view)
	v.until("the viewport", func() bool { return v.state.Width == 400 })
	if rt.Manager().Running() {
		t.Fatal("an empty Browser tab started Chrome")
	}

	v.send("navigate", map[string]any{"action": "open", "url": strings.TrimPrefix(srv.URL, "http://")})
	v.until("the home page", func() bool { return v.state.Title == "home" && !v.state.Loading && v.frame != nil })
	if v.state.CanGoBack {
		t.Fatal("the first page offers Back")
	}
	panelSized := func() bool { return v.frame != nil && v.frame.Width == 400 && v.frame.Height == 300 }
	v.until("a picture the size of the panel", panelSized)

	v.send("input", map[string]any{"kind": "wheel", "deltaX": 0, "deltaY": -200})
	v.until("a downward scroll", func() bool { return v.state.Title == "scrolled true" })
	v.send("navigate", map[string]any{"action": "open", "url": srv.URL})
	v.drawn("home")

	v.click(20, 10)
	v.until("the clicked link", func() bool { return v.state.Title == "page /next" && v.state.CanGoBack })
	v.send("navigate", map[string]any{"action": "back"})
	v.until("Back", func() bool { return v.state.Title == "home" && v.state.CanGoForward })
	v.drawn("home")

	v.click(20, 60)
	for _, key := range []string{"a", "b", "c"} {
		v.key(key)
	}
	v.key("Backspace")
	v.key("ArrowLeft")
	v.send("input", map[string]any{"kind": "text", "value": "é"})
	if runtime.GOOS == "darwin" {
		v.key("a", "meta")
		v.send("input", map[string]any{"kind": "copy"})
		v.until("the copied text", func() bool { return v.copied == "aéb" })
	}
	v.key("Enter")
	v.until("the submitted form", func() bool { return v.state.Title == "page /form aéb" })

	v.send("navigate", map[string]any{"action": "back"})
	v.drawn("home")
	v.click(20, 160)
	v.until("the page's question", func() bool { return v.state.Dialog != nil && v.state.Dialog.Message == "sure?" })
	v.send("dialog", map[string]any{"accept": true})
	v.until("the answer", func() bool { return v.state.Title == "answered true" && v.state.Dialog == nil })

	v.click(20, 110)
	v.until("the popup's tab", func() bool { return len(v.state.Tabs) == 2 && v.state.Title == "page /popup" })
	popup := v.state.ActiveTabID
	v.send("tab", map[string]any{"action": "select", "tabId": "t1"})
	v.until("the popup's opener", func() bool { return v.state.Title == "answered true" })
	v.frame = nil
	v.until("an opener its popup did not squash", panelSized)
	v.send("tab", map[string]any{"action": "close", "tabId": popup})
	v.until("the popup to close", func() bool { return len(v.state.Tabs) == 1 })

	v.send("tab", map[string]any{"action": "new"})
	v.until("an empty second tab", func() bool { return len(v.state.Tabs) == 2 && v.state.ActiveTabID == "t3" })
	v.frame = nil
	v.send("navigate", map[string]any{"action": "open", "url": srv.URL + "/second"})
	v.until("a page in the second tab", func() bool { return v.state.Title == "page /second" && v.frame != nil })
	v.send("tab", map[string]any{"action": "select", "tabId": "t1"})
	v.until("the first tab", func() bool { return v.state.Title == "answered true" })
	v.frame = nil
	v.until("the first tab's picture", func() bool { return v.frame != nil })
	v.send("tab", map[string]any{"action": "close", "tabId": "t3"})
	v.until("one tab again", func() bool { return len(v.state.Tabs) == 1 })

	v.send("navigate", map[string]any{"action": "open", "url": "http://127.0.0.1:1/"})
	v.until("a failed page", func() bool { return v.state.Error != "" && !v.state.Loading })
	v.send("navigate", map[string]any{"action": "open", "url": srv.URL + "/last"})
	v.until("recovery", func() bool { return v.state.Title == "page /last" && v.state.Error == "" })

	v.send("view", map[string]any{"visible": false})
	waitUntil(t, 10*time.Second, "hidden Chrome to close", func() bool { return !rt.Manager().Running() })
	v.frame = nil
	v.send("view", view)
	v.until("the page to return", func() bool { return v.state.Title == "page /last" && v.frame != nil })
}

// Network and dialog events arrive on the goroutine that delivers command
// replies, so a handler waiting for the running command would hang both.
func TestCommandsSurviveEventsAgainstChrome(t *testing.T) {
	if _, err := DiscoverBinary(DiscoverOptions{}); err != nil {
		t.Skip("no system Chrome installed")
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(`<title>ok</title>`))
	}))
	defer srv.Close()
	rt := NewRuntime(ProcessConfig{DataDir: t.TempDir()})
	defer rt.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if _, err := rt.Execute(ctx, "s1", "network-start", nil); err != nil {
		t.Fatal(err)
	}
	if _, err := rt.Execute(ctx, "s1", "open", map[string]any{"url": srv.URL}); err != nil {
		t.Fatal(err)
	}
	res, err := rt.Execute(ctx, "s1", "network-list", nil)
	if err != nil {
		t.Fatal(err)
	}
	if requests := res.Value.(map[string]any)["requests"].([]networkEntry); len(requests) == 0 || requests[0].Status != http.StatusOK {
		t.Fatalf("captured requests = %+v", requests)
	}
}
