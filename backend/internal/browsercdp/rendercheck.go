package browsercdp

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

const (
	renderCheckDeadline = 20 * time.Second
	renderSettleDelay   = 300 * time.Millisecond
	renderMaxHeight     = 2000
	renderMaxMessages   = 20
	renderMaxMsgChars   = 500
	renderMeasureHeight = 80
)

var renderURLPattern = regexp.MustCompile(`^http://(?:127\.0\.0\.1|localhost):\d+/api/v1/sessions/[^/]+/renders/[A-Za-z0-9_-]+$`)

const contentHeightScript = `(() => {
	const r = document.documentElement;
	return Math.ceil(r.scrollHeight > r.clientHeight ? r.scrollHeight : r.getBoundingClientRect().height);
})()`

// RenderCheck loads an agent-published daemon render URL inside an isolated,
// SOCKS5-sandboxed headless Chrome context and returns screenshot + metrics.
func (r *Runtime) RenderCheck(ctx context.Context, _ domain.SessionID, args map[string]any) (any, error) {
	pageURL, networkMode, err := parseRenderArgs(args)
	if err != nil {
		return nil, err
	}
	width := intArg(args, "width", 720)
	if width < 240 || width > 1600 {
		return nil, errors.New("render width must be between 240 and 1600")
	}

	checkCtx, cancel := context.WithTimeout(ctx, renderCheckDeadline)
	defer cancel()

	inst, release, err := r.mgr.Acquire(checkCtx)
	if err != nil {
		return nil, err
	}
	defer release()

	var (
		msgMu    sync.Mutex
		messages []map[string]any
	)
	appendMsg := func(level, text string) {
		msgMu.Lock()
		defer msgMu.Unlock()
		if len(messages) >= renderMaxMessages {
			return
		}
		if len(text) > renderMaxMsgChars {
			text = text[:renderMaxMsgChars]
		}
		messages = append(messages, map[string]any{"level": level, "text": text})
	}

	proxy, err := startRenderSOCKS5(pageURL.Host, networkMode, func(dest string) {
		appendMsg("error", "blocked network request to "+dest)
	})
	if err != nil {
		return nil, fmt.Errorf("start render socks5 proxy: %w", err)
	}
	defer func() { _ = proxy.Close() }()

	cdpSessionID, cleanup, err := openSandboxedTarget(checkCtx, inst.Client(), proxy.Addr(), width, renderMeasureHeight)
	if err != nil {
		return nil, err
	}
	defer cleanup()

	unsub := inst.Client().OnEvent(func(ev Event) {
		if ev.SessionID != cdpSessionID {
			return
		}
		switch ev.Method {
		case "Runtime.consoleAPICalled":
			var p struct {
				Type string `json:"type"`
				Args []struct {
					Value       any    `json:"value"`
					Description string `json:"description"`
				} `json:"args"`
			}
			if json.Unmarshal(ev.Params, &p) != nil {
				return
			}
			level := "log"
			switch p.Type {
			case "debug":
				level = "debug"
			case "warning":
				level = "warning"
			case "error", "assert":
				level = "error"
			}
			parts := make([]string, 0, len(p.Args))
			for _, a := range p.Args {
				if a.Description != "" {
					parts = append(parts, a.Description)
				} else if a.Value != nil {
					parts = append(parts, fmt.Sprint(a.Value))
				}
			}
			appendMsg(level, strings.Join(parts, " "))
		case "Runtime.exceptionThrown":
			var p struct {
				ExceptionDetails struct {
					Text      string `json:"text"`
					Exception struct {
						Description string `json:"description"`
					} `json:"exception"`
				} `json:"exceptionDetails"`
			}
			if json.Unmarshal(ev.Params, &p) == nil {
				txt := p.ExceptionDetails.Exception.Description
				if txt == "" {
					txt = p.ExceptionDetails.Text
				}
				appendMsg("error", txt)
			}
		}
	})
	defer unsub()

	// Guard daemon requests so the checked page can only request its own render path.
	guardUnsub, err := enableDaemonRequestGuard(checkCtx, inst.Client(), cdpSessionID, pageURL, func(dest string) {
		appendMsg("error", "blocked daemon request to "+dest)
	})
	if err != nil {
		return nil, err
	}
	defer guardUnsub()

	_ = inst.Client().Call(checkCtx, cdpSessionID, "Runtime.enable", nil, nil)
	load := watchPageLoad(inst.Client(), cdpSessionID)
	var navRes struct {
		ErrorText string `json:"errorText"`
	}
	if err := inst.Client().Call(checkCtx, cdpSessionID, "Page.navigate", map[string]any{"url": pageURL.String()}, &navRes); err != nil {
		load.stop()
		return nil, fmt.Errorf("navigate render page: %w", err)
	}
	if navRes.ErrorText != "" {
		load.stop()
		return nil, fmt.Errorf("render check navigation failed: %s", navRes.ErrorText)
	}
	_ = load.wait(checkCtx, 15*time.Second)
	load.stop()

	select {
	case <-time.After(renderSettleDelay):
	case <-checkCtx.Done():
		return nil, checkCtx.Err()
	}

	contentHeight, err := measureIsolatedHeight(checkCtx, inst.Client(), cdpSessionID)
	if err != nil {
		return nil, fmt.Errorf("measure isolated height: %w", err)
	}
	height := clampRenderHeight(contentHeight)
	if err := inst.Client().Call(checkCtx, cdpSessionID, "Emulation.setDeviceMetricsOverride", map[string]any{
		"width":             width,
		"height":            height,
		"deviceScaleFactor": 1,
		"mobile":            false,
	}, nil); err != nil {
		return nil, fmt.Errorf("set viewport: %w", err)
	}
	select {
	case <-time.After(50 * time.Millisecond):
	case <-checkCtx.Done():
		return nil, checkCtx.Err()
	}

	var shot struct {
		Data string `json:"data"`
	}
	if err := inst.Client().Call(checkCtx, cdpSessionID, "Page.captureScreenshot", map[string]any{
		"format":                "png",
		"fromSurface":           true,
		"captureBeyondViewport": true,
		"clip": map[string]any{
			"x":      0,
			"y":      0,
			"width":  width,
			"height": height,
			"scale":  1,
		},
	}, &shot); err != nil {
		return nil, fmt.Errorf("capture render screenshot: %w", err)
	}

	msgMu.Lock()
	outMsgs := messages
	msgMu.Unlock()
	if outMsgs == nil {
		outMsgs = []map[string]any{}
	}
	return map[string]any{
		"data":            shot.Data,
		"width":           width,
		"height":          height,
		"imageWidth":      width,
		"imageHeight":     height,
		"contentHeight":   contentHeight,
		"consoleMessages": outMsgs,
	}, nil
}

