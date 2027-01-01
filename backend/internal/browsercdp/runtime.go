package browsercdp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/aoagents/agent-orchestrator/backend/internal/browserruntime"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	aoprocess "github.com/aoagents/agent-orchestrator/backend/internal/process"
)

// TransportSystemChromeCDP identifies the Go-owned isolated system Chrome runtime.
const TransportSystemChromeCDP = "system-chrome-cdp"

const (
	maxNetworkEntries = 200
	maxConsoleEntries = 200
	defaultViewportW  = 1280
	defaultViewportH  = 720
)

// VaultHandler hooks Go-side credential vault operations into the CDP runtime.
type VaultHandler interface {
	Describe(ctx context.Context, sessionID domain.SessionID, target VaultFillTarget, args map[string]interface{}) (any, error)
	Fill(ctx context.Context, sessionID domain.SessionID, action string, target VaultFillTarget, args map[string]interface{}) (any, error)
}

// VaultFillTarget gives the vault handler direct isolated-world CDP access on the active tab.
type VaultFillTarget struct {
	Client       *Client
	CDPSessionID string
	PageURL      string
	PageTitle    string
	DocumentKey  string
}

type networkEntry struct {
	Sequence     int     `json:"sequence"`
	Method       string  `json:"method"`
	URL          string  `json:"url"`
	ResourceType string  `json:"resourceType"`
	Status       int     `json:"status,omitempty"`
	Failed       bool    `json:"failed,omitempty"`
	ErrorText    string  `json:"errorText,omitempty"`
	FromCache    bool    `json:"fromCache,omitempty"`
	DurationMs   float64 `json:"durationMs,omitempty"`
}

type networkCaptureState struct {
	active       bool
	tabID        string
	cdpSessionID string
	startedAt    string
	expiresAt    string
	stoppedAt    string
	stopReason   string
	nextSeq      int
	requests     []networkEntry
	byReqID      map[string]struct {
		index   int
		started time.Time
	}
	timer *time.Timer
	unsub func()
}

type dialogState struct {
	Type          string `json:"type"`
	Message       string `json:"message"`
	DefaultPrompt string `json:"defaultPrompt,omitempty"`
}

// Runtime executes session-scoped `ao browser` actions and live streams against
// an on-demand isolated Chromium instance managed by Go.
type Runtime struct {
	mgr *Manager
	log *slog.Logger

	mu       sync.Mutex
	sessions map[domain.SessionID]*sessionState
	vault    VaultHandler

	streamMu sync.Mutex
	nextID   uint32
	nextSub  uint64
}

// NewRuntime creates a Go-owned system Chrome CDP runtime.
func NewRuntime(cfg ProcessConfig) *Runtime {
	log := cfg.Log
	if log == nil {
		log = slog.Default()
	}
	cfg.Log = log
	return &Runtime{
		mgr:      NewManager(cfg),
		log:      log,
		sessions: make(map[domain.SessionID]*sessionState),
		nextID:   1,
	}
}

// SetVaultHandler attaches Go-owned credential vault support.
func (r *Runtime) SetVaultHandler(v VaultHandler) {
	r.mu.Lock()
	r.vault = v
	r.mu.Unlock()
}

// Manager exposes the underlying on-demand Chrome process manager.
func (r *Runtime) Manager() *Manager { return r.mgr }

// Close terminates the managed Chrome instance and all active live streams.
func (r *Runtime) Close() error {
	r.mu.Lock()
	sessions := make([]*sessionState, 0, len(r.sessions))
	for _, s := range r.sessions {
		sessions = append(sessions, s)
	}
	r.sessions = make(map[domain.SessionID]*sessionState)
	r.mu.Unlock()

	for _, s := range sessions {
		s.end()
	}
	return r.mgr.Close()
}

// Status reports whether a Chromium binary is available for on-demand launch.
func (r *Runtime) Status() browserruntime.Status {
	_, err := DiscoverBinary(DiscoverOptions{ExplicitPath: r.mgr.cfg.BinaryPath})
	return browserruntime.Status{
		Connected: err == nil,
		Transport: TransportSystemChromeCDP,
		Client:    "system-chrome",
	}
}

// DestroySession tears down a session's isolated browser context and tabs.
func (r *Runtime) DestroySession(ctx context.Context, sessionID domain.SessionID) error {
	_, err := r.Execute(ctx, sessionID, "__destroy-session", nil)
	return err
}

// OpenInChrome opens a visible Chrome window showing the session's active URL
// in an isolated AO profile directory.
func (r *Runtime) OpenInChrome(ctx context.Context, sessionID domain.SessionID) (string, error) {
	bin, err := DiscoverBinary(DiscoverOptions{ExplicitPath: r.mgr.cfg.BinaryPath})
	if err != nil {
		return "", err
	}
	targetURL := "about:blank"
	if s := r.getSession(sessionID); s != nil {
		if tab := s.activeTab(); tab != nil {
			if pageURL, _ := tab.location(); pageURL != "" {
				targetURL = pageURL
			}
		}
	}
	profileDir := r.mgr.cfg.DataDir + "/browser-profiles/headed-" + sanitizeProfileSegment(string(sessionID))
	args := []string{
		"--user-data-dir=" + profileDir,
		"--no-first-run",
		"--no-default-browser-check",
		targetURL,
	}
	cmd := aoprocess.CommandContext(context.WithoutCancel(ctx), bin, args...)
	if err := cmd.Start(); err != nil {
		return "", fmt.Errorf("open isolated chrome window: %w", err)
	}
	go func() { _ = cmd.Wait() }()
	return targetURL, nil
}

