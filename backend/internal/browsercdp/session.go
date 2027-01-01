package browsercdp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

const (
	blankURL           = "about:blank"
	pageLoadFailedText = "This page could not be loaded"
	pageCrashedText    = "This page crashed. Reload to try again."
)

// viewport is the page size in CSS pixels and the scale it is drawn at.
type viewport struct {
	width  int
	height int
	scale  float64
}

var defaultViewport = viewport{width: defaultViewportW, height: defaultViewportH, scale: 1}

// tabState is one logical tab. Its fields are guarded by session.mu. targetID
// is empty while the tab has no page in the running Chrome, which happens after
// an idle Chrome was closed; the page loads again when the tab is next used.
type tabState struct {
	session      *sessionState
	logicalID    string
	targetID     string
	cdpSessionID string
	url          string
	title        string
	loading      bool
	navError     string
	canGoBack    bool
	canGoForward bool
	docGen       int64
}

func (t *tabState) location() (pageURL, title string) {
	t.session.mu.Lock()
	defer t.session.mu.Unlock()
	return t.url, t.title
}

type sessionState struct {
	sessionID domain.SessionID
	stream    atomic.Pointer[liveStream]

	// cmdMu serializes commands and is held across CDP calls. Event handlers run
	// on the CDP read loop, so they may only take mu, which never is.
	cmdMu sync.Mutex

	mu               sync.Mutex
	closed           bool
	inst             *Instance
	browserContextID string
	unsubEvents      func()
	tabs             map[string]*tabState
	tabOrder         []string
	activeTabID      string
	nextTab          int
	viewport         viewport
	launchError      string
	network          *networkCaptureState
	dialog           *dialogState
}

func newSessionState(sessionID domain.SessionID) *sessionState {
	return &sessionState{
		sessionID: sessionID,
		tabs:      make(map[string]*tabState),
		nextTab:   1,
		viewport:  defaultViewport,
	}
}

func (s *sessionState) activeTab() *tabState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.tabs[s.activeTabID]
}

func (s *sessionState) tab(id string) *tabState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.tabs[id]
}

func (s *sessionState) orderedTabs() []*tabState {
	s.mu.Lock()
	defer s.mu.Unlock()
	tabs := make([]*tabState, 0, len(s.tabOrder))
	for _, id := range s.tabOrder {
		tabs = append(tabs, s.tabs[id])
	}
	return tabs
}

func (s *sessionState) addTab(rawURL string) *tabState {
	s.mu.Lock()
	defer s.mu.Unlock()
	tab := &tabState{session: s, logicalID: fmt.Sprintf("t%d", s.nextTab), url: rawURL}
	s.nextTab++
	s.tabs[tab.logicalID] = tab
	s.tabOrder = append(s.tabOrder, tab.logicalID)
	s.activeTabID = tab.logicalID
	return tab
}

func (s *sessionState) selectTab(id string) {
	s.mu.Lock()
	s.activeTabID = id
	s.mu.Unlock()
}

// removeTab forgets a tab and activates its neighbor when it was the active one.
func (s *sessionState) removeTab(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.tabs[id]; !ok {
		return
	}
	delete(s.tabs, id)
	order := make([]string, 0, len(s.tabOrder))
	next := ""
	for i, existing := range s.tabOrder {
		if existing != id {
			order = append(order, existing)
			continue
		}
		if i+1 < len(s.tabOrder) {
			next = s.tabOrder[i+1]
		} else if i > 0 {
			next = s.tabOrder[i-1]
		}
	}
	s.tabOrder = order
	if s.activeTabID == id {
		s.activeTabID = next
	}
}

func (s *sessionState) releaseContextLocked() {
	s.stopNetworkLocked("browser-closed")
	if s.unsubEvents != nil {
		s.unsubEvents()
		s.unsubEvents = nil
	}
	s.browserContextID = ""
	s.dialog = nil
}

// dropTargetsLocked forgets every handle into a Chrome that is gone while
// keeping the tabs themselves. Callers hold s.cmdMu and s.mu.
func (s *sessionState) dropTargetsLocked() {
	s.releaseContextLocked()
	for _, tab := range s.tabs {
		tab.targetID = ""
		tab.cdpSessionID = ""
		tab.loading = false
		tab.canGoBack = false
		tab.canGoForward = false
	}
}

func isBlankURL(raw string) bool { return raw == "" || raw == blankURL }

