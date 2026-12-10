package planviz

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"
)

const (
	defaultClaudeDebounce    = 300 * time.Millisecond
	defaultClaudeRescan      = 60 * time.Second
	defaultClaudeIdleTimeout = 5 * time.Minute
)

// ClaudeWatcher lazily watches a Claude Code root directory (read-only) with
// fsnotify + 300 ms debounce + 60 s safety rescan, stopping after idleTimeout
// once all SSE streams close.
type ClaudeWatcher struct {
	root        string
	enabled     bool
	debounce         time.Duration
	rescan           time.Duration
	idleTimeout      time.Duration
	idlePollInterval time.Duration
	now         func() time.Time
	onChange    func(planIDs []string)

	mu          sync.Mutex
	running     bool
	streams     int
	lastAccess  time.Time
	stopCh      chan struct{}
	doneCh      chan struct{}
	plans        map[string]PlanDetail
	tracker      map[string]*taskStatusRecord
	scannedOnce  bool
	includeOlder bool
}

// ClaudeWatcherOption customizes timings for tests.
type ClaudeWatcherOption func(*ClaudeWatcher)

// WithClaudeClock overrides the clock used by ClaudeWatcher.
func WithClaudeClock(now func() time.Time) ClaudeWatcherOption {
	return func(w *ClaudeWatcher) {
		if now != nil {
			w.now = now
		}
	}
}

// WithClaudeTimings overrides debounce, safety rescan, and idle stop durations.
func WithClaudeTimings(debounce, rescan, idle time.Duration) ClaudeWatcherOption {
	return func(w *ClaudeWatcher) {
		if debounce > 0 {
			w.debounce = debounce
		}
		if rescan > 0 {
			w.rescan = rescan
		}
		if idle > 0 {
			w.idleTimeout = idle
		}
	}
}

// NewClaudeWatcher constructs an idle (not yet started) watcher for root.
func NewClaudeWatcher(root string, enabled bool, onChange func(planIDs []string), opts ...ClaudeWatcherOption) *ClaudeWatcher {
	w := &ClaudeWatcher{
		root:        root,
		enabled:     enabled && root != "",
		debounce:    defaultClaudeDebounce,
		rescan:      defaultClaudeRescan,
		idleTimeout: defaultClaudeIdleTimeout,
		now:         func() time.Time { return time.Now().UTC() },
		onChange:    onChange,
		plans:       map[string]PlanDetail{},
		tracker:     map[string]*taskStatusRecord{},
	}
	for _, opt := range opts {
		if opt != nil {
			opt(w)
		}
	}
	return w
}

// Running reports whether the background watcher goroutine is currently active.
func (w *ClaudeWatcher) Running() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.running
}

// AcquireStream marks an active SSE stream subscriber and starts the watcher if needed.
func (w *ClaudeWatcher) AcquireStream() {
	if !w.enabled {
		return
	}
	w.mu.Lock()
	w.streams++
	w.lastAccess = w.now()
	ready := w.startLocked()
	w.mu.Unlock()
	if ready != nil {
		<-ready
	}
}

// ReleaseStream decrements the active SSE stream subscriber count.
func (w *ClaudeWatcher) ReleaseStream() {
	if !w.enabled {
		return
	}
	w.mu.Lock()
	if w.streams > 0 {
		w.streams--
	}
	w.lastAccess = w.now()
	w.mu.Unlock()
}

// List returns cached Claude Code plans (starting the watcher on first request).
// When includeOlder is false, plans older than 24 hours are excluded.
func (w *ClaudeWatcher) List(includeOlder bool) []PlanSummary {
	if !w.enabled {
		return nil
	}
	w.ensureStartedAndScanned(includeOlder)

	w.mu.Lock()
	defer w.mu.Unlock()
	w.lastAccess = w.now()

	out := make([]PlanSummary, 0, len(w.plans))
	for _, detail := range w.plans {
		if detail.Older && !includeOlder {
			continue
		}
		out = append(out, detail.PlanSummary)
	}
	slices.SortFunc(out, func(a, b PlanSummary) int {
		var ta, tb time.Time
		if a.UpdatedAt != nil {
			ta = *a.UpdatedAt
		}
		if b.UpdatedAt != nil {
			tb = *b.UpdatedAt
		}
		if !ta.Equal(tb) {
			if ta.After(tb) {
				return -1
			}
			return 1
		}
		return strings.Compare(a.ID, b.ID)
	})
	return out
}

// Get returns one cached Claude Code plan by ID (starting the watcher on first request).
func (w *ClaudeWatcher) Get(planID string) (PlanDetail, bool) {
	if !w.enabled {
		return PlanDetail{}, false
	}
	w.ensureStartedAndScanned(false)

	w.mu.Lock()
	defer w.mu.Unlock()
	w.lastAccess = w.now()
	d, ok := w.plans[planID]
	return d, ok
}

// Stop shuts down the background watcher goroutine and waits for it to exit.
func (w *ClaudeWatcher) Stop() {
	w.mu.Lock()
	if !w.running {
		w.mu.Unlock()
		return
	}
	stopCh := w.stopCh
	doneCh := w.doneCh
	w.running = false
	w.mu.Unlock()

	close(stopCh)
	<-doneCh
}

func (w *ClaudeWatcher) ensureStartedAndScanned(wantOlder bool) {
	w.mu.Lock()
	w.lastAccess = w.now()
	needScan := !w.scannedOnce
	if wantOlder && !w.includeOlder {
		w.includeOlder = true
		needScan = true
	}
	ready := w.startLocked()
	w.mu.Unlock()

	if ready != nil {
		<-ready
	}
	if needScan {
		w.rescanOnce()
	}
}

