package browsercdp

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/browserstream"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

const (
	liveJobTimeout = 30 * time.Second
	liveJobQueue   = 64

	liveTitleInterval = time.Second

	minViewportSide = 120
	maxViewportSide = 4096
)

type liveSubscriber struct {
	events  chan browserstream.Event
	frames  chan browserstream.Event
	desktop bool
}

type liveTabView struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	URL    string `json:"url"`
	Active bool   `json:"active"`
}

type liveStatePayload struct {
	URL          string        `json:"url"`
	Title        string        `json:"title"`
	Loading      bool          `json:"loading"`
	CanGoBack    bool          `json:"canGoBack"`
	CanGoForward bool          `json:"canGoForward"`
	Error        string        `json:"error,omitempty"`
	ActiveTabID  string        `json:"activeTabId"`
	Tabs         []liveTabView `json:"tabs"`
	Dialog       *dialogState  `json:"dialog,omitempty"`
	Width        int           `json:"width"`
	Height       int           `json:"height"`
}

// screencast is one running capture. It holds a Chrome lease until it ends.
type screencast struct {
	inst         *Instance
	cdpSessionID string
	viewport     viewport
	release      func()
	unsub        func()
	ended        chan struct{}
}

func (c *screencast) end() {
	if c == nil {
		return
	}
	close(c.ended)
	c.unsub()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	_ = c.inst.Client().notify(ctx, c.cdpSessionID, "Page.stopScreencast", nil)
	cancel()
	c.release()
}

// liveStream fans one session's page out to its viewers. Lock order is
// sessionState.mu before liveStream.mu.
type liveStream struct {
	id   uint32
	jobs chan func()
	done chan struct{}

	mu             sync.Mutex
	closed         bool
	subs           map[uint64]*liveSubscriber
	desktopVisible bool
	cast           *screencast
	lastFrame      *browserstream.Frame
	seq            uint64
	pointer        pointerState
}

func (ls *liveStream) run() {
	for {
		select {
		case job := <-ls.jobs:
			job()
		case <-ls.done:
			return
		}
	}
}

// Subscribe attaches a viewer that always wants a picture, such as a phone, and
// starts Chrome when it is not running.
func (r *Runtime) Subscribe(_ context.Context, sessionID string) (*browserstream.Subscription, error) {
	s, ls, sub, closeFn, err := r.subscribe(sessionID, false)
	if err != nil {
		return nil, err
	}
	s.cmdMu.Lock()
	r.refreshStreamLocked(s)
	s.cmdMu.Unlock()
	ls.mu.Lock()
	running := ls.cast != nil
	ls.mu.Unlock()
	if !running {
		closeFn()
		return nil, browserstream.ErrUnavailable
	}
	return browserstream.NewSubscription(ls.id, sub.events, sub.frames, closeFn), nil
}

// SubscribeDesktop attaches the desktop Browser tab. It reports state at once
// but starts Chrome only when the tab is visible and has a page to show.
func (r *Runtime) SubscribeDesktop(_ context.Context, sessionID string) (*browserstream.Subscription, error) {
	s, ls, sub, closeFn, err := r.subscribe(sessionID, true)
	if err != nil {
		return nil, err
	}
	r.pushState(s)
	return browserstream.NewSubscription(ls.id, sub.events, sub.frames, closeFn), nil
}

func (r *Runtime) subscribe(sessionID string, desktop bool) (*sessionState, *liveStream, *liveSubscriber, func(), error) {
	if sessionID == "" {
		return nil, nil, nil, nil, errors.New("browser stream session id is required")
	}
	s := r.getOrCreateSession(domain.SessionID(sessionID))
	r.streamMu.Lock()
	r.nextSub++
	subID := r.nextSub
	r.streamMu.Unlock()
	sub := &liveSubscriber{
		events:  make(chan browserstream.Event, 16),
		frames:  make(chan browserstream.Event, 1),
		desktop: desktop,
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return nil, nil, nil, nil, browserstream.ErrUnavailable
	}
	ls := s.stream.Load()
	if ls == nil {
		r.streamMu.Lock()
		id := r.nextID
		r.nextID++
		r.streamMu.Unlock()
		ls = &liveStream{
			id:   id,
			jobs: make(chan func(), liveJobQueue),
			done: make(chan struct{}),
			subs: make(map[uint64]*liveSubscriber),
		}
		go ls.run()
		s.stream.Store(ls)
	}
	ls.mu.Lock()
	ls.subs[subID] = sub
	if ls.lastFrame != nil {
		sub.frames <- browserstream.Event{Type: "frame", Frame: ls.lastFrame}
	}
	ls.mu.Unlock()
	return s, ls, sub, func() { r.unsubscribe(s, ls, subID) }, nil
}