// ensureSessionLocked makes sure the session has a browser context and an
// active tab with a live page. Callers hold s.cmdMu.
func (r *Runtime) ensureSessionLocked(ctx context.Context, inst *Instance, s *sessionState) (*tabState, error) {
	if err := r.ensureContextLocked(ctx, inst, s); err != nil {
		return nil, err
	}
	tab := s.activeTab()
	if tab == nil {
		return r.openTabLocked(ctx, inst, s, blankURL, true)
	}
	return tab, r.ensureTabLocked(ctx, inst, s, tab, true)
}

func (r *Runtime) ensureContextLocked(ctx context.Context, inst *Instance, s *sessionState) error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return errors.New("browser session has ended")
	}
	if s.inst != inst {
		s.dropTargetsLocked()
		s.inst = inst
	}
	ready := s.browserContextID != ""
	s.mu.Unlock()
	if ready {
		return nil
	}

	var created struct {
		BrowserContextID string `json:"browserContextId"`
	}
	if err := inst.Client().Call(ctx, "", "Target.createBrowserContext", map[string]any{"disposeOnDetach": true}, &created); err != nil {
		return err
	}
	unsub := inst.Client().OnEvent(func(ev Event) { r.handleEvent(s, inst, ev) })
	s.mu.Lock()
	s.browserContextID = created.BrowserContextID
	s.unsubEvents = unsub
	s.launchError = ""
	s.mu.Unlock()
	return inst.Client().Call(ctx, "", "Target.setDiscoverTargets", map[string]any{"discover": true}, nil)
}

// openTabLocked adds and activates a tab. With wait, it returns once the page
// has loaded; otherwise the page loads in the background.
func (r *Runtime) openTabLocked(ctx context.Context, inst *Instance, s *sessionState, rawURL string, wait bool) (*tabState, error) {
	if rawURL == "" {
		rawURL = blankURL
	}
	tab := s.addTab(rawURL)
	if err := r.ensureTabLocked(ctx, inst, s, tab, wait); err != nil {
		s.removeTab(tab.logicalID)
		return nil, err
	}
	return tab, nil
}

func (r *Runtime) ensureTabLocked(ctx context.Context, inst *Instance, s *sessionState, tab *tabState, wait bool) error {
	s.mu.Lock()
	live := tab.targetID != ""
	contextID, target := s.browserContextID, tab.url
	s.mu.Unlock()
	if live {
		return nil
	}

	// A target created shorter than its page hangs Page.captureScreenshot, so the
	// window keeps the default size and the viewport override does the resizing.
	var created struct {
		TargetID string `json:"targetId"`
	}
	if err := inst.Client().Call(ctx, "", "Target.createTarget", map[string]any{
		"url":              blankURL,
		"width":            defaultViewportW,
		"height":           defaultViewportH,
		"newWindow":        true,
		"browserContextId": contextID,
	}, &created); err != nil {
		return err
	}
	if err := r.attachTabLocked(ctx, inst, s, tab, created.TargetID); err != nil {
		return err
	}
	if isBlankURL(target) {
		return nil
	}
	if !wait {
		return r.startNavigation(ctx, inst, tab, target)
	}
	if err := r.navigateTabLocked(ctx, inst, tab, target); err != nil {
		r.log.Debug("browsercdp: tab did not load", "session", s.sessionID, "err", err)
	}
	return nil
}

func (r *Runtime) attachTabLocked(ctx context.Context, inst *Instance, s *sessionState, tab *tabState, targetID string) error {
	c := inst.Client()
	var attached struct {
		SessionID string `json:"sessionId"`
	}
	if err := c.Call(ctx, "", "Target.attachToTarget", map[string]any{"targetId": targetID, "flatten": true}, &attached); err != nil {
		return err
	}
	s.mu.Lock()
	tab.targetID = targetID
	tab.cdpSessionID = attached.SessionID
	vp := s.viewport
	s.mu.Unlock()
	_ = c.Call(ctx, attached.SessionID, "Page.enable", nil, nil)
	_ = c.Call(ctx, attached.SessionID, "Page.bringToFront", nil, nil)
	_ = c.Call(ctx, attached.SessionID, "Emulation.setFocusEmulationEnabled", map[string]any{"enabled": true}, nil)
	return applyViewport(ctx, c, attached.SessionID, vp)
}

func applyViewport(ctx context.Context, c *Client, cdpSessionID string, vp viewport) error {
	return c.Call(ctx, cdpSessionID, "Emulation.setDeviceMetricsOverride", map[string]any{
		"width":             vp.width,
		"height":            vp.height,
		"deviceScaleFactor": vp.scale,
		"mobile":            false,
	}, nil)
}