// Execute runs one `ao browser` action for sessionID.
func (r *Runtime) Execute(
	ctx context.Context,
	sessionID domain.SessionID,
	action string,
	args map[string]interface{},
) (browserruntime.Result, error) {
	reqID := uuid.NewString()
	action = strings.ToLower(strings.TrimSpace(action))
	if args == nil {
		args = map[string]interface{}{}
	}

	if action == "__destroy-session" {
		r.destroySession(ctx, sessionID)
		return browserruntime.Result{RequestID: reqID, Value: map[string]any{}}, nil
	}
	if action == "profile" {
		return browserruntime.Result{
			RequestID: reqID,
			Value: map[string]any{
				"profileId":   "isolated-cdp",
				"profileName": "Isolated Chrome",
				"persistent":  false,
			},
		}, nil
	}
	if action == "devtools-open" || action == "devtools-close" {
		return browserruntime.Result{}, browserruntime.CommandError{
			Code:    "BROWSER_ACTION_UNSUPPORTED_IN_TARGET",
			Message: "Use 'Open in Chrome' to inspect this session with Chrome DevTools",
		}
	}

	s := r.getOrCreateSession(sessionID)
	if action == "dialog" {
		val, err := r.answerDialog(ctx, s, args)
		return browserruntime.Result{RequestID: reqID, Value: val}, err
	}
	if action == "wait" {
		if err := waitFor(ctx, args); err != nil {
			return browserruntime.Result{}, err
		}
	}
	r.pushActivity(s, action, "started", reqID)
	defer r.pushActivity(s, action, "finished", reqID)

	inst, release, err := r.mgr.Acquire(ctx)
	if err != nil {
		return browserruntime.Result{}, browserruntime.CommandError{
			Code:    "BROWSER_TARGET_UNAVAILABLE",
			Message: err.Error(),
		}
	}
	defer release()

	s.cmdMu.Lock()
	defer s.cmdMu.Unlock()
	if _, err := r.ensureSessionLocked(ctx, inst, s); err != nil {
		return browserruntime.Result{}, wrapCDPErr("BROWSER_TARGET_UNAVAILABLE", err)
	}
	val, err := r.dispatchLocked(ctx, inst, s, action, args)
	r.refreshStreamLocked(s)
	if err != nil {
		return browserruntime.Result{}, err
	}
	return browserruntime.Result{RequestID: reqID, Value: val}, nil
}

