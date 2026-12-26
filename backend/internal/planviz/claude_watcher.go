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
	root             string
	enabled          bool
	debounce         time.Duration
	rescan           time.Duration
	idleTimeout      time.Duration
	idlePollInterval time.Duration
	now              func() time.Time
	onChange         func(planIDs []string)

	mu           sync.Mutex
	scanMu       sync.Mutex
	running      bool
	streams      int
	lastAccess   time.Time
	stopCh       chan struct{}
	doneCh       chan struct{}
	plans        map[string]PlanDetail
	tracker      map[string]*taskStatusRecord
	scanCache    *claudeScanCache
	watchedDirs  map[string]struct{}
	scannedOnce  bool
	includeOlder bool

	taskListsMu sync.Mutex
	taskLists   map[string]cachedTaskList
}

type cachedTaskList struct {
	newest  time.Time
	entries int
	detail  PlanDetail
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
		scanCache:   newClaudeScanCache(),
		taskLists:   map[string]cachedTaskList{},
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

// WatchedPaths returns a snapshot of the directories currently registered with fsnotify.
func (w *ClaudeWatcher) WatchedPaths() map[string]bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	out := make(map[string]bool, len(w.watchedDirs))
	for p := range w.watchedDirs {
		out[p] = true
	}
	return out
}