// startNavigation sends a navigation and returns without waiting for the page.
// Its outcome reaches the live view through the tab state.
func (r *Runtime) startNavigation(ctx context.Context, inst *Instance, tab *tabState, target string) error {
	s := tab.session
	s.mu.Lock()
	cdpSessionID := tab.cdpSessionID
	tab.url = target
	tab.loading = true
	tab.navError = ""
	s.mu.Unlock()
	r.pushState(s)

	wait, err := inst.Client().start(ctx, cdpSessionID, "Page.navigate", map[string]any{"url": target})
	if err != nil {
		return err
	}
	go func() { //nolint:gosec // A page may take longer to load than the command that asked for it.
		waitCtx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		var res navigateResult
		err := wait(waitCtx, &res)
		if err != nil {
			res.ErrorText = pageLoadFailedText
		}
		r.finishNavigation(tab, res)
	}()
	return nil
}

type navigateResult struct {
	LoaderID  string `json:"loaderId"`
	ErrorText string `json:"errorText"`
}

func (r *Runtime) finishNavigation(tab *tabState, res navigateResult) {
	s := tab.session
	s.mu.Lock()
	if res.ErrorText != "" {
		tab.loading = false
		// Chrome reports an aborted load when a newer navigation, a download or
		// Stop replaces it. None of those is a failed page.
		if res.ErrorText != "net::ERR_ABORTED" {
			tab.navError = strings.TrimPrefix(res.ErrorText, "net::")
		}
	} else if res.LoaderID == "" {
		tab.loading = false
	}
	s.mu.Unlock()
	r.pushState(s)
}

// handleEvent keeps tab state current. It runs on the CDP read loop, so it must
// never wait for a CDP reply or take s.cmdMu.
func (r *Runtime) handleEvent(s *sessionState, inst *Instance, ev Event) {
	if ev.SessionID == "" {
		r.handleTargetEvent(s, inst, ev)
		return
	}
	s.mu.Lock()
	var tab *tabState
	if s.inst == inst {
		for _, candidate := range s.tabs {
			if candidate.cdpSessionID == ev.SessionID {
				tab = candidate
				break
			}
		}
	}
	if tab == nil {
		s.mu.Unlock()
		return
	}
	changed, historyChanged := false, false
	switch ev.Method {
	case "Page.frameStartedLoading", "Page.frameStoppedLoading":
		var p struct {
			FrameID string `json:"frameId"`
		}
		if json.Unmarshal(ev.Params, &p) == nil && p.FrameID == tab.targetID {
			tab.loading = ev.Method == "Page.frameStartedLoading"
			changed, historyChanged = true, !tab.loading
		}
	case "Page.frameNavigated":
		var p struct {
			Frame struct {
				ParentID       string `json:"parentId"`
				URL            string `json:"url"`
				URLFragment    string `json:"urlFragment"`
				UnreachableURL string `json:"unreachableUrl"`
			} `json:"frame"`
		}
		if json.Unmarshal(ev.Params, &p) != nil || p.Frame.ParentID != "" {
			break
		}
		tab.docGen++
		if p.Frame.UnreachableURL != "" {
			tab.url = p.Frame.UnreachableURL
			if tab.navError == "" {
				tab.navError = pageLoadFailedText
			}
		} else {
			tab.url = p.Frame.URL + p.Frame.URLFragment
			tab.navError = ""
		}
		tab.title = ""
		changed, historyChanged = true, true
	case "Page.navigatedWithinDocument":
		var p struct {
			FrameID string `json:"frameId"`
			URL     string `json:"url"`
		}
		if json.Unmarshal(ev.Params, &p) == nil && p.FrameID == tab.targetID {
			tab.url = p.URL
			changed, historyChanged = true, true
		}
	case "Page.javascriptDialogOpening":
		var p dialogState
		if tab.logicalID == s.activeTabID && json.Unmarshal(ev.Params, &p) == nil {
			s.dialog = &p
			changed = true
		}
	case "Page.javascriptDialogClosed":
		changed = s.dialog != nil
		s.dialog = nil
	}
	s.mu.Unlock()
	if changed {
		r.pushState(s)
	}
	if historyChanged {
		go r.refreshHistory(inst, tab)
	}
}