// RenderMeasure measures rendered page heights across requested widths inside a sandboxed context.
func (r *Runtime) RenderMeasure(ctx context.Context, _ domain.SessionID, args map[string]any) (any, error) {
	pageURL, networkMode, err := parseRenderArgs(args)
	if err != nil {
		return nil, err
	}
	widths, err := parseMeasureWidths(args["widths"])
	if err != nil {
		return nil, err
	}

	measureCtx, cancel := context.WithTimeout(ctx, renderCheckDeadline)
	defer cancel()

	inst, release, err := r.mgr.Acquire(measureCtx)
	if err != nil {
		return nil, err
	}
	defer release()

	proxy, err := startRenderSOCKS5(pageURL.Host, networkMode, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = proxy.Close() }()

	cdpSessionID, cleanup, err := openSandboxedTarget(measureCtx, inst.Client(), proxy.Addr(), widths[0], renderMeasureHeight)
	if err != nil {
		return nil, err
	}
	defer cleanup()

	guardUnsub, err := enableDaemonRequestGuard(measureCtx, inst.Client(), cdpSessionID, pageURL, nil)
	if err != nil {
		return nil, err
	}
	defer guardUnsub()

	load := watchPageLoad(inst.Client(), cdpSessionID)
	if err := inst.Client().Call(measureCtx, cdpSessionID, "Page.navigate", map[string]any{"url": pageURL.String()}, nil); err != nil {
		load.stop()
		return nil, err
	}
	_ = load.wait(measureCtx, 15*time.Second)
	load.stop()

	select {
	case <-time.After(renderSettleDelay):
	case <-measureCtx.Done():
		return nil, measureCtx.Err()
	}

	heights := make([][]int, 0, len(widths))
	for _, w := range widths {
		if err := inst.Client().Call(measureCtx, cdpSessionID, "Emulation.setDeviceMetricsOverride", map[string]any{
			"width":             w,
			"height":            renderMeasureHeight,
			"deviceScaleFactor": 1,
			"mobile":            false,
		}, nil); err != nil {
			return nil, err
		}
		select {
		case <-time.After(50 * time.Millisecond):
		case <-measureCtx.Done():
			return nil, measureCtx.Err()
		}
		h, err := measureIsolatedHeight(measureCtx, inst.Client(), cdpSessionID)
		if err != nil {
			return nil, err
		}
		heights = append(heights, []int{w, clampRenderHeight(h)})
	}
	return map[string]any{"heights": heights}, nil
}