func (r *Runtime) unsubscribe(s *sessionState, ls *liveStream, subID uint64) {
	s.mu.Lock()
	ls.mu.Lock()
	if sub, ok := ls.subs[subID]; ok {
		delete(ls.subs, subID)
		close(sub.events)
		close(sub.frames)
	}
	desktops := 0
	for _, sub := range ls.subs {
		if sub.desktop {
			desktops++
		}
	}
	if desktops == 0 {
		ls.desktopVisible = false
	}
	empty := len(ls.subs) == 0
	ls.mu.Unlock()
	if empty {
		s.stream.CompareAndSwap(ls, nil)
	}
	s.mu.Unlock()
	if empty {
		ls.close()
		return
	}
	go func() {
		s.cmdMu.Lock()
		defer s.cmdMu.Unlock()
		r.refreshStreamLocked(s)
	}()
}

func (ls *liveStream) close() {
	ls.mu.Lock()
	if ls.closed {
		ls.mu.Unlock()
		return
	}
	ls.closed = true
	cast := ls.cast
	ls.cast = nil
	for id, sub := range ls.subs {
		close(sub.events)
		close(sub.frames)
		delete(ls.subs, id)
	}
	close(ls.done)
	ls.mu.Unlock()
	cast.end()
}

// setCast replaces the running capture and ends the previous one.
func (ls *liveStream) setCast(next *screencast) bool {
	ls.mu.Lock()
	if ls.closed {
		ls.mu.Unlock()
		next.end()
		return false
	}
	previous := ls.cast
	ls.cast = next
	ls.lastFrame = nil
	ls.mu.Unlock()
	previous.end()
	return true
}