func (r *Runtime) handleTargetEvent(s *sessionState, inst *Instance, ev Event) {
	switch ev.Method {
	case "Target.targetCreated":
		var p struct {
			TargetInfo struct {
				TargetID         string `json:"targetId"`
				Type             string `json:"type"`
				URL              string `json:"url"`
				BrowserContextID string `json:"browserContextId"`
			} `json:"targetInfo"`
		}
		if json.Unmarshal(ev.Params, &p) != nil || p.TargetInfo.Type != "page" {
			return
		}
		s.mu.Lock()
		mine := s.inst == inst && p.TargetInfo.BrowserContextID == s.browserContextID
		known := s.tabByTargetLocked(p.TargetInfo.TargetID) != nil
		s.mu.Unlock()
		if mine && !known {
			go r.adoptPopup(s, inst, p.TargetInfo.TargetID, p.TargetInfo.URL)
		}
	case "Target.targetDestroyed", "Target.targetCrashed":
		var p struct {
			TargetID string `json:"targetId"`
		}
		if json.Unmarshal(ev.Params, &p) != nil {
			return
		}
		s.mu.Lock()
		tab := s.tabByTargetLocked(p.TargetID)
		if tab == nil || s.inst != inst {
			s.mu.Unlock()
			return
		}
		crashed := ev.Method == "Target.targetCrashed"
		if crashed {
			tab.loading = false
			tab.navError = pageCrashedText
		}
		s.mu.Unlock()
		if crashed {
			r.pushState(s)
			return
		}
		go func() {
			s.cmdMu.Lock()
			defer s.cmdMu.Unlock()
			s.removeTab(tab.logicalID)
			r.refreshStreamLocked(s)
		}()
	}
}

func (s *sessionState) tabByTargetLocked(targetID string) *tabState {
	for _, tab := range s.tabs {
		if targetID != "" && tab.targetID == targetID {
			return tab
		}
	}
	return nil
}

// adoptPopup turns a window the page opened itself into a tab. Waiting for
// cmdMu lets a tab AO is creating register first, so it is not adopted twice.
func (r *Runtime) adoptPopup(s *sessionState, inst *Instance, targetID, rawURL string) {
	s.cmdMu.Lock()
	defer s.cmdMu.Unlock()
	s.mu.Lock()
	skip := s.closed || s.inst != inst || s.tabByTargetLocked(targetID) != nil
	s.mu.Unlock()
	if skip {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	previous := s.activeTab()
	tab := s.addTab(rawURL)
	if err := r.attachTabLocked(ctx, inst, s, tab, targetID); err != nil {
		s.removeTab(tab.logicalID)
		if previous != nil {
			s.selectTab(previous.logicalID)
		}
		return
	}
	r.refreshHistory(inst, tab)
	r.refreshStreamLocked(s)
}

// refreshHistory reads the page's real address, title and whether it can go
// back or forward. The blank page every tab starts on is not a place to go back to.
func (r *Runtime) refreshHistory(inst *Instance, tab *tabState) {
	s := tab.session
	s.mu.Lock()
	cdpSessionID := tab.cdpSessionID
	s.mu.Unlock()
	if cdpSessionID == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	hist, err := navigationHistory(ctx, inst.Client(), cdpSessionID)
	if err != nil || hist.CurrentIndex < 0 || hist.CurrentIndex >= len(hist.Entries) {
		return
	}
	current := hist.Entries[hist.CurrentIndex]
	canGoBack := hist.CurrentIndex > 0 && !isBlankURL(hist.Entries[hist.CurrentIndex-1].URL)
	canGoForward := hist.CurrentIndex+1 < len(hist.Entries)
	s.mu.Lock()
	// While a navigation is pending, history still holds the page being left.
	changed := tab.cdpSessionID == cdpSessionID && !tab.loading &&
		(tab.url != current.URL || tab.title != current.Title || tab.canGoBack != canGoBack || tab.canGoForward != canGoForward)
	if changed {
		tab.url, tab.title = current.URL, current.Title
		tab.canGoBack, tab.canGoForward = canGoBack, canGoForward
	}
	s.mu.Unlock()
	if changed {
		r.pushState(s)
	}
}

type historyList struct {
	CurrentIndex int `json:"currentIndex"`
	Entries      []struct {
		ID    int    `json:"id"`
		URL   string `json:"url"`
		Title string `json:"title"`
	} `json:"entries"`
}

func navigationHistory(ctx context.Context, c *Client, cdpSessionID string) (historyList, error) {
	var hist historyList
	err := c.Call(ctx, cdpSessionID, "Page.getNavigationHistory", nil, &hist)
	return hist, err
}