func (w *ClaudeWatcher) startLocked() <-chan struct{} {
	if w.running || !w.enabled {
		return nil
	}
	w.running = true
	w.stopCh = make(chan struct{})
	w.doneCh = make(chan struct{})
	readyCh := make(chan struct{})
	stopCh := w.stopCh
	doneCh := w.doneCh
	go w.loop(stopCh, doneCh, readyCh)
	return readyCh
}

func (w *ClaudeWatcher) rescanOnce() {
	w.mu.Lock()
	first := !w.scannedOnce
	now := w.now()
	includeOlder := w.includeOlder
	next := ScanClaudeRoot(w.root, now, w.tracker, first, includeOlder)
	changed := diffPlanMaps(w.plans, next)
	w.plans = next
	w.scannedOnce = true
	cb := w.onChange
	w.mu.Unlock()

	if !first && len(changed) > 0 && cb != nil {
		cb(changed)
	}
}

func (w *ClaudeWatcher) loop(stopCh, doneCh, readyCh chan struct{}) {
	defer close(doneCh)

	fsw, err := fsnotify.NewWatcher()
	if err == nil {
		defer func() { _ = fsw.Close() }()
		w.syncWatches(fsw)
	}
	close(readyCh)

	rescanTicker := time.NewTicker(w.rescan)
	defer rescanTicker.Stop()

	idleInterval := w.idlePollInterval
	if idleInterval <= 0 {
		idleInterval = w.idleTimeout / 4
		if idleInterval < 20*time.Millisecond {
			idleInterval = 20 * time.Millisecond
		}
	}
	idleTicker := time.NewTicker(idleInterval)
	defer idleTicker.Stop()

	var debounceTimer *time.Timer
	var debounceCh <-chan time.Time
	resetDebounce := func() {
		if debounceTimer == nil {
			debounceTimer = time.NewTimer(w.debounce)
			debounceCh = debounceTimer.C
			return
		}
		if !debounceTimer.Stop() {
			select {
			case <-debounceTimer.C:
			default:
			}
		}
		debounceTimer.Reset(w.debounce)
		debounceCh = debounceTimer.C
	}
	defer func() {
		if debounceTimer != nil {
			debounceTimer.Stop()
		}
	}()

	var fsEvents <-chan fsnotify.Event
	var fsErrors <-chan error
	if fsw != nil {
		fsEvents = fsw.Events
		fsErrors = fsw.Errors
	}

	for {
		select {
		case <-stopCh:
			return
		case _, ok := <-fsEvents:
			if !ok {
				fsEvents = nil
				continue
			}
			resetDebounce()
		case _, ok := <-fsErrors:
			if !ok {
				fsErrors = nil
			}
		case <-debounceCh:
			debounceCh = nil
			if fsw != nil {
				w.syncWatches(fsw)
			}
			w.rescanOnce()
		case <-rescanTicker.C:
			if fsw != nil {
				w.syncWatches(fsw)
			}
			w.rescanOnce()
		case <-idleTicker.C:
			w.mu.Lock()
			idle := w.streams == 0 && w.now().Sub(w.lastAccess) >= w.idleTimeout
			if idle {
				w.running = false
				w.mu.Unlock()
				return
			}
			w.mu.Unlock()
		}
	}
}

func (w *ClaudeWatcher) syncWatches(fsw *fsnotify.Watcher) {
	addDir := func(p string) {
		if isDirNonSymlink(p) {
			_ = fsw.Add(p)
		}
	}
	addDir(w.root)
	addDir(filepath.Join(w.root, "plans"))
	tasksDir := filepath.Join(w.root, "tasks")
	if isDirNonSymlink(tasksDir) {
		_ = fsw.Add(tasksDir)
		if entries, err := os.ReadDir(tasksDir); err == nil {
			for _, e := range entries {
				sub := filepath.Join(tasksDir, e.Name())
				addDir(sub)
			}
		}
	}
}

func diffPlanMaps(prev, next map[string]PlanDetail) []string {
	var changed []string
	for id, n := range next {
		p, ok := prev[id]
		if !ok || !planDetailEquivalent(p, n) {
			changed = append(changed, id)
		}
	}
	for id := range prev {
		if _, ok := next[id]; !ok {
			changed = append(changed, id)
		}
	}
	slices.Sort(changed)
	return changed
}

func planDetailEquivalent(a, b PlanDetail) bool {
	if a.Title != b.Title || a.State != b.State || a.Done != b.Done || a.Total != b.Total ||
		a.Current != b.Current || a.ReadError != b.ReadError || a.Older != b.Older ||
		a.CycleDetected != b.CycleDetected || a.GraphNote != b.GraphNote {
		return false
	}
	if (a.UpdatedAt == nil) != (b.UpdatedAt == nil) {
		return false
	}
	if a.UpdatedAt != nil && !a.UpdatedAt.Equal(*b.UpdatedAt) {
		return false
	}
	if len(a.Steps) != len(b.Steps) || len(a.Stages) != len(b.Stages) || len(a.Edges) != len(b.Edges) {
		return false
	}
	for i := range a.Steps {
		if a.Steps[i].Text != b.Steps[i].Text || a.Steps[i].Status != b.Steps[i].Status || a.Steps[i].ActiveForm != b.Steps[i].ActiveForm {
			return false
		}
	}
	return true
}