func openSandboxedTarget(ctx context.Context, c *Client, socksAddr string, width, height int) (cdpSessionID string, cleanup func(), err error) {
	var created struct {
		BrowserContextID string `json:"browserContextId"`
	}
	if err := c.Call(ctx, "", "Target.createBrowserContext", map[string]any{
		"disposeOnDetach": true,
		"proxyServer":     "socks5://" + socksAddr,
		"proxyBypassList": "<-loopback>",
	}, &created); err != nil {
		return "", nil, err
	}
	cleanup = func() {
		disposeCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		_ = c.Call(disposeCtx, "", "Target.disposeBrowserContext", map[string]any{"browserContextId": created.BrowserContextID}, nil)
		cancel()
	}
	var targetRes struct {
		TargetID string `json:"targetId"`
	}
	if err := c.Call(ctx, "", "Target.createTarget", map[string]any{
		"url":              "about:blank",
		"width":            width,
		"height":           defaultViewportH,
		"browserContextId": created.BrowserContextID,
	}, &targetRes); err != nil {
		cleanup()
		return "", nil, err
	}
	var attachRes struct {
		SessionID string `json:"sessionId"`
	}
	if err := c.Call(ctx, "", "Target.attachToTarget", map[string]any{
		"targetId": targetRes.TargetID,
		"flatten":  true,
	}, &attachRes); err != nil {
		cleanup()
		return "", nil, err
	}
	_ = c.Call(ctx, attachRes.SessionID, "Page.enable", nil, nil)
	_ = c.Call(ctx, attachRes.SessionID, "Page.bringToFront", nil, nil)
	_ = c.Call(ctx, attachRes.SessionID, "Emulation.setDeviceMetricsOverride", map[string]any{
		"width":             width,
		"height":            height,
		"deviceScaleFactor": 1,
		"mobile":            false,
	}, nil)
	return attachRes.SessionID, cleanup, nil
}

func enableDaemonRequestGuard(ctx context.Context, c *Client, cdpSessionID string, pageURL *url.URL, onRefused func(string)) (func(), error) {
	if err := c.Call(ctx, cdpSessionID, "Fetch.enable", map[string]any{
		"patterns": []map[string]any{
			{"urlPattern": "http://" + pageURL.Host + "/*"},
			{"urlPattern": "https://" + pageURL.Host + "/*"},
		},
	}, nil); err != nil {
		return nil, err
	}
	unsub := c.OnEvent(func(ev Event) {
		if ev.SessionID != cdpSessionID || ev.Method != "Fetch.requestPaused" {
			return
		}
		var p struct {
			RequestID string `json:"requestId"`
			Request   struct {
				URL string `json:"url"`
			} `json:"request"`
		}
		if json.Unmarshal(ev.Params, &p) != nil {
			return
		}
		reqURL, err := url.Parse(p.Request.URL)
		allowed := err == nil && reqURL.Host == pageURL.Host && reqURL.Path == pageURL.Path
		go func() {
			reqCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			if allowed {
				_ = c.Call(reqCtx, cdpSessionID, "Fetch.continueRequest", map[string]any{"requestId": p.RequestID}, nil)
				return
			}
			if onRefused != nil && reqURL != nil {
				onRefused(reqURL.Host + reqURL.Path)
			}
			_ = c.Call(reqCtx, cdpSessionID, "Fetch.failRequest", map[string]any{
				"requestId":   p.RequestID,
				"errorReason": "BlockedByClient",
			}, nil)
		}()
	})
	return unsub, nil
}