func waitFor(ctx context.Context, args map[string]interface{}) error {
	ms := min(max(intArg(args, "ms", intArg(args, "timeoutMs", 500)), 0), 30_000)
	select {
	case <-time.After(time.Duration(ms) * time.Millisecond):
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// answerDialog runs without s.cmdMu: an open dialog blocks the page, and with it
// the very command that opened it.
func (r *Runtime) answerDialog(ctx context.Context, s *sessionState, args map[string]interface{}) (any, error) {
	op := strings.ToLower(strings.TrimSpace(strArg(args, "operation")))
	if op == "" {
		op = "status"
	}
	s.mu.Lock()
	dialog, inst := s.dialog, s.inst
	cdpSessionID := ""
	if tab := s.tabs[s.activeTabID]; tab != nil {
		cdpSessionID = tab.cdpSessionID
	}
	s.mu.Unlock()
	if dialog == nil {
		if op == "status" {
			return map[string]any{"open": false}, nil
		}
		return nil, browserruntime.CommandError{Code: "DIALOG_NOT_OPEN", Message: "No JavaScript dialog is open"}
	}
	if op == "status" {
		return map[string]any{"open": true, "type": dialog.Type, "message": dialog.Message, "defaultPrompt": dialog.DefaultPrompt}, nil
	}
	params := map[string]any{"accept": op == "accept"}
	if text, ok := args["promptText"].(string); ok && op == "accept" {
		params["promptText"] = text
	}
	if err := inst.Client().Call(ctx, cdpSessionID, "Page.handleJavaScriptDialog", params, nil); err != nil {
		return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
	}
	return map[string]any{"open": true, "type": dialog.Type, "message": dialog.Message, "handled": op}, nil
}

func (r *Runtime) getSession(sessionID domain.SessionID) *sessionState {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.sessions[sessionID]
}

func (r *Runtime) getOrCreateSession(sessionID domain.SessionID) *sessionState {
	r.mu.Lock()
	defer r.mu.Unlock()
	if s, ok := r.sessions[sessionID]; ok {
		return s
	}
	s := newSessionState(sessionID)
	r.sessions[sessionID] = s
	return s
}

func (r *Runtime) destroySession(ctx context.Context, sessionID domain.SessionID) {
	r.mu.Lock()
	s, ok := r.sessions[sessionID]
	delete(r.sessions, sessionID)
	r.mu.Unlock()
	if !ok {
		return
	}

	inst, contextID := s.end()
	if contextID == "" || !inst.Alive() {
		return
	}
	disposeCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	_ = inst.Client().Call(disposeCtx, "", "Target.disposeBrowserContext", map[string]any{"browserContextId": contextID}, nil)
}

// end closes the session for good and returns the browser context to dispose.
func (s *sessionState) end() (*Instance, string) {
	s.mu.Lock()
	inst, contextID := s.inst, s.browserContextID
	s.closed = true
	s.releaseContextLocked()
	s.tabs = map[string]*tabState{}
	s.tabOrder = nil
	s.activeTabID = ""
	ls := s.stream.Swap(nil)
	s.mu.Unlock()
	if ls != nil {
		ls.close()
	}
	return inst, contextID
}

func (r *Runtime) refreshTabMetaLocked(ctx context.Context, inst *Instance, tab *tabState) {
	var evalRes struct {
		Result struct {
			Value struct {
				URL   string `json:"url"`
				Title string `json:"title"`
			} `json:"value"`
		} `json:"result"`
	}
	err := inst.Client().Call(ctx, tab.cdpSessionID, "Runtime.evaluate", map[string]any{
		"expression":    `({ url: location.href, title: document.title || "" })`,
		"returnByValue": true,
	}, &evalRes)
	if err == nil && evalRes.Result.Value.URL != "" {
		tab.session.mu.Lock()
		tab.url = evalRes.Result.Value.URL
		tab.title = evalRes.Result.Value.Title
		tab.session.mu.Unlock()
	}
}

func (r *Runtime) dispatchLocked(
	ctx context.Context,
	inst *Instance,
	s *sessionState,
	action string,
	args map[string]interface{},
) (any, error) {
	tab := s.activeTab()
	if tab == nil {
		return nil, browserruntime.CommandError{Code: "BROWSER_TARGET_UNAVAILABLE", Message: "Session has no active browser tab"}
	}

	switch action {
	case "open":
		rawURL, err := validateNavigationURL(strArg(args, "url"))
		if err != nil {
			return nil, err
		}
		if err := r.navigateTabLocked(ctx, inst, tab, rawURL); err != nil {
			return nil, wrapCDPErr("BROWSER_NAVIGATION_FAILED", err)
		}
		return tabPayload(tab), nil

	case "tabs":
		return r.tabsPayloadLocked(ctx, inst, s), nil

	case "tab-new":
		rawURL := strings.TrimSpace(strArg(args, "url"))
		if rawURL != "" {
			var err error
			rawURL, err = validateNavigationURL(rawURL)
			if err != nil {
				return nil, err
			}
		}
		created, err := r.openTabLocked(ctx, inst, s, rawURL, true)
		if err != nil {
			return nil, wrapCDPErr("BROWSER_TARGET_UNAVAILABLE", err)
		}
		return map[string]any{
			"tab":                      tabPayload(created),
			"tabs":                     r.tabListLocked(s),
			"activeTabId":              created.logicalID,
			"untrustedExternalContent": true,
		}, nil

	case "tab-select":
		tabID := strArg(args, "tabId")
		if tabID == "" {
			tabID = strArg(args, "id")
		}
		target := s.tab(tabID)
		if target == nil {
			return nil, browserruntime.CommandError{Code: "TAB_NOT_FOUND", Message: fmt.Sprintf("Browser tab %s does not exist", tabID)}
		}
		if err := r.selectTabLocked(ctx, inst, s, target, true); err != nil {
			return nil, wrapCDPErr("BROWSER_TARGET_UNAVAILABLE", err)
		}
		return r.tabsPayloadLocked(ctx, inst, s), nil

	case "tab-close":
		tabID := strArg(args, "tabId")
		if tabID == "" {
			tabID = tab.logicalID
		}
		target := s.tab(tabID)
		if target == nil {
			return nil, browserruntime.CommandError{Code: "TAB_NOT_FOUND", Message: fmt.Sprintf("Browser tab %s does not exist", tabID)}
		}
		if len(s.orderedTabs()) <= 1 {
			return nil, browserruntime.CommandError{Code: "CANNOT_CLOSE_LAST_TAB", Message: "The only browser tab cannot be closed"}
		}
		r.closeTabLocked(ctx, inst, s, target)
		if next := s.activeTab(); next != nil {
			if err := r.selectTabLocked(ctx, inst, s, next, true); err != nil {
				return nil, wrapCDPErr("BROWSER_TARGET_UNAVAILABLE", err)
			}
		}
		return r.tabsPayloadLocked(ctx, inst, s), nil

	case "snapshot":
		interactive, _ := args["interactive"].(bool)
		return r.snapshotLocked(ctx, inst, tab, interactive)

	case "click", "dblclick", "hover", "focus", "highlight", "scrollintoview", "check", "uncheck", "fill", "type", "select":
		return r.elementActionLocked(ctx, inst, tab, action, args)

	case "unhighlight":
		_, err := evalJSON(ctx, inst.Client(), tab.cdpSessionID, `(() => { document.querySelectorAll('[data-ao-highlight]').forEach(n => n.remove()); return true; })()`)
		if err != nil {
			return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
		}
		return tabPayload(tab), nil

	case "press":
		key := strArg(args, "key")
		if key == "" {
			return nil, browserruntime.CommandError{Code: "INVALID_ARGUMENT", Message: "key is required"}
		}
		if err := dispatchKeyChord(ctx, inst.Client(), tab.cdpSessionID, key); err != nil {
			return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
		}
		return tabPayload(tab), nil

	case "scroll":
		direction := strings.ToLower(strArg(args, "direction"))
		amount := intArg(args, "amount", 600)
		dx, dy := 0, 0
		switch direction {
		case "up":
			dy = -amount
		case "left":
			dx = -amount
		case "right":
			dx = amount
		default:
			dy = amount
		}
		expr := fmt.Sprintf(`(() => { window.scrollBy(%d, %d); return { scrollX: window.scrollX, scrollY: window.scrollY }; })()`, dx, dy)
		res, err := evalJSON(ctx, inst.Client(), tab.cdpSessionID, expr)
		if err != nil {
			return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
		}
		out := tabPayload(tab)
		out["scroll"] = res
		return out, nil

	case "drag":
		return r.dragLocked(ctx, inst, tab, strArg(args, "ref"), strArg(args, "targetRef"))

	case "get":
		return r.getPropertyLocked(ctx, inst, tab, strArg(args, "property"), strArg(args, "ref"))

	case "wait":
		r.refreshTabMetaLocked(ctx, inst, tab)
		return tabPayload(tab), nil

	case "screenshot":
		var shot struct {
			Data string `json:"data"`
		}
		if err := inst.Client().Call(ctx, tab.cdpSessionID, "Page.captureScreenshot", map[string]any{"format": "png"}, &shot); err != nil {
			return nil, wrapCDPErr("SCREENSHOT_UNAVAILABLE", err)
		}
		out := tabPayload(tab)
		out["data"] = shot.Data
		out["mimeType"] = "image/png"
		return out, nil

	case "network-start":
		duration := intArg(args, "durationSeconds", 60)
		if duration <= 0 {
			duration = 60
		}
		if duration > 300 {
			duration = 300
		}
		return r.startNetworkLocked(ctx, inst, s, tab, duration)

	case "network-status":
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.networkStatusLocked(tab.logicalID), nil

	case "network-list":
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.networkListLocked(tab.logicalID), nil

	case "network-stop":
		s.mu.Lock()
		defer s.mu.Unlock()
		s.stopNetworkLocked("stopped")
		return s.networkListLocked(tab.logicalID), nil

	case "network-clear":
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.network != nil {
			s.network.requests = nil
			s.network.byReqID = make(map[string]struct {
				index   int
				started time.Time
			})
		}
		return s.networkStatusLocked(tab.logicalID), nil

	case "console", "errors":
		return r.collectConsoleLocked(ctx, inst, tab, action == "errors")

	case "vault-describe", "fill-secret", "login":
		r.mu.Lock()
		v := r.vault
		r.mu.Unlock()
		if v == nil {
			return nil, browserruntime.CommandError{Code: "BROWSER_VAULT_UNAVAILABLE", Message: "Saved credentials vault is unavailable"}
		}
		r.refreshTabMetaLocked(ctx, inst, tab)
		s.mu.Lock()
		pageURL, title, docGen := tab.url, tab.title, tab.docGen
		s.mu.Unlock()
		target := VaultFillTarget{
			Client:       inst.Client(),
			CDPSessionID: tab.cdpSessionID,
			PageURL:      pageURL,
			PageTitle:    title,
			DocumentKey:  fmt.Sprintf("%s:%d", tab.logicalID, docGen),
		}
		if action == "vault-describe" {
			return v.Describe(ctx, s.sessionID, target, args)
		}
		return v.Fill(ctx, s.sessionID, action, target, args)

	default:
		return nil, browserruntime.CommandError{
			Code:    "BROWSER_ACTION_UNSUPPORTED",
			Message: fmt.Sprintf("Unsupported browser action %q", action),
		}
	}
}

func (r *Runtime) selectTabLocked(ctx context.Context, inst *Instance, s *sessionState, tab *tabState, wait bool) error {
	s.selectTab(tab.logicalID)
	if err := r.ensureTabLocked(ctx, inst, s, tab, wait); err != nil {
		return err
	}
	_ = inst.Client().Call(ctx, tab.cdpSessionID, "Page.bringToFront", nil, nil)
	return nil
}

func (r *Runtime) closeTabLocked(ctx context.Context, inst *Instance, s *sessionState, tab *tabState) {
	targetID := tab.targetID
	s.removeTab(tab.logicalID)
	if targetID != "" {
		_ = inst.Client().Call(ctx, "", "Target.closeTarget", map[string]any{"targetId": targetID}, nil)
	}
}

func (r *Runtime) navigateTabLocked(ctx context.Context, inst *Instance, tab *tabState, targetURL string) error {
	loadDone := watchPageLoad(inst.Client(), tab.cdpSessionID)
	defer loadDone.stop()

	tab.session.mu.Lock()
	tab.navError = ""
	tab.session.mu.Unlock()
	var res navigateResult
	if err := inst.Client().Call(ctx, tab.cdpSessionID, "Page.navigate", map[string]any{"url": targetURL}, &res); err != nil {
		return err
	}
	r.finishNavigation(tab, res)
	if res.ErrorText != "" {
		return fmt.Errorf("navigation failed: %s", res.ErrorText)
	}
	_ = loadDone.wait(ctx, 20*time.Second)
	r.refreshTabMetaLocked(ctx, inst, tab)
	return nil
}

func (r *Runtime) snapshotLocked(ctx context.Context, inst *Instance, tab *tabState, interactive bool) (map[string]any, error) {
	r.refreshTabMetaLocked(ctx, inst, tab)
	script := fmt.Sprintf(`(() => {
		const interactiveOnly = %t;
		const selector = interactiveOnly
			? 'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="radio"],[role="tab"],[contenteditable="true"]'
			: 'h1,h2,h3,h4,p,li,a[href],button,input,textarea,select,label,[role]';
		const nodes = Array.from(document.querySelectorAll(selector));
		const lines = [];
		let idx = 1;
		for (const el of nodes) {
			const rect = el.getBoundingClientRect();
			const style = getComputedStyle(el);
			if (rect.width <= 0 || rect.height <= 0 || style.visibility === 'hidden' || style.display === 'none') continue;
			const ref = 'e' + (idx++);
			el.setAttribute('data-ao-ref', ref);
			const tag = el.tagName.toLowerCase();
			const role = el.getAttribute('role') || tag;
			const label = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('name') || el.value || '').replace(/\s+/g, ' ').trim().slice(0, 120);
			lines.push('@' + ref + ' [' + role + '] ' + label);
			if (idx > 400) break;
		}
		return { snapshot: lines.join('\n'), count: lines.length };
	})()`, interactive)

	res, err := evalJSON(ctx, inst.Client(), tab.cdpSessionID, script)
	if err != nil {
		return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
	}
	out := tabPayload(tab)
	if m, ok := res.(map[string]any); ok {
		out["snapshot"] = m["snapshot"]
		out["count"] = m["count"]
	}
	return out, nil
}

func (r *Runtime) elementActionLocked(ctx context.Context, inst *Instance, tab *tabState, action string, args map[string]interface{}) (map[string]any, error) {
	ref := strings.TrimPrefix(strings.TrimSpace(strArg(args, "ref")), "@")
	if ref == "" {
		return nil, browserruntime.CommandError{Code: "REFERENCE_REQUIRED", Message: "ref is required"}
	}
	refJSON, _ := json.Marshal(ref)

	switch action {
	case "click", "dblclick", "hover":
		ptExpr := fmt.Sprintf(`(() => {
			const el = document.querySelector('[data-ao-ref=' + %s + ']');
			if (!el) return null;
			el.scrollIntoView({ block: 'center', inline: 'center' });
			const rect = el.getBoundingClientRect();
			return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
		})()`, string(refJSON))
		res, err := evalJSON(ctx, inst.Client(), tab.cdpSessionID, ptExpr)
		if err != nil {
			return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
		}
		m, ok := res.(map[string]any)
		if !ok || m == nil {
			return nil, browserruntime.CommandError{Code: "REFERENCE_NOT_FOUND", Message: fmt.Sprintf("Element @%s not found; run snapshot again", ref)}
		}
		x, _ := m["x"].(float64)
		y, _ := m["y"].(float64)
		_ = inst.Client().Call(ctx, tab.cdpSessionID, "Input.dispatchMouseEvent", map[string]any{"type": "mouseMoved", "x": x, "y": y}, nil)
		if action != "hover" {
			clicks := 1
			if action == "dblclick" {
				clicks = 2
			}
			for i := 1; i <= clicks; i++ {
				_ = inst.Client().Call(ctx, tab.cdpSessionID, "Input.dispatchMouseEvent", map[string]any{"type": "mousePressed", "x": x, "y": y, "button": "left", "buttons": 1, "clickCount": i}, nil)
				_ = inst.Client().Call(ctx, tab.cdpSessionID, "Input.dispatchMouseEvent", map[string]any{"type": "mouseReleased", "x": x, "y": y, "button": "left", "buttons": 0, "clickCount": i}, nil)
			}
		}
		r.refreshTabMetaLocked(ctx, inst, tab)
		return tabPayload(tab), nil

	case "fill", "type":
		text := strArg(args, "text")
		focusExpr := fmt.Sprintf(`(() => {
			const el = document.querySelector('[data-ao-ref=' + %s + ']');
			if (!el) return false;
			el.scrollIntoView({ block: 'center', inline: 'center' });
			el.focus();
			if (%t && 'value' in el) {
				el.value = '';
				el.dispatchEvent(new Event('input', { bubbles: true }));
			}
			return true;
		})()`, string(refJSON), action == "fill")
		res, err := evalJSON(ctx, inst.Client(), tab.cdpSessionID, focusExpr)
		if err != nil {
			return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
		}
		if ok, _ := res.(bool); !ok {
			return nil, browserruntime.CommandError{Code: "REFERENCE_NOT_FOUND", Message: fmt.Sprintf("Element @%s not found; run snapshot again", ref)}
		}
		if text != "" {
			if err := inst.Client().Call(ctx, tab.cdpSessionID, "Input.insertText", map[string]any{"text": text}, nil); err != nil {
				return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
			}
		}
		return tabPayload(tab), nil

	case "select":
		valJSON, _ := json.Marshal(strArg(args, "value"))
		expr := fmt.Sprintf(`(() => {
			const el = document.querySelector('[data-ao-ref=' + %s + ']');
			if (!el) return false;
			el.value = %s;
			el.dispatchEvent(new Event('input', { bubbles: true }));
			el.dispatchEvent(new Event('change', { bubbles: true }));
			return true;
		})()`, string(refJSON), string(valJSON))
		res, err := evalJSON(ctx, inst.Client(), tab.cdpSessionID, expr)
		if err != nil {
			return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
		}
		if ok, _ := res.(bool); !ok {
			return nil, browserruntime.CommandError{Code: "REFERENCE_NOT_FOUND", Message: fmt.Sprintf("Element @%s not found", ref)}
		}
		return tabPayload(tab), nil

	case "check", "uncheck":
		expr := fmt.Sprintf(`(() => {
			const el = document.querySelector('[data-ao-ref=' + %s + ']');
			if (!el) return false;
			el.checked = %t;
			el.dispatchEvent(new Event('input', { bubbles: true }));
			el.dispatchEvent(new Event('change', { bubbles: true }));
			return true;
		})()`, string(refJSON), action == "check")
		res, err := evalJSON(ctx, inst.Client(), tab.cdpSessionID, expr)
		if err != nil {
			return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
		}
		if ok, _ := res.(bool); !ok {
			return nil, browserruntime.CommandError{Code: "REFERENCE_NOT_FOUND", Message: fmt.Sprintf("Element @%s not found", ref)}
		}
		return tabPayload(tab), nil

	case "focus", "scrollintoview", "highlight":
		expr := fmt.Sprintf(`(() => {
			const el = document.querySelector('[data-ao-ref=' + %s + ']');
			if (!el) return false;
			el.scrollIntoView({ block: 'center', inline: 'center' });
			if (%q === 'focus') el.focus();
			if (%q === 'highlight') {
				const r = el.getBoundingClientRect();
				const box = document.createElement('div');
				box.setAttribute('data-ao-highlight', '1');
				Object.assign(box.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', border: '2px solid #f59e0b', pointerEvents: 'none', zIndex: 2147483647 });
				document.body.appendChild(box);
			}
			return true;
		})()`, string(refJSON), action, action)
		res, err := evalJSON(ctx, inst.Client(), tab.cdpSessionID, expr)
		if err != nil {
			return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
		}
		if ok, _ := res.(bool); !ok {
			return nil, browserruntime.CommandError{Code: "REFERENCE_NOT_FOUND", Message: fmt.Sprintf("Element @%s not found", ref)}
		}
		return tabPayload(tab), nil
	}
	return tabPayload(tab), nil
}

func (r *Runtime) dragLocked(ctx context.Context, inst *Instance, tab *tabState, fromRef, toRef string) (map[string]any, error) {
	from := strings.TrimPrefix(strings.TrimSpace(fromRef), "@")
	to := strings.TrimPrefix(strings.TrimSpace(toRef), "@")
	if from == "" || to == "" {
		return nil, browserruntime.CommandError{Code: "REFERENCE_REQUIRED", Message: "ref and targetRef are required"}
	}
	fromJ, _ := json.Marshal(from)
	toJ, _ := json.Marshal(to)
	expr := fmt.Sprintf(`(() => {
		const a = document.querySelector('[data-ao-ref=' + %s + ']');
		const b = document.querySelector('[data-ao-ref=' + %s + ']');
		if (!a || !b) return null;
		const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
		return { fx: ra.left + ra.width/2, fy: ra.top + ra.height/2, tx: rb.left + rb.width/2, ty: rb.top + rb.height/2 };
	})()`, string(fromJ), string(toJ))
	res, err := evalJSON(ctx, inst.Client(), tab.cdpSessionID, expr)
	if err != nil {
		return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
	}
	m, ok := res.(map[string]any)
	if !ok || m == nil {
		return nil, browserruntime.CommandError{Code: "REFERENCE_NOT_FOUND", Message: "Drag source or target ref not found"}
	}
	fx, _ := m["fx"].(float64)
	fy, _ := m["fy"].(float64)
	tx, _ := m["tx"].(float64)
	ty, _ := m["ty"].(float64)
	_ = inst.Client().Call(ctx, tab.cdpSessionID, "Input.dispatchMouseEvent", map[string]any{"type": "mouseMoved", "x": fx, "y": fy}, nil)
	_ = inst.Client().Call(ctx, tab.cdpSessionID, "Input.dispatchMouseEvent", map[string]any{"type": "mousePressed", "x": fx, "y": fy, "button": "left", "buttons": 1, "clickCount": 1}, nil)
	_ = inst.Client().Call(ctx, tab.cdpSessionID, "Input.dispatchMouseEvent", map[string]any{"type": "mouseMoved", "x": tx, "y": ty, "button": "left", "buttons": 1}, nil)
	_ = inst.Client().Call(ctx, tab.cdpSessionID, "Input.dispatchMouseEvent", map[string]any{"type": "mouseReleased", "x": tx, "y": ty, "button": "left", "buttons": 0, "clickCount": 1}, nil)
	return tabPayload(tab), nil
}

func (r *Runtime) getPropertyLocked(ctx context.Context, inst *Instance, tab *tabState, prop, ref string) (map[string]any, error) {
	prop = strings.ToLower(strings.TrimSpace(prop))
	r.refreshTabMetaLocked(ctx, inst, tab)
	out := tabPayload(tab)
	switch prop {
	case "url", "title":
		out["value"] = out[prop]
		return out, nil
	case "text", "html", "value":
		refClean := strings.TrimPrefix(strings.TrimSpace(ref), "@")
		refJ, _ := json.Marshal(refClean)
		expr := fmt.Sprintf(`(() => {
			const el = %s ? document.querySelector('[data-ao-ref=' + %s + ']') : document.body;
			if (!el) return null;
			if (%q === 'html') return el.innerHTML;
			if (%q === 'value') return 'value' in el ? el.value : el.textContent;
			return el.innerText || el.textContent || '';
		})()`, string(refJ), string(refJ), prop, prop)
		val, err := evalJSON(ctx, inst.Client(), tab.cdpSessionID, expr)
		if err != nil {
			return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
		}
		out["value"] = val
		return out, nil
	default:
		return nil, browserruntime.CommandError{Code: "INVALID_ARGUMENT", Message: fmt.Sprintf("Unsupported property %q", prop)}
	}
}

func (r *Runtime) startNetworkLocked(ctx context.Context, inst *Instance, s *sessionState, tab *tabState, durationSec int) (map[string]any, error) {
	s.mu.Lock()
	if s.network != nil && s.network.active {
		defer s.mu.Unlock()
		status := s.networkStatusLocked(tab.logicalID)
		status["alreadyActive"] = true
		return status, nil
	}
	s.mu.Unlock()
	if err := inst.Client().Call(ctx, tab.cdpSessionID, "Network.enable", nil, nil); err != nil {
		return nil, wrapCDPErr("BROWSER_COMMAND_FAILED", err)
	}
	now := time.Now().UTC()
	capState := &networkCaptureState{
		active:       true,
		tabID:        tab.logicalID,
		cdpSessionID: tab.cdpSessionID,
		startedAt:    now.Format(time.RFC3339Nano),
		expiresAt:    now.Add(time.Duration(durationSec) * time.Second).Format(time.RFC3339Nano),
		nextSeq:      1,
		byReqID: make(map[string]struct {
			index   int
			started time.Time
		}),
	}
	capState.unsub = inst.Client().OnEvent(func(ev Event) {
		if ev.SessionID != tab.cdpSessionID {
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.network != capState || !capState.active {
			return
		}
		switch ev.Method {
		case "Network.requestWillBeSent":
			if len(capState.requests) >= maxNetworkEntries {
				return
			}
			var p struct {
				RequestID string `json:"requestId"`
				Type      string `json:"type"`
				Request   struct {
					Method string `json:"method"`
					URL    string `json:"url"`
				} `json:"request"`
			}
			if json.Unmarshal(ev.Params, &p) != nil {
				return
			}
			idx := len(capState.requests)
			capState.requests = append(capState.requests, networkEntry{
				Sequence:     capState.nextSeq,
				Method:       p.Request.Method,
				URL:          p.Request.URL,
				ResourceType: strings.ToLower(p.Type),
			})
			capState.nextSeq++
			capState.byReqID[p.RequestID] = struct {
				index   int
				started time.Time
			}{index: idx, started: time.Now()}
		case "Network.responseReceived":
			var p struct {
				RequestID string `json:"requestId"`
				Response  struct {
					Status        int  `json:"status"`
					FromDiskCache bool `json:"fromDiskCache"`
				} `json:"response"`
			}
			if json.Unmarshal(ev.Params, &p) != nil {
				return
			}
			if tracked, ok := capState.byReqID[p.RequestID]; ok && tracked.index < len(capState.requests) {
				capState.requests[tracked.index].Status = p.Response.Status
				capState.requests[tracked.index].FromCache = p.Response.FromDiskCache
				capState.requests[tracked.index].DurationMs = float64(time.Since(tracked.started).Milliseconds())
				delete(capState.byReqID, p.RequestID)
			}
		case "Network.loadingFailed":
			var p struct {
				RequestID string `json:"requestId"`
				ErrorText string `json:"errorText"`
			}
			if json.Unmarshal(ev.Params, &p) != nil {
				return
			}
			if tracked, ok := capState.byReqID[p.RequestID]; ok && tracked.index < len(capState.requests) {
				capState.requests[tracked.index].Failed = true
				capState.requests[tracked.index].ErrorText = p.ErrorText
				capState.requests[tracked.index].DurationMs = float64(time.Since(tracked.started).Milliseconds())
				delete(capState.byReqID, p.RequestID)
			}
		}
	})
	capState.timer = time.AfterFunc(time.Duration(durationSec)*time.Second, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.network == capState {
			s.stopNetworkLocked("expired")
		}
	})
	s.mu.Lock()
	defer s.mu.Unlock()
	s.network = capState
	return s.networkStatusLocked(tab.logicalID), nil
}

// The network helpers below read and write s.network; callers hold s.mu.
func (s *sessionState) stopNetworkLocked(reason string) {
	if s.network != nil && s.network.active {
		if s.network.timer != nil {
			s.network.timer.Stop()
			s.network.timer = nil
		}
		if s.network.unsub != nil {
			s.network.unsub()
			s.network.unsub = nil
		}
		s.network.active = false
		s.network.stoppedAt = time.Now().UTC().Format(time.RFC3339Nano)
		s.network.stopReason = reason
		s.network.byReqID = nil
	}
}

func (s *sessionState) networkStatusLocked(fallbackTabID string) map[string]any {
	if s.network == nil {
		return map[string]any{
			"active":                   false,
			"metadataOnly":             true,
			"tabId":                    fallbackTabID,
			"requestCount":             0,
			"maxEntries":               maxNetworkEntries,
			"untrustedExternalContent": true,
		}
	}
	out := map[string]any{
		"active":                   s.network.active,
		"metadataOnly":             true,
		"tabId":                    s.network.tabID,
		"requestCount":             len(s.network.requests),
		"maxEntries":               maxNetworkEntries,
		"startedAt":                s.network.startedAt,
		"expiresAt":                s.network.expiresAt,
		"untrustedExternalContent": true,
	}
	if s.network.stoppedAt != "" {
		out["stoppedAt"] = s.network.stoppedAt
	}
	if s.network.stopReason != "" {
		out["stopReason"] = s.network.stopReason
	}
	return out
}

func (s *sessionState) networkListLocked(fallbackTabID string) map[string]any {
	out := s.networkStatusLocked(fallbackTabID)
	reqs := []networkEntry{}
	if s.network != nil && len(s.network.requests) > 0 {
		reqs = append(reqs, s.network.requests...)
	}
	out["requests"] = reqs
	return out
}

func (r *Runtime) collectConsoleLocked(ctx context.Context, inst *Instance, tab *tabState, errorsOnly bool) (map[string]any, error) {
	var (
		mu   sync.Mutex
		msgs []map[string]any
	)
	unsub := inst.Client().OnEvent(func(ev Event) {
		if ev.SessionID != tab.cdpSessionID {
			return
		}
		mu.Lock()
		defer mu.Unlock()
		if len(msgs) >= maxConsoleEntries {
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
			if errorsOnly && p.Type != "error" && p.Type != "assert" {
				return
			}
			parts := make([]string, 0, len(p.Args))
			for _, a := range p.Args {
				if a.Description != "" {
					parts = append(parts, a.Description)
				} else if a.Value != nil {
					parts = append(parts, fmt.Sprint(a.Value))
				}
			}
			msgs = append(msgs, map[string]any{"level": p.Type, "message": strings.Join(parts, " ")})
		case "Runtime.exceptionThrown":
			var p struct {
				ExceptionDetails struct {
					Text      string `json:"text"`
					Exception struct {
						Description string `json:"description"`
					} `json:"exception"`
				} `json:"exceptionDetails"`
			}
			if json.Unmarshal(ev.Params, &p) != nil {
				return
			}
			text := p.ExceptionDetails.Exception.Description
			if text == "" {
				text = p.ExceptionDetails.Text
			}
			msgs = append(msgs, map[string]any{"level": "error", "message": text})
		}
	})
	defer unsub()

	_ = inst.Client().Call(ctx, tab.cdpSessionID, "Runtime.enable", nil, nil)
	select {
	case <-time.After(150 * time.Millisecond):
	case <-ctx.Done():
	}
	_ = inst.Client().Call(context.WithoutCancel(ctx), tab.cdpSessionID, "Runtime.disable", nil, nil)

	mu.Lock()
	defer mu.Unlock()
	if msgs == nil {
		msgs = []map[string]any{}
	}
	out := tabPayload(tab)
	out["messages"] = msgs
	return out, nil
}

func (r *Runtime) tabsPayloadLocked(ctx context.Context, inst *Instance, s *sessionState) map[string]any {
	for _, tab := range s.orderedTabs() {
		if tab.targetID != "" {
			r.refreshTabMetaLocked(ctx, inst, tab)
		}
	}
	activeTabID := ""
	if tab := s.activeTab(); tab != nil {
		activeTabID = tab.logicalID
	}
	return map[string]any{
		"activeTabId":              activeTabID,
		"tabs":                     r.tabListLocked(s),
		"untrustedExternalContent": true,
	}
}

func (r *Runtime) tabListLocked(s *sessionState) []map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	tabs := make([]map[string]any, 0, len(s.tabOrder))
	for _, id := range s.tabOrder {
		tab := s.tabs[id]
		tabs = append(tabs, map[string]any{
			"id":     tab.logicalID,
			"url":    tab.url,
			"title":  tab.title,
			"active": tab.logicalID == s.activeTabID,
		})
	}
	return tabs
}

func tabPayload(tab *tabState) map[string]any {
	pageURL, title := tab.location()
	return map[string]any{
		"tabId":                    tab.logicalID,
		"url":                      pageURL,
		"title":                    title,
		"untrustedExternalContent": true,
	}
}

var (
	localHostRe  = regexp.MustCompile(`(?i)^(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#]|$)`)
	hostPortRe   = regexp.MustCompile(`:\d+$`)
	httpSchemeRe = regexp.MustCompile(`(?i)^https?://`)
)

// looksLikeHost reports whether raw starts with something a browser would open
// rather than search for: an IPv6 literal, a host with a port, or a domain.
func looksLikeHost(raw string) bool {
	host, _, _ := strings.Cut(raw, "/")
	host, _, _ = strings.Cut(host, "?")
	host, _, _ = strings.Cut(host, "#")
	return strings.HasPrefix(host, "[") || hostPortRe.MatchString(host) || strings.Contains(host, ".")
}

func validateNavigationURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	switch {
	case trimmed == "":
		return "", browserruntime.CommandError{Code: "URL_REQUIRED", Message: "url is required"}
	case trimmed == blankURL || httpSchemeRe.MatchString(trimmed):
	case localHostRe.MatchString(trimmed):
		trimmed = "http://" + trimmed
	case !strings.HasPrefix(trimmed, "/") && looksLikeHost(trimmed):
		trimmed = "https://" + trimmed
	case strings.HasPrefix(trimmed, "/") || strings.Contains(trimmed, "://"):
		return "", browserruntime.CommandError{Code: "URL_NOT_ALLOWED", Message: "Only http and https URLs are allowed"}
	default:
		return "", browserruntime.CommandError{Code: "INVALID_URL", Message: "An http(s) URL or hostname is required"}
	}
	if trimmed == blankURL {
		return trimmed, nil
	}
	u, err := url.Parse(trimmed)
	if err != nil || u.Host == "" {
		return "", browserruntime.CommandError{Code: "INVALID_URL", Message: "url is invalid"}
	}
	return u.String(), nil
}