// Send handles one live viewer command. Input and Stop go straight to the page
// so a slow command never delays them; the rest run in order on the stream.
func (r *Runtime) Send(ctx context.Context, sessionID, typ string, payload any) error {
	s := r.getSession(domain.SessionID(sessionID))
	if s == nil {
		return browserstream.ErrUnavailable
	}
	ls := s.stream.Load()
	if ls == nil {
		return browserstream.ErrUnavailable
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	var cmd liveCommand
	if typ != "input" {
		if err := json.Unmarshal(raw, &cmd); err != nil {
			return err
		}
	}
	switch typ {
	case "input":
		return ls.input(ctx, raw)
	case "dialog":
		op := "dismiss"
		if cmd.Accept {
			op = "accept"
		}
		go func() { //nolint:gosec // Bounded by its own timeout; input must not wait for it.
			answerCtx, cancel := context.WithTimeout(context.Background(), liveJobTimeout)
			defer cancel()
			if _, err := r.answerDialog(answerCtx, s, map[string]interface{}{"operation": op, "promptText": cmd.Text}); err != nil {
				r.log.Debug("browsercdp: dialog answer failed", "session", sessionID, "err", err)
			}
		}()
		return nil
	case "navigate":
		if cmd.Action == "stop" {
			return ls.notify(ctx, "Page.stopLoading", nil)
		}
		return ls.enqueue(func() {
			r.runLiveJob(s, func(jobCtx context.Context) error { return r.liveNavigateLocked(jobCtx, s, cmd) })
		})
	case "tab":
		return ls.enqueue(func() { r.runLiveJob(s, func(jobCtx context.Context) error { return r.liveTabLocked(jobCtx, s, cmd) }) })
	case "view":
		return ls.enqueue(func() { r.runLiveJob(s, func(context.Context) error { ls.setView(s, cmd); return nil }) })
	case "preview":
		tab := s.activeTab()
		if tab != nil {
			if pageURL, _ := tab.location(); !isBlankURL(pageURL) {
				return nil
			}
		}
		return ls.enqueue(func() {
			r.runLiveJob(s, func(jobCtx context.Context) error {
				if tab := s.activeTab(); tab != nil {
					if pageURL, _ := tab.location(); !isBlankURL(pageURL) {
						return nil
					}
				}
				return r.liveNavigateLocked(jobCtx, s, liveCommand{Action: "open", URL: cmd.URL})
			})
		})
	default:
		return fmt.Errorf("unsupported live browser command %q", typ)
	}
}

type liveCommand struct {
	Action  string  `json:"action"`
	URL     string  `json:"url"`
	TabID   string  `json:"tabId"`
	Accept  bool    `json:"accept"`
	Text    string  `json:"text"`
	Visible bool    `json:"visible"`
	Width   float64 `json:"width"`
	Height  float64 `json:"height"`
	Scale   float64 `json:"scale"`
}

func (ls *liveStream) enqueue(job func()) error {
	select {
	case ls.jobs <- job:
		return nil
	case <-ls.done:
		return browserstream.ErrUnavailable
	default:
		return errors.New("too many pending browser commands")
	}
}

func (r *Runtime) runLiveJob(s *sessionState, job func(context.Context) error) {
	ctx, cancel := context.WithTimeout(context.Background(), liveJobTimeout)
	defer cancel()
	s.cmdMu.Lock()
	defer s.cmdMu.Unlock()
	if err := job(ctx); err != nil {
		s.fail(err.Error())
		r.pushState(s)
		return
	}
	r.refreshStreamLocked(s)
}

// fail shows message on the page the person is looking at.
func (s *sessionState) fail(message string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if tab := s.tabs[s.activeTabID]; tab != nil {
		tab.loading = false
		tab.navError = message
		return
	}
	s.launchError = message
}

func (ls *liveStream) setView(s *sessionState, cmd liveCommand) {
	ls.mu.Lock()
	ls.desktopVisible = cmd.Visible
	ls.mu.Unlock()
	if !cmd.Visible || cmd.Width <= 0 || cmd.Height <= 0 {
		return
	}
	side := func(v float64) int { return int(min(max(v, minViewportSide), maxViewportSide)) }
	scale := 1.0
	if cmd.Scale > 1 {
		scale = min(cmd.Scale, 2)
	}
	s.mu.Lock()
	s.viewport = viewport{width: side(cmd.Width), height: side(cmd.Height), scale: scale}
	s.mu.Unlock()
}

// withTab runs fn against the active tab, starting Chrome when needed.
func (r *Runtime) withTab(ctx context.Context, s *sessionState, fn func(*Instance, *tabState) error) error {
	inst, release, err := r.mgr.Acquire(ctx)
	if err != nil {
		return err
	}
	defer release()
	if err := r.ensureContextLocked(ctx, inst, s); err != nil {
		return err
	}
	tab := s.activeTab()
	if tab == nil {
		tab = s.addTab(blankURL)
	}
	return fn(inst, tab)
}

func (r *Runtime) liveNavigateLocked(ctx context.Context, s *sessionState, cmd liveCommand) error {
	switch cmd.Action {
	case "open":
		target, err := addressBarURL(cmd.URL)
		if err != nil {
			return err
		}
		return r.withTab(ctx, s, func(inst *Instance, tab *tabState) error {
			if tab.targetID != "" {
				return r.startNavigation(ctx, inst, tab, target)
			}
			s.mu.Lock()
			tab.url = target
			s.mu.Unlock()
			return r.ensureTabLocked(ctx, inst, s, tab, false)
		})
	case "clear":
		tab := s.activeTab()
		if tab == nil {
			return nil
		}
		if tab.targetID == "" {
			s.mu.Lock()
			tab.url, tab.title, tab.navError = blankURL, "", ""
			s.mu.Unlock()
			return nil
		}
		return r.withTab(ctx, s, func(inst *Instance, tab *tabState) error {
			return r.startNavigation(ctx, inst, tab, blankURL)
		})
	case "back", "forward", "reload":
		return r.withTab(ctx, s, func(inst *Instance, tab *tabState) error {
			if tab.targetID == "" {
				return r.ensureTabLocked(ctx, inst, s, tab, false)
			}
			s.mu.Lock()
			tab.navError = ""
			s.mu.Unlock()
			if cmd.Action == "reload" {
				return inst.Client().notify(ctx, tab.cdpSessionID, "Page.reload", nil)
			}
			hist, err := navigationHistory(ctx, inst.Client(), tab.cdpSessionID)
			if err != nil {
				return err
			}
			next := hist.CurrentIndex - 1
			if cmd.Action == "forward" {
				next = hist.CurrentIndex + 1
			}
			if next < 0 || next >= len(hist.Entries) {
				return nil
			}
			return inst.Client().notify(ctx, tab.cdpSessionID, "Page.navigateToHistoryEntry", map[string]any{"entryId": hist.Entries[next].ID})
		})
	}
	return fmt.Errorf("unsupported navigation %q", cmd.Action)
}

func (r *Runtime) liveTabLocked(ctx context.Context, s *sessionState, cmd liveCommand) error {
	switch cmd.Action {
	case "new":
		target := blankURL
		if cmd.URL != "" {
			var err error
			if target, err = addressBarURL(cmd.URL); err != nil {
				return err
			}
		}
		s.addTab(target)
		return nil
	case "select":
		if tab := s.tab(cmd.TabID); tab != nil {
			s.selectTab(tab.logicalID)
			if tab.targetID != "" {
				return r.withTab(ctx, s, func(inst *Instance, _ *tabState) error {
					return r.selectTabLocked(ctx, inst, s, tab, false)
				})
			}
		}
		return nil
	case "close":
		if tab := s.tab(cmd.TabID); tab != nil {
			inst := s.inst
			if tab.targetID != "" && inst != nil && inst.Alive() {
				r.closeTabLocked(ctx, inst, s, tab)
			} else {
				s.removeTab(tab.logicalID)
			}
		}
		return nil
	}
	return fmt.Errorf("unsupported tab action %q", cmd.Action)
}

// refreshStreamLocked matches the running capture to what its viewers need and
// reports the new state. Callers hold s.cmdMu.
func (r *Runtime) refreshStreamLocked(s *sessionState) {
	defer r.pushState(s)
	ls := s.stream.Load()
	if ls == nil {
		return
	}
	if !ls.wantsPicture(s) {
		ls.setCast(nil)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), liveJobTimeout)
	defer cancel()
	if err := r.startCastLocked(ctx, s, ls); err != nil {
		ls.setCast(nil)
		s.fail(err.Error())
	}
}