func measureIsolatedHeight(ctx context.Context, c *Client, cdpSessionID string) (int, error) {
	var tree struct {
		FrameTree struct {
			Frame struct {
				ID string `json:"id"`
			} `json:"frame"`
		} `json:"frameTree"`
	}
	if err := c.Call(ctx, cdpSessionID, "Page.getFrameTree", nil, &tree); err != nil {
		return 0, err
	}
	var world struct {
		ExecutionContextID int `json:"executionContextId"`
	}
	if err := c.Call(ctx, cdpSessionID, "Page.createIsolatedWorld", map[string]any{
		"frameId":             tree.FrameTree.Frame.ID,
		"worldName":           "ao-render-measure",
		"grantUniveralAccess": false,
	}, &world); err != nil {
		return 0, err
	}
	var evalRes struct {
		Result struct {
			Value float64 `json:"value"`
		} `json:"result"`
	}
	if err := c.Call(ctx, cdpSessionID, "Runtime.evaluate", map[string]any{
		"contextId":     world.ExecutionContextID,
		"expression":    contentHeightScript,
		"returnByValue": true,
	}, &evalRes); err != nil {
		return 0, err
	}
	return int(math.Ceil(evalRes.Result.Value)), nil
}

func parseRenderArgs(args map[string]any) (*url.URL, string, error) {
	rawURL := strArg(args, "url")
	if !renderURLPattern.MatchString(rawURL) {
		return nil, "", errors.New("a render check needs a daemon render URL")
	}
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return nil, "", errors.New("invalid render URL")
	}
	network := strArg(args, "network")
	if network == "" {
		network = "public"
	}
	if network != "public" && network != "none" {
		return nil, "", errors.New(`render network must be "public" or "none"`)
	}
	return parsed, network, nil
}

func parseMeasureWidths(raw any) ([]int, error) {
	var out []int
	switch list := raw.(type) {
	case []int:
		out = append(out, list...)
	case []any:
		for _, item := range list {
			switch n := item.(type) {
			case int:
				out = append(out, n)
			case float64:
				out = append(out, int(n))
			}
		}
	}
	if len(out) == 0 || len(out) > 16 {
		return nil, errors.New("widths must contain 1 to 16 integers")
	}
	for _, w := range out {
		if w < 240 || w > 1600 {
			return nil, fmt.Errorf("measure width %d out of range [240, 1600]", w)
		}
	}
	return out, nil
}

func clampRenderHeight(h int) int {
	if h < 1 {
		return 1
	}
	if h > renderMaxHeight {
		return renderMaxHeight
	}
	return h
}

// renderSOCKS5 is a minimal RFC 1928 CONNECT-only SOCKS5 server enforcing
// render-check network isolation (no DNS leaks on "none", no private/loopback
// targets on "public" except the allowed daemon render host:port).
type renderSOCKS5 struct {
	ln          net.Listener
	allowedHost string
	network     string
	onRefused   func(destination string)
}

func startRenderSOCKS5(allowedHost, network string, onRefused func(string)) (*renderSOCKS5, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	p := &renderSOCKS5{ln: ln, allowedHost: strings.ToLower(allowedHost), network: network, onRefused: onRefused}
	go p.serve()
	return p, nil
}

func (p *renderSOCKS5) Addr() string { return p.ln.Addr().String() }
func (p *renderSOCKS5) Close() error { return p.ln.Close() }

func (p *renderSOCKS5) serve() {
	for {
		conn, err := p.ln.Accept()
		if err != nil {
			return
		}
		go p.handle(conn)
	}
}