// addressBarURL resolves what a person typed: text that is not an address
// becomes a web search, as in any browser.
func addressBarURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	target, err := validateNavigationURL(trimmed)
	var cmdErr browserruntime.CommandError
	if errors.As(err, &cmdErr) && cmdErr.Code == "INVALID_URL" {
		return "https://www.google.com/search?q=" + url.QueryEscape(trimmed), nil
	}
	return target, err
}

func evalJSON(ctx context.Context, c *Client, cdpSessionID, expr string) (any, error) {
	var res struct {
		Result struct {
			Value any `json:"value"`
		} `json:"result"`
		ExceptionDetails *struct {
			Text string `json:"text"`
		} `json:"exceptionDetails"`
	}
	if err := c.Call(ctx, cdpSessionID, "Runtime.evaluate", map[string]any{
		"expression":    expr,
		"returnByValue": true,
		"awaitPromise":  true,
	}, &res); err != nil {
		return nil, err
	}
	if res.ExceptionDetails != nil {
		return nil, fmt.Errorf("page script error: %s", res.ExceptionDetails.Text)
	}
	return res.Result.Value, nil
}

type pageLoadWatcher struct {
	ch    chan struct{}
	unsub func()
}

func watchPageLoad(c *Client, cdpSessionID string) *pageLoadWatcher {
	ch := make(chan struct{}, 1)
	unsub := c.OnEvent(func(ev Event) {
		if ev.SessionID == cdpSessionID && (ev.Method == "Page.loadEventFired" || ev.Method == "Page.domContentEventFired") {
			select {
			case ch <- struct{}{}:
			default:
			}
		}
	})
	return &pageLoadWatcher{ch: ch, unsub: unsub}
}