func (ls *liveStream) wantsPicture(s *sessionState) bool {
	s.mu.Lock()
	tab := s.tabs[s.activeTabID]
	hasPage := tab != nil && !isBlankURL(tab.url)
	s.mu.Unlock()
	ls.mu.Lock()
	defer ls.mu.Unlock()
	for _, sub := range ls.subs {
		if !sub.desktop {
			return true
		}
	}
	return ls.desktopVisible && hasPage
}

func (r *Runtime) startCastLocked(ctx context.Context, s *sessionState, ls *liveStream) error {
	inst, release, err := r.mgr.Acquire(ctx)
	if err != nil {
		return err
	}
	keep := false
	defer func() {
		if !keep {
			release()
		}
	}()
	if err := r.ensureContextLocked(ctx, inst, s); err != nil {
		return err
	}
	tab := s.activeTab()
	if tab == nil {
		tab = s.addTab(blankURL)
	}
	if err := r.ensureTabLocked(ctx, inst, s, tab, false); err != nil {
		return err
	}
	s.mu.Lock()
	cdpSessionID, vp := tab.cdpSessionID, s.viewport
	s.mu.Unlock()

	ls.mu.Lock()
	current := ls.cast
	ls.mu.Unlock()
	if current != nil && current.inst == inst && current.cdpSessionID == cdpSessionID && current.viewport == vp {
		return nil
	}
	c := inst.Client()
	ls.setCast(nil)
	// A popup shares its opener's window and resizes it, and Chrome ignores a
	// viewport equal to the one it already has, so change it by a pixel first.
	_ = c.Call(ctx, cdpSessionID, "Page.bringToFront", nil, nil)
	nudged := vp
	nudged.height++
	for _, size := range []viewport{nudged, vp} {
		if err := applyViewport(ctx, c, cdpSessionID, size); err != nil {
			return err
		}
	}
	cast := &screencast{inst: inst, cdpSessionID: cdpSessionID, viewport: vp, release: release, ended: make(chan struct{})}
	cast.unsub = c.OnEvent(func(ev Event) {
		if ev.SessionID == cdpSessionID && ev.Method == "Page.screencastFrame" {
			ls.handleFrame(cast, ev)
		}
	})
	keep = true
	if !ls.setCast(cast) {
		return nil
	}
	go r.watchCast(s, ls, cast, tab)
	return c.Call(ctx, cdpSessionID, "Page.startScreencast", map[string]any{
		"format":        "jpeg",
		"quality":       80,
		"maxWidth":      int(float64(vp.width) * vp.scale),
		"maxHeight":     int(float64(vp.height) * vp.scale),
		"everyNthFrame": 1,
	}, nil)
}

// watchCast follows the page's title, which Chrome does not announce, and
// reports a Chrome that quit or crashed while someone was looking at it.
func (r *Runtime) watchCast(s *sessionState, ls *liveStream, cast *screencast, tab *tabState) {
	ticker := time.NewTicker(liveTitleInterval)
	defer ticker.Stop()
	for running := true; running; {
		select {
		case <-cast.ended:
			return
		case <-ticker.C:
			r.refreshHistory(cast.inst, tab)
		case <-cast.inst.Client().Done():
			running = false
		}
	}
	s.cmdMu.Lock()
	defer s.cmdMu.Unlock()
	ls.mu.Lock()
	current := ls.cast == cast
	ls.mu.Unlock()
	if !current {
		return
	}
	ls.setCast(nil)
	s.mu.Lock()
	s.dropTargetsLocked()
	s.inst = nil
	s.mu.Unlock()
	s.fail(pageCrashedText)
	r.pushState(s)
}