func (p *renderSOCKS5) handle(client net.Conn) {
	defer func() { _ = client.Close() }()
	_ = client.SetDeadline(time.Now().Add(15 * time.Second))

	var hdr [2]byte
	if _, err := io.ReadFull(client, hdr[:]); err != nil || hdr[0] != 0x05 {
		return
	}
	methods := make([]byte, int(hdr[1]))
	if _, err := io.ReadFull(client, methods); err != nil {
		return
	}
	if _, err := client.Write([]byte{0x05, 0x00}); err != nil {
		return
	}

	var req [4]byte
	if _, err := io.ReadFull(client, req[:]); err != nil || req[0] != 0x05 {
		return
	}
	if req[1] != 0x01 {
		_, _ = client.Write([]byte{0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return
	}
	var host string
	switch req[3] {
	case 0x01:
		var ip [4]byte
		if _, err := io.ReadFull(client, ip[:]); err != nil {
			return
		}
		host = net.IP(ip[:]).String()
	case 0x03:
		var l [1]byte
		if _, err := io.ReadFull(client, l[:]); err != nil {
			return
		}
		name := make([]byte, int(l[0]))
		if _, err := io.ReadFull(client, name); err != nil {
			return
		}
		host = string(name)
	case 0x04:
		var ip [16]byte
		if _, err := io.ReadFull(client, ip[:]); err != nil {
			return
		}
		host = net.IP(ip[:]).String()
	default:
		_, _ = client.Write([]byte{0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return
	}
	var portBuf [2]byte
	if _, err := io.ReadFull(client, portBuf[:]); err != nil {
		return
	}
	port := int(binary.BigEndian.Uint16(portBuf[:]))
	dest := net.JoinHostPort(strings.ToLower(host), strconv.Itoa(port))

	allowed := dest == p.allowedHost
	if !allowed && p.network == "none" {
		if p.onRefused != nil {
			p.onRefused(dest)
		}
		_, _ = client.Write([]byte{0x05, 0x02, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return
	}

	var targetIPs []netip.Addr
	if addr, err := netip.ParseAddr(host); err == nil {
		targetIPs = []netip.Addr{addr.Unmap()}
	} else {
		ips, err := net.DefaultResolver.LookupNetIP(context.Background(), "ip", host)
		if err != nil || len(ips) == 0 {
			_, _ = client.Write([]byte{0x05, 0x04, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
			return
		}
		for _, ip := range ips {
			targetIPs = append(targetIPs, ip.Unmap())
		}
	}

	if !allowed {
		for _, ip := range targetIPs {
			if isPrivateOrLocalIP(ip) {
				if p.onRefused != nil {
					p.onRefused(dest)
				}
				_, _ = client.Write([]byte{0x05, 0x02, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
				return
			}
		}
	}

	dialAddr := net.JoinHostPort(targetIPs[0].String(), strconv.Itoa(port))
	upstream, err := net.DialTimeout("tcp", dialAddr, 5*time.Second)
	if err != nil {
		_, _ = client.Write([]byte{0x05, 0x04, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return
	}
	defer func() { _ = upstream.Close() }()
	_ = client.SetDeadline(time.Time{})

	if _, err := client.Write([]byte{0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0}); err != nil {
		return
	}
	done := make(chan struct{}, 2)
	go func() {
		_, _ = io.Copy(upstream, client)
		done <- struct{}{}
	}()
	go func() {
		_, _ = io.Copy(client, upstream)
		done <- struct{}{}
	}()
	<-done
}

func isPrivateOrLocalIP(addr netip.Addr) bool {
	addr = addr.Unmap()
	if !addr.IsValid() || addr.IsLoopback() || addr.IsPrivate() || addr.IsLinkLocalUnicast() ||
		addr.IsLinkLocalMulticast() || addr.IsMulticast() || addr.IsUnspecified() || addr.IsInterfaceLocalMulticast() {
		return true
	}
	// CGNAT 100.64.0.0/10
	if addr.Is4() {
		b := addr.As4()
		if b[0] == 100 && b[1] >= 64 && b[1] <= 127 {
			return true
		}
		if b[0] == 0 {
			return true
		}
	}
	return false
}