func (w *pageLoadWatcher) wait(ctx context.Context, timeout time.Duration) error {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-w.ch:
		return nil
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (w *pageLoadWatcher) stop() {
	if w.unsub != nil {
		w.unsub()
	}
}

func dispatchKeyChord(ctx context.Context, c *Client, cdpSessionID, chord string) error {
	parts := strings.Split(chord, "+")
	key := parts[len(parts)-1]
	mods := modifierMask(parts[:len(parts)-1])
	if err := c.Call(ctx, cdpSessionID, "Input.dispatchKeyEvent", keyEventParams(key, "", mods, true), nil); err != nil {
		return err
	}
	return c.Call(ctx, cdpSessionID, "Input.dispatchKeyEvent", keyEventParams(key, "", mods, false), nil)
}

func wrapCDPErr(code string, err error) error {
	var cmdErr browserruntime.CommandError
	if errors.As(err, &cmdErr) {
		return cmdErr
	}
	return browserruntime.CommandError{Code: code, Message: err.Error()}
}

func strArg(args map[string]interface{}, key string) string {
	v, _ := args[key].(string)
	return v
}

func intArg(args map[string]interface{}, key string, def int) int {
	switch v := args[key].(type) {
	case int:
		return v
	case float64:
		return int(v)
	case json.Number:
		if n, err := v.Int64(); err == nil {
			return int(n)
		}
	}
	return def
}