func (ls *liveStream) handleFrame(cast *screencast, ev Event) {
	var p struct {
		Data      string `json:"data"`
		SessionID int    `json:"sessionId"`
	}
	if json.Unmarshal(ev.Params, &p) != nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = cast.inst.Client().notify(ctx, cast.cdpSessionID, "Page.screencastFrameAck", map[string]any{"sessionId": p.SessionID})
	}()
	jpeg, err := base64.StdEncoding.DecodeString(p.Data)
	if err != nil || len(jpeg) == 0 || len(jpeg) > browserstream.MaxFrameBytes {
		return
	}
	width, height := parseJPEGDimensions(jpeg)
	if width == 0 || height == 0 {
		return
	}
	ls.mu.Lock()
	defer ls.mu.Unlock()
	if ls.cast != cast {
		return
	}
	ls.seq++
	ls.lastFrame = &browserstream.Frame{
		StreamID: ls.id,
		Sequence: ls.seq,
		Captured: time.Now().UTC(),
		Width:    width,
		Height:   height,
		JPEG:     jpeg,
	}
	for _, sub := range ls.subs {
		deliverLatest(sub.frames, browserstream.Event{Type: "frame", Frame: ls.lastFrame})
	}
}

// deliverLatest never blocks: a viewer that fell behind loses its oldest event.
// Callers hold ls.mu, so there is one sender at a time.
func deliverLatest(ch chan browserstream.Event, ev browserstream.Event) {
	for {
		select {
		case ch <- ev:
			return
		default:
		}
		select {
		case <-ch:
		default:
		}
	}
}

func (ls *liveStream) publish(typ string, payload any) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	ls.mu.Lock()
	defer ls.mu.Unlock()
	for _, sub := range ls.subs {
		deliverLatest(sub.events, browserstream.Event{Type: typ, Payload: raw})
	}
}

func (ls *liveStream) notify(ctx context.Context, method string, params any) error {
	ls.mu.Lock()
	cast := ls.cast
	ls.mu.Unlock()
	if cast == nil {
		return nil
	}
	return cast.inst.Client().notify(ctx, cast.cdpSessionID, method, params)
}

func (r *Runtime) pushActivity(s *sessionState, action, phase, commandID string) {
	if ls := s.stream.Load(); ls != nil {
		ls.publish("activity", map[string]string{"action": action, "phase": phase, "commandId": commandID})
	}
}

// pushState publishes under s.mu so viewers receive states in order.
func (r *Runtime) pushState(s *sessionState) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ls := s.stream.Load()
	if ls == nil {
		return
	}
	state := liveStatePayload{
		ActiveTabID: s.activeTabID,
		Tabs:        make([]liveTabView, 0, len(s.tabOrder)),
		Dialog:      s.dialog,
		Error:       s.launchError,
		Width:       s.viewport.width,
		Height:      s.viewport.height,
	}
	for _, id := range s.tabOrder {
		tab := s.tabs[id]
		state.Tabs = append(state.Tabs, liveTabView{ID: id, Title: tab.title, URL: tab.url, Active: id == s.activeTabID})
	}
	if tab := s.tabs[s.activeTabID]; tab != nil {
		state.URL = tab.url
		state.Title = tab.title
		state.Loading = tab.loading
		state.CanGoBack = tab.canGoBack
		state.CanGoForward = tab.canGoForward
		if tab.navError != "" {
			state.Error = tab.navError
		}
	}
	ls.publish("state", state)
}

func parseJPEGDimensions(data []byte) (uint16, uint16) {
	if len(data) < 4 || data[0] != 0xff || data[1] != 0xd8 {
		return 0, 0
	}
	offset := 2
	for offset+9 < len(data) {
		if data[offset] != 0xff {
			offset++
			continue
		}
		marker := data[offset+1]
		if marker == 0xd9 || marker == 0xda {
			break
		}
		if offset+4 > len(data) {
			break
		}
		segLen := int(data[offset+2])<<8 | int(data[offset+3])
		if segLen < 2 || offset+2+segLen > len(data) {
			break
		}
		// SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
		if (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
			(marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf) {
			if offset+9 <= len(data) {
				h := uint16(data[offset+5])<<8 | uint16(data[offset+6])
				w := uint16(data[offset+7])<<8 | uint16(data[offset+8])
				return w, h
			}
		}
		offset += 2 + segLen
	}
	return 0, 0
}