// AcquireStream marks an active SSE stream subscriber and starts the watcher if needed.
func (w *ClaudeWatcher) AcquireStream() {
	if !w.enabled {
		return
	}
	w.mu.Lock()
	w.streams++
	w.lastAccess = w.now()
	wasRunning := w.running
	ready := w.startLocked()
	w.mu.Unlock()
	if ready != nil {
		<-ready
	}
	if !wasRunning {
		w.rescanOnce()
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

// taskList reads one task list from disk, whether or not the watcher runs, and again only when its folder changed.
func (w *ClaudeWatcher) taskList(id string, now time.Time) (PlanDetail, bool) {
	dir := filepath.Join(w.root, "tasks", id)
	if !w.enabled || !isDirNonSymlink(dir) {
		return PlanDetail{}, false
	}
	newest, entries, ok := newestTaskJSONModTime(dir)
	if !ok {
		return PlanDetail{}, false
	}
	w.taskListsMu.Lock()
	cached, hit := w.taskLists[id]
	w.taskListsMu.Unlock()
	if hit && cached.newest.Equal(newest) && cached.entries == entries {
		return cached.detail, true
	}
	budget := MaxClaudeFilesPerScan
	detail, ok := buildClaudeTaskPlan(id, dir, "", now, &budget, nil, nil, nil, true)
	if !ok || detail.Total == 0 {
		return PlanDetail{}, false
	}
	w.taskListsMu.Lock()
	w.taskLists[id] = cachedTaskList{newest: newest, entries: entries, detail: detail}
	w.taskListsMu.Unlock()
	return detail, true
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
	wasRunning := w.running
	needScan := !w.scannedOnce || !wasRunning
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

func cloneTaskTracker(src map[string]*taskStatusRecord) map[string]*taskStatusRecord {
	cp := make(map[string]*taskStatusRecord, len(src))
	for k, v := range src {
		if v == nil {
			continue
		}
		rec := *v
		if v.startedAt != nil {
			t := *v.startedAt
			rec.startedAt = &t
		}
		if v.endedAt != nil {
			t := *v.endedAt
			rec.endedAt = &t
		}
		cp[k] = &rec
	}
	return cp
}

func (w *ClaudeWatcher) rescanOnce() []string {
	// Serialize rescans separately from w.mu so List/Get/Running never block on disk I/O.
	w.scanMu.Lock()
	defer w.scanMu.Unlock()

	w.mu.Lock()
	first := !w.scannedOnce
	now := w.now()
	includeOlder := w.includeOlder
	trackerCopy := cloneTaskTracker(w.tracker)
	w.mu.Unlock()

	next, activeTaskDirs := scanClaudeRootWithActiveDirs(w.root, now, trackerCopy, w.scanCache, first, includeOlder)

	// Prune task status records whose task list no longer exists in the scan.
	liveSessions := make(map[string]struct{})
	for id := range next {
		if sid, ok := strings.CutPrefix(id, claudeTasksPrefix); ok {
			liveSessions[sid] = struct{}{}
		}
	}
	for key := range trackerCopy {
		if sid, _, ok := strings.Cut(key, "/"); ok {
			if _, alive := liveSessions[sanitizePlanSegment(sid)]; !alive {
				delete(trackerCopy, key)
			}
		}
	}

	w.mu.Lock()
	changed := diffPlanMaps(w.plans, next)
	w.plans = next
	w.tracker = trackerCopy
	w.scannedOnce = true
	cb := w.onChange
	w.mu.Unlock()

	if !first && len(changed) > 0 && cb != nil {
		cb(changed)
	}
	return activeTaskDirs
}

func (w *ClaudeWatcher) loop(stopCh, doneCh, readyCh chan struct{}) {
	defer close(doneCh)

	w.mu.Lock()
	w.watchedDirs = nil
	w.mu.Unlock()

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
		case ev, ok := <-fsEvents:
			if !ok {
				fsEvents = nil
				continue
			}
			if !w.isRelevantEventPath(ev.Name) {
				continue
			}
			resetDebounce()
		case _, ok := <-fsErrors:
			if !ok {
				fsErrors = nil
			}
		case <-debounceCh:
			debounceCh = nil
			activeDirs := w.rescanOnce()
			if fsw != nil {
				w.syncWatchesWithDirs(fsw, activeDirs)
			}
		case <-rescanTicker.C:
			activeDirs := w.rescanOnce()
			if fsw != nil {
				w.syncWatchesWithDirs(fsw, activeDirs)
			}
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

func (w *ClaudeWatcher) isRelevantEventPath(p string) bool {
	if p == "" {
		return false
	}
	rel, err := filepath.Rel(w.root, filepath.Clean(p))
	if err != nil {
		return false
	}
	rel = filepath.ToSlash(rel)
	return rel == "plans" || strings.HasPrefix(rel, "plans/") || rel == "tasks" || strings.HasPrefix(rel, "tasks/")
}

func (w *ClaudeWatcher) syncWatches(fsw *fsnotify.Watcher) {
	w.syncWatchesWithDirs(fsw, nil)
}

func (w *ClaudeWatcher) syncWatchesWithDirs(fsw *fsnotify.Watcher, scannedActiveTaskDirs []string) {
	now := w.now()
	desired := map[string]struct{}{}
	addIfDir := func(p string) {
		if isDirNonSymlink(p) {
			desired[p] = struct{}{}
		}
	}
	addIfDir(w.root)
	addIfDir(filepath.Join(w.root, "plans"))
	tasksDir := filepath.Join(w.root, "tasks")
	if isDirNonSymlink(tasksDir) {
		desired[tasksDir] = struct{}{}
		if scannedActiveTaskDirs != nil {
			for _, sub := range scannedActiveTaskDirs {
				desired[sub] = struct{}{}
			}
		} else if entries, err := os.ReadDir(tasksDir); err == nil {
			for _, e := range entries {
				sub := filepath.Join(tasksDir, e.Name())
				if !isDirNonSymlink(sub) {
					continue
				}
				// Watch only task directories that pass the 24-hour active filter
				// (or brand-new empty directories created within 24 hours).
				if newest, _, hasJSON := newestTaskJSONModTime(sub); hasJSON {
					if now.Sub(newest) <= ClaudeActiveWindow {
						desired[sub] = struct{}{}
					}
					continue
				}
				if info, err := os.Lstat(sub); err == nil && now.Sub(info.ModTime().UTC()) <= ClaudeActiveWindow {
					desired[sub] = struct{}{}
				}
			}
		}
	}

	w.mu.Lock()
	prev := w.watchedDirs
	w.mu.Unlock()

	nextWatched := make(map[string]struct{}, len(desired))
	for dir := range desired {
		if _, already := prev[dir]; already {
			nextWatched[dir] = struct{}{}
			continue
		}
		if err := fsw.Add(dir); err == nil {
			nextWatched[dir] = struct{}{}
		}
	}
	for dir := range prev {
		if _, keep := desired[dir]; !keep {
			_ = fsw.Remove(dir)
		}
	}

	w.mu.Lock()
	w.watchedDirs = nextWatched
	w.mu.Unlock()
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
		a.GraphNote != b.GraphNote {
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
