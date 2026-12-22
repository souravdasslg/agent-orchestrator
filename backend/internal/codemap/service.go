// Fork addition (Map): codemap service coordinating per-checkout stores, builds,
// live refresh watchers, query read models, and SSE event broadcasts.
package codemap

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// CheckoutResolver resolves a project's default checkout path and optional session worktree path.
type CheckoutResolver interface {
	ResolveCheckout(ctx context.Context, projectID, checkout string) (checkoutPath string, projectName string, err error)
}

// OverviewGroup is one block rendered inside a layer band on the Overview screen.
type OverviewGroup struct {
	ID           string          `json:"id"`
	Label        string          `json:"label"`
	DirPath      string          `json:"dirPath,omitempty"`
	Layer        string          `json:"layer"`
	Lines        int             `json:"lines"`
	Files        int             `json:"files"`
	Packages     int             `json:"packages"`
	RuleGlob     string          `json:"ruleGlob"`
	RuleOrigin   LayerRuleOrigin `json:"ruleOrigin"`
	Subtitle     string          `json:"subtitle,omitempty"`
	Refreshing   bool            `json:"refreshing,omitempty"`
	ChangedFiles int             `json:"changedFiles,omitempty"`
}

// UnreadFolder summarizes a folder containing files in a language the map does not parse yet.
type UnreadFolder struct {
	Path     string `json:"path"`
	Language string `json:"language"`
	Files    int    `json:"files"`
	Lines    int    `json:"lines"`
}

// OutsideNode summarizes an external system connected to the codebase.
type OutsideNode struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Detail    string   `json:"detail"`
	FromGroup []string `json:"fromGroups"`
}

// LanguageCount summarizes parsed files, packages, and internal imports for one language in the checkout.
type LanguageCount struct {
	Language string `json:"language"`
	Files    int    `json:"files"`
	Packages int    `json:"packages"`
	Imports  int    `json:"imports"`
}

// OverviewResponse is returned by GET /api/v1/projects/{id}/codemap.
type OverviewResponse struct {
	ProjectID       string          `json:"projectId"`
	ProjectName     string          `json:"projectName"`
	Checkout        string          `json:"checkout"`
	Branch          string          `json:"branch"`
	Commit          string          `json:"commit"`
	Status          string          `json:"status"` // "building", "refreshing", "ready", "error"
	Error           string          `json:"error,omitempty"`
	Progress        *BuildProgress  `json:"progress,omitempty"`
	BuiltAt         string          `json:"builtAt,omitempty"`
	GoPackages      int             `json:"goPackages"`
	TSFiles         int             `json:"tsFiles"`
	GoImports       int             `json:"goImports"`
	TotalImports    int             `json:"totalImports"`
	LanguageCounts  []LanguageCount `json:"languageCounts"`
	RoutesCount     int             `json:"routesCount"`
	TablesCount     int             `json:"tablesCount"`
	GroupedByFolder bool            `json:"groupedByFolder"`
	Layers          []LayerDef      `json:"layers"`
	Groups          []OverviewGroup `json:"groups"`
	Rollups         []RollupRecord  `json:"rollups"`
	LayerRollups    []RollupRecord  `json:"layerRollups"`
	Outside         []OutsideNode   `json:"outside"`
	UnreadFolders   []UnreadFolder  `json:"unreadFolders"`
	Rules           []LayerRule     `json:"rules"`
}

// PackageSummary is one package block inside a drilled-down group (Map-Packages).
type PackageSummary struct {
	ID         string        `json:"id"`
	Name       string        `json:"name"`
	Pkg        string        `json:"pkg"`
	DirPath    string        `json:"dirPath,omitempty"`
	Lines      int           `json:"lines"`
	Files      int           `json:"files"`
	FileList   []FileSummary `json:"fileList"`
	Imports    []string      `json:"imports"`
	ImportedBy []string      `json:"importedBy"`
	Upward     []string      `json:"upward"`
}

// FileSummary lists one file inside a package inspector.
type FileSummary struct {
	Path  string `json:"path"`
	Name  string `json:"name"`
	Lines int    `json:"lines"`
}

// GroupPackagesResponse is returned by GET /api/v1/projects/{id}/codemap/groups/{group}.
type GroupPackagesResponse struct {
	GroupID    string           `json:"groupId"`
	Layer      string           `json:"layer"`
	RuleGlob   string           `json:"ruleGlob"`
	Packages   []PackageSummary `json:"packages"`
	Above      []string         `json:"above"`
	Below      []string         `json:"below"`
	UpwardList []EvidenceRecord `json:"upwardEvidence"`
}

// FocusNeighbor is a caller or callee of the focused node.
type FocusNeighbor struct {
	NodeID    string           `json:"nodeId"`
	Name      string           `json:"name"`
	Path      string           `json:"path"`
	Line      int              `json:"line"`
	Layer     string           `json:"layer"`
	GroupID   string           `json:"groupId"`
	Pkg       string           `json:"pkg"`
	Kind      EdgeKind         `json:"kind"`
	Precision Precision        `json:"precision"`
	Evidence  []EvidenceRecord `json:"evidence"`
}

// FocusSnippetLine is one line of source shown in the Focus inspector.
type FocusSnippetLine struct {
	Line      int    `json:"line"`
	Text      string `json:"text"`
	Highlight bool   `json:"highlight,omitempty"`
}

// NodeFocusResponse is returned by GET /api/v1/projects/{id}/codemap/nodes/{node}.
type NodeFocusResponse struct {
	Node    NodeRecord         `json:"node"`
	Lines   int                `json:"lines"`
	Callers []FocusNeighbor    `json:"callers"`
	Calls   []FocusNeighbor    `json:"calls"`
	Writes  []DataQuerySummary `json:"writes"`
	Reads   []DataQuerySummary `json:"reads"`
	Snippet []FocusSnippetLine `json:"snippet"`
}

// DataQuerySummary describes one sqlc query and its store caller.
type DataQuerySummary struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Verb        string `json:"verb"`
	IsWrite     bool   `json:"isWrite"`
	Table       string `json:"table"`
	FilePath    string `json:"filePath"`
	Line        int    `json:"line"`
	StoreCaller string `json:"storeCaller,omitempty"`
	StoreFile   string `json:"storeFile,omitempty"`
	StoreLine   int    `json:"storeLine,omitempty"`
}

// DataTableSummary describes one SQL table with its columns, queries, and reaching routes.
type DataTableSummary struct {
	ID           string             `json:"id"`
	Name         string             `json:"name"`
	FilePath     string             `json:"filePath"`
	Line         int                `json:"line"`
	Columns      []string           `json:"columns"`
	AddedColumns int                `json:"addedColumns"`
	ReadCount    int                `json:"readCount"`
	WriteCount   int                `json:"writeCount"`
	Queries      []DataQuerySummary `json:"queries"`
	Routes       []string           `json:"routes"`
}

// DataViewResponse is returned by GET /api/v1/projects/{id}/codemap/data.
type DataViewResponse struct {
	Tables []DataTableSummary `json:"tables"`
}

const defaultBuildTimeout = 10 * time.Minute

var errServiceClosed = fmt.Errorf("codemap service closed")

type checkoutEntry struct {
	mu             sync.Mutex
	workMu         sync.Mutex // serializes store-mutating builds, refreshes, rule updates, and rebuilds
	wg             sync.WaitGroup
	projectID      string
	checkoutPath   string
	store          *Store
	status         string // "building", "refreshing", "ready", "error"
	lastErr        string
	progress       *BuildProgress
	changedGroups  map[string]int
	cancelWatch    context.CancelFunc
	workCtx        context.Context
	cancelWork     context.CancelFunc
	watchStarted   bool
	pendingRefresh bool
	closed         bool
	buildDone      chan struct{}
}

// Service owns all codemap checkout stores, background watchers, and the live event hub.
type Service struct {
	dataDir  string
	resolver CheckoutResolver
	hub      *Hub
	debounce time.Duration

	mu       sync.Mutex
	entries  map[string]*checkoutEntry
	closed   bool
	rawStore any
}

// Option configures a codemap Service.
type Option func(*Service)

// WithDebounce overrides the watcher debounce window (primarily for fast tests).
func WithDebounce(d time.Duration) Option {
	return func(s *Service) { s.debounce = d }
}

// NewService constructs a codemap Service storing indices under <dataDir>/codemap/.
func NewService(dataDir string, resolver CheckoutResolver, opts ...Option) *Service {
	s := &Service{
		dataDir:  dataDir,
		resolver: resolver,
		hub:      NewHub(),
		debounce: DefaultWatchDebounce,
		entries:  map[string]*checkoutEntry{},
	}
	for _, opt := range opts {
		opt(s)
	}
	return s
}

// Hub returns the live SSE event hub.
func (s *Service) Hub() *Hub { return s.hub }

// Subscribe registers an SSE subscriber for projectID.
func (s *Service) Subscribe(projectID string) (<-chan Event, func()) {
	return s.hub.Subscribe(projectID)
}

// Close stops all active checkout watchers and closes open SQLite stores.
func (s *Service) Close() error {
	s.mu.Lock()
	s.closed = true
	entries := make([]*checkoutEntry, 0, len(s.entries))
	for _, e := range s.entries {
		entries = append(entries, e)
	}
	s.entries = map[string]*checkoutEntry{}
	s.mu.Unlock()

	var firstErr error
	for _, e := range entries {
		e.mu.Lock()
		e.closed = true
		if e.cancelWatch != nil {
			e.cancelWatch()
			e.cancelWatch = nil
		}
		if e.cancelWork != nil {
			e.cancelWork()
			e.cancelWork = nil
		}
		e.mu.Unlock()

		// Wait for any in-flight reads, builds, rebuilds, updates, or incremental refreshes before closing SQLite.
		e.wg.Wait()
		e.workMu.Lock()
		e.mu.Lock()
		if e.store != nil {
			if err := e.store.Close(); err != nil && firstErr == nil {
				firstErr = err
			}
			e.store = nil
		}
		e.mu.Unlock()
		e.workMu.Unlock()
	}
	return firstErr
}

func (s *Service) acquireEntry(ctx context.Context, projectID, checkout string, ensureBuilt bool) (*checkoutEntry, *Store, string, func(), error) {
	if s.resolver == nil {
		return nil, nil, "", nil, fmt.Errorf("codemap checkout resolver not configured")
	}
	checkoutPath, projectName, err := s.resolver.ResolveCheckout(ctx, projectID, checkout)
	if err != nil {
		return nil, nil, "", nil, err
	}
	key := projectID + "|" + filepath.Clean(checkoutPath)

	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil, nil, "", nil, errServiceClosed
	}
	entry, ok := s.entries[key]
	if !ok {
		st, openErr := OpenStore(s.dataDir, projectID, checkoutPath)
		if openErr != nil {
			s.mu.Unlock()
			return nil, nil, "", nil, openErr
		}
		workCtx, cancelWork := context.WithCancel(context.Background())
		entry = &checkoutEntry{
			projectID:     projectID,
			checkoutPath:  checkoutPath,
			store:         st,
			status:        "idle",
			changedGroups: map[string]int{},
			workCtx:       workCtx,
			cancelWork:    cancelWork,
		}
		// If already built on disk, mark ready immediately.
		if _, hasBuilt, _ := st.GetMeta(ctx, "built_at"); hasBuilt {
			entry.status = "ready"
		}
		s.entries[key] = entry
	}
	entry.mu.Lock()
	if entry.closed || entry.store == nil {
		entry.mu.Unlock()
		s.mu.Unlock()
		return nil, nil, "", nil, errServiceClosed
	}
	entry.wg.Add(1)
	st := entry.store
	entry.mu.Unlock()
	s.mu.Unlock()

	release := func() { entry.wg.Done() }
	if ensureBuilt {
		if err := s.ensureBuiltAndWatching(ctx, entry); err != nil {
			release()
			return nil, nil, "", nil, err
		}
	}
	return entry, st, projectName, release, nil
}

func (s *Service) ensureBuiltAndWatching(ctx context.Context, entry *checkoutEntry) error {
	entry.mu.Lock()
	if entry.closed {
		entry.mu.Unlock()
		return errServiceClosed
	}
	needBuild := entry.status == "idle" || entry.status == "error"
	needWatch := !entry.watchStarted
	var waitCh chan struct{}
	if needBuild {
		entry.status = "building"
		entry.lastErr = ""
		waitCh = make(chan struct{})
		entry.buildDone = waitCh
		entry.wg.Add(1)
		workCtx := entry.workCtx
		go func() {
			defer entry.wg.Done()
			entry.workMu.Lock()
			defer entry.workMu.Unlock()
			buildCtx, cancel := context.WithTimeout(workCtx, defaultBuildTimeout)
			defer cancel()
			s.runFullBuild(buildCtx, entry, waitCh)
		}()
	} else if entry.status == "building" && entry.buildDone != nil {
		waitCh = entry.buildDone
	}
	if needWatch {
		entry.watchStarted = true
		watchCtx, cancel := context.WithCancel(entry.workCtx)
		entry.cancelWatch = cancel
		_ = StartCheckoutWatcher(watchCtx, entry.checkoutPath, s.debounce, func(wctx context.Context) {
			s.runIncrementalRefresh(wctx, entry)
		})
	}
	entry.mu.Unlock()

	if waitCh != nil {
		select {
		case <-waitCh:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}

func (s *Service) runFullBuild(ctx context.Context, entry *checkoutEntry, doneCh chan struct{}) {
	defer close(doneCh)
	entry.mu.Lock()
	closed := entry.closed || entry.store == nil
	st := entry.store
	entry.mu.Unlock()
	if closed {
		return
	}
	_, err := BuildFull(ctx, st, entry.checkoutPath, func(p BuildProgress) {
		entry.mu.Lock()
		entry.progress = &p
		entry.mu.Unlock()
		s.hub.Publish(Event{
			Kind:      "progress",
			ProjectID: entry.projectID,
			Checkout:  entry.checkoutPath,
			Phase:     p.Phase,
			Done:      p.Done,
			Total:     p.Total,
		})
	})

	if err != nil {
		entry.mu.Lock()
		entry.status = "error"
		entry.lastErr = err.Error()
		entry.mu.Unlock()
		s.hub.Publish(Event{
			Kind:      "error",
			ProjectID: entry.projectID,
			Checkout:  entry.checkoutPath,
			Error:     err.Error(),
		})
		return
	}

	builtAt, _, _ := st.GetMeta(ctx, "built_at")
	entry.mu.Lock()
	entry.status = "ready"
	entry.progress = nil
	entry.changedGroups = map[string]int{}
	followUp := entry.takePendingRefreshLocked()
	entry.mu.Unlock()

	s.hub.Publish(Event{
		Kind:      "updated",
		ProjectID: entry.projectID,
		Checkout:  entry.checkoutPath,
		BuiltAt:   builtAt,
	})
	if followUp {
		s.startFollowUp(entry)
	}
}

// takePendingRefreshLocked consumes a queued refresh and holds entry.wg for startFollowUp.
func (e *checkoutEntry) takePendingRefreshLocked() bool {
	if !e.pendingRefresh || e.closed {
		return false
	}
	e.pendingRefresh = false
	e.wg.Add(1)
	return true
}

func (s *Service) startFollowUp(entry *checkoutEntry) {
	go func() {
		defer entry.wg.Done()
		s.runIncrementalRefresh(entry.workCtx, entry)
	}()
}

func (s *Service) runIncrementalRefresh(ctx context.Context, entry *checkoutEntry) {
	entry.mu.Lock()
	if entry.closed {
		entry.mu.Unlock()
		return
	}
	if entry.status == "building" || entry.status == "refreshing" {
		entry.pendingRefresh = true
		entry.mu.Unlock()
		return
	}
	entry.status = "refreshing"
	entry.pendingRefresh = false
	entry.wg.Add(1)
	st := entry.store
	entry.mu.Unlock()
	defer entry.wg.Done()

	entry.workMu.Lock()
	defer entry.workMu.Unlock()
	entry.mu.Lock()
	if entry.closed || st == nil {
		entry.status = "ready"
		entry.mu.Unlock()
		return
	}
	entry.mu.Unlock()

	res, err := RefreshIncremental(ctx, st, entry.checkoutPath, func(changed int, groups []string) {
		entry.mu.Lock()
		entry.changedGroups = map[string]int{}
		for _, g := range groups {
			entry.changedGroups[g] = changed
		}
		entry.mu.Unlock()
		s.hub.Publish(Event{
			Kind:          "refreshing",
			ProjectID:     entry.projectID,
			Checkout:      entry.checkoutPath,
			ChangedFiles:  changed,
			ChangedGroups: groups,
		})
	})

	var builtAt string
	if err == nil && res.ChangedFiles > 0 {
		builtAt, _, _ = st.GetMeta(ctx, "built_at")
	}
	entry.mu.Lock()
	entry.changedGroups = map[string]int{}
	entry.status = "ready"
	if err != nil {
		entry.lastErr = err.Error()
	}
	followUp := entry.takePendingRefreshLocked()
	entry.mu.Unlock()

	if err != nil {
		s.hub.Publish(Event{Kind: "error", ProjectID: entry.projectID, Checkout: entry.checkoutPath, Error: err.Error()})
	} else if res.ChangedFiles > 0 {
		s.hub.Publish(Event{
			Kind:          "updated",
			ProjectID:     entry.projectID,
			Checkout:      entry.checkoutPath,
			ChangedFiles:  res.ChangedFiles,
			ChangedGroups: res.ChangedGroups,
			BuiltAt:       builtAt,
		})
	}
	if followUp {
		s.startFollowUp(entry)
	}
}

// Rebuild runs a fresh full build atomically while preserving user layer rules.
func (s *Service) Rebuild(ctx context.Context, projectID, checkout string) (OverviewResponse, error) {
	entry, _, _, release, err := s.acquireEntry(ctx, projectID, checkout, false)
	if err != nil {
		return OverviewResponse{}, err
	}
	defer release()

	entry.mu.Lock()
	if entry.closed || entry.store == nil {
		entry.mu.Unlock()
		return OverviewResponse{}, errServiceClosed
	}
	doneCh := make(chan struct{})
	entry.wg.Add(1)
	workCtx := entry.workCtx
	entry.mu.Unlock()

	go func() {
		defer entry.wg.Done()
		entry.workMu.Lock()
		defer entry.workMu.Unlock()
		entry.mu.Lock()
		if entry.closed || entry.store == nil {
			entry.mu.Unlock()
			close(doneCh)
			return
		}
		entry.status = "building"
		entry.lastErr = ""
		entry.buildDone = doneCh
		entry.mu.Unlock()

		buildCtx, cancel := context.WithTimeout(workCtx, defaultBuildTimeout)
		defer cancel()
		s.runFullBuild(buildCtx, entry, doneCh)
	}()

	select {
	case <-doneCh:
	case <-ctx.Done():
		return OverviewResponse{}, ctx.Err()
	}
	return s.Overview(ctx, projectID, checkout)
}

// UpdateRules replaces user layer rules, recomputes rollups, and broadcasts an update event.
func (s *Service) UpdateRules(ctx context.Context, projectID, checkout string, userRules []LayerRule) (OverviewResponse, error) {
	entry, st, _, release, err := s.acquireEntry(ctx, projectID, checkout, true)
	if err != nil {
		return OverviewResponse{}, err
	}
	defer release()

	cleaned := make([]LayerRule, 0, len(userRules))
	for i, r := range userRules {
		if strings.TrimSpace(r.Glob) == "" {
			continue
		}
		prio := r.Priority
		if prio <= 0 {
			prio = 100 + len(userRules) - i
		}
		cleaned = append(cleaned, LayerRule{
			Glob:     strings.TrimSpace(r.Glob),
			Layer:    NormalizeLayerID(r.Layer),
			Origin:   LayerRuleUser,
			Priority: prio,
		})
	}
	entry.workMu.Lock()
	if err := st.ReplaceLayerRules(ctx, LayerRuleUser, cleaned); err != nil {
		entry.workMu.Unlock()
		return OverviewResponse{}, err
	}
	if err := RecomputeRollups(ctx, st); err != nil {
		entry.workMu.Unlock()
		return OverviewResponse{}, err
	}
	builtAt, _, _ := st.GetMeta(ctx, "built_at")
	entry.workMu.Unlock()

	s.hub.Publish(Event{Kind: "updated", ProjectID: projectID, Checkout: entry.checkoutPath, BuiltAt: builtAt})
	return s.Overview(ctx, projectID, checkout)
}

// Overview returns the complete 2D/2.5D overview snapshot for a project checkout.
func (s *Service) Overview(ctx context.Context, projectID, checkout string) (OverviewResponse, error) {
	entry, st, projectName, release, err := s.acquireEntry(ctx, projectID, checkout, true)
	if err != nil {
		return OverviewResponse{}, err
	}
	defer release()

	entry.mu.Lock()
	status := entry.status
	lastErr := entry.lastErr
	var prog *BuildProgress
	if entry.progress != nil {
		cp := *entry.progress
		prog = &cp
	}
	changedGroups := make(map[string]int, len(entry.changedGroups))
	for k, v := range entry.changedGroups {
		changedGroups[k] = v
	}
	entry.mu.Unlock()

	files, err := st.ListFiles(ctx)
	if err != nil {
		return OverviewResponse{}, err
	}
	rules, err := st.ListLayerRules(ctx)
	if err != nil {
		return OverviewResponse{}, err
	}
	rollups, err := st.ListRollups(ctx, "group")
	if err != nil {
		return OverviewResponse{}, err
	}
	layerRollups, err := st.ListRollups(ctx, "layer")
	if err != nil {
		return OverviewResponse{}, err
	}

	groupAgg := map[string]*OverviewGroup{}
	groupPkgs := map[string]map[string]bool{}
	groupFilePaths := map[string][]string{}
	unreadAgg := map[string]*UnreadFolder{}
	langFiles := map[string]int{}
	langPkgs := map[string]map[string]bool{}

	normalizeCountLang := func(lang string) string {
		switch lang {
		case "tsx":
			return "typescript"
		default:
			return lang
		}
	}

	for _, f := range files {
		if !f.Parsed {
			dir := path.Dir(f.Path)
			key := dir + "|" + f.Language
			uf, ok := unreadAgg[key]
			if !ok {
				uf = &UnreadFolder{Path: dir, Language: f.Language}
				unreadAgg[key] = uf
			}
			uf.Files++
			uf.Lines += f.Lines
			continue
		}
		if isTestFilePath(f.Path) || f.GroupID == "" {
			continue
		}
		nlang := normalizeCountLang(f.Language)
		if nlang != "" && nlang != "sql" {
			langFiles[nlang]++
			if langPkgs[nlang] == nil {
				langPkgs[nlang] = map[string]bool{}
			}
			if f.Pkg != "" {
				langPkgs[nlang][f.Pkg] = true
			}
		}
		g, ok := groupAgg[f.GroupID]
		if !ok {
			layer, matchedGlob, origin := MatchLayerRule(f.GroupID, rules)
			if matchedGlob == "" {
				layer, matchedGlob, origin = MatchLayerRule(f.Path, rules)
			}
			g = &OverviewGroup{
				ID:         f.GroupID,
				Label:      shortGroupLabel(f.GroupID),
				Layer:      layer,
				RuleGlob:   matchedGlob,
				RuleOrigin: origin,
			}
			groupAgg[f.GroupID] = g
			groupPkgs[f.GroupID] = map[string]bool{}
		}
		g.Files++
		g.Lines += f.Lines
		groupFilePaths[f.GroupID] = append(groupFilePaths[f.GroupID], f.Path)
		if f.Pkg != "" {
			groupPkgs[f.GroupID][f.Pkg] = true
		}
	}

	groups := make([]OverviewGroup, 0, len(groupAgg))
	for id, g := range groupAgg {
		g.Packages = len(groupPkgs[id])
		g.DirPath = repoDirForGroup(id, groupFilePaths[id])
		if cnt, ok := changedGroups[id]; ok {
			g.Refreshing = true
			g.ChangedFiles = cnt
		}
		groups = append(groups, *g)
	}
	sort.Slice(groups, func(i, j int) bool {
		oi, oj := LayerOrder(groups[i].Layer), LayerOrder(groups[j].Layer)
		if oi != oj {
			return oi < oj
		}
		if groups[i].Lines != groups[j].Lines {
			return groups[i].Lines > groups[j].Lines
		}
		return groups[i].ID < groups[j].ID
	})

	unreadFolders := make([]UnreadFolder, 0, len(unreadAgg))
	for _, u := range unreadAgg {
		unreadFolders = append(unreadFolders, *u)
	}
	sort.Slice(unreadFolders, func(i, j int) bool {
		if unreadFolders[i].Files != unreadFolders[j].Files {
			return unreadFolders[i].Files > unreadFolders[j].Files
		}
		return unreadFolders[i].Path < unreadFolders[j].Path
	})

	// Outside systems
	outsideNodes, _ := st.ListNodes(ctx, NodeKindOutside, "", "")
	outsideEdges, _ := st.ListEdges(ctx, "", "", EdgeKindOutside)
	fileNodes, _ := st.ListNodes(ctx, NodeKindFile, "", "")
	pkgNodes, _ := st.ListNodes(ctx, NodeKindPackage, "", "")
	idToGroup := map[string]string{}
	for _, n := range fileNodes {
		idToGroup[n.ID] = n.GroupID
	}
	for _, n := range pkgNodes {
		idToGroup[n.ID] = n.GroupID
	}
	outFromGroups := map[string]map[string]bool{}
	for _, e := range outsideEdges {
		if fg := idToGroup[e.FromID]; fg != "" {
			if outFromGroups[e.ToID] == nil {
				outFromGroups[e.ToID] = map[string]bool{}
			}
			outFromGroups[e.ToID][fg] = true
		}
	}
	outside := make([]OutsideNode, 0, len(outsideNodes))
	for _, n := range outsideNodes {
		var fgs []string
		for fg := range outFromGroups[n.ID] {
			fgs = append(fgs, fg)
		}
		sort.Strings(fgs)
		outside = append(outside, OutsideNode{
			ID:        n.ID,
			Name:      n.Name,
			Detail:    n.Path,
			FromGroup: fgs,
		})
	}

	metaInt := func(k string) int {
		v, ok, _ := st.GetMeta(ctx, k)
		if !ok {
			return 0
		}
		n, _ := strconv.Atoi(v)
		return n
	}
	metaStr := func(k string) string {
		v, _, _ := st.GetMeta(ctx, k)
		return v
	}

	importEdges, _ := st.ListEdges(ctx, "", "", EdgeKindImport)
	langImports := map[string]int{}
	totalImports := 0
	for _, e := range importEdges {
		totalImports++
		srcLang := e.Source
		switch srcLang {
		case "go/ast":
			srcLang = "go"
		case "tsx":
			srcLang = "typescript"
		}
		if srcLang != "" {
			langImports[srcLang]++
		}
	}
	languageCounts := make([]LanguageCount, 0, len(langFiles))
	for lang, cnt := range langFiles {
		languageCounts = append(languageCounts, LanguageCount{
			Language: lang,
			Files:    cnt,
			Packages: len(langPkgs[lang]),
			Imports:  langImports[lang],
		})
	}
	sort.Slice(languageCounts, func(i, j int) bool {
		if languageCounts[i].Files != languageCounts[j].Files {
			return languageCounts[i].Files > languageCounts[j].Files
		}
		return languageCounts[i].Language < languageCounts[j].Language
	})

	return OverviewResponse{
		ProjectID:       projectID,
		ProjectName:     projectName,
		Checkout:        entry.checkoutPath,
		Branch:          metaStr("branch"),
		Commit:          metaStr("commit"),
		Status:          status,
		Error:           lastErr,
		Progress:        prog,
		BuiltAt:         metaStr("built_at"),
		GoPackages:      metaInt("go_packages"),
		TSFiles:         metaInt("ts_files"),
		GoImports:       metaInt("go_imports"),
		TotalImports:    totalImports,
		LanguageCounts:  languageCounts,
		RoutesCount:     metaInt("routes_count"),
		TablesCount:     metaInt("tables_count"),
		GroupedByFolder: metaStr("grouped_by_folder") == "true",
		Layers:          DefaultLayers,
		Groups:          groups,
		Rollups:         rollups,
		LayerRollups:    layerRollups,
		Outside:         outside,
		UnreadFolders:   unreadFolders,
		Rules:           rules,
	}, nil
}

// GroupPackages returns packages inside one group together with above/below neighbors (Map-Packages).
func (s *Service) GroupPackages(ctx context.Context, projectID, checkout, groupID string) (GroupPackagesResponse, error) {
	_, st, _, release, err := s.acquireEntry(ctx, projectID, checkout, true)
	if err != nil {
		return GroupPackagesResponse{}, err
	}
	defer release()
	rules, _ := st.ListLayerRules(ctx)
	layer, glob, _ := MatchLayerRule(groupID, rules)

	files, err := st.ListFiles(ctx)
	if err != nil {
		return GroupPackagesResponse{}, err
	}
	pkgMap := map[string]*PackageSummary{}
	pkgFilePaths := map[string][]string{}
	for _, f := range files {
		if f.GroupID != groupID || isTestFilePath(f.Path) || !f.Parsed {
			continue
		}
		ps, ok := pkgMap[f.Pkg]
		if !ok {
			short := strings.TrimPrefix(f.Pkg, groupID+"/")
			if short == f.Pkg {
				short = path.Base(f.Pkg)
			}
			ps = &PackageSummary{
				ID:   "pkg:" + f.Pkg,
				Name: short,
				Pkg:  f.Pkg,
			}
			pkgMap[f.Pkg] = ps
		}
		ps.Files++
		ps.Lines += f.Lines
		pkgFilePaths[f.Pkg] = append(pkgFilePaths[f.Pkg], f.Path)
		ps.FileList = append(ps.FileList, FileSummary{
			Path:  f.Path,
			Name:  path.Base(f.Path),
			Lines: f.Lines,
		})
	}
	for pkg, ps := range pkgMap {
		ps.DirPath = repoDirForPackage(pkg, pkgFilePaths[pkg])
	}

	importEdges, _ := st.ListEdges(ctx, "", "", EdgeKindImport)
	allPkgNodes, _ := st.ListNodes(ctx, NodeKindPackage, "", "")
	allFileNodes, _ := st.ListNodes(ctx, NodeKindFile, "", "")
	nodePkg := make(map[string]string, len(allPkgNodes)+len(allFileNodes))
	nodeGroup := make(map[string]string, len(allPkgNodes)+len(allFileNodes))
	nodeLayer := make(map[string]string, len(allPkgNodes)+len(allFileNodes))
	for _, n := range allPkgNodes {
		nodePkg[n.ID] = n.Pkg
		nodeGroup[n.ID] = n.GroupID
		nodeLayer[n.ID] = n.Layer
	}
	for _, n := range allFileNodes {
		nodePkg[n.ID] = n.Pkg
		nodeGroup[n.ID] = n.GroupID
		nodeLayer[n.ID] = n.Layer
	}
	resolveNodePkg := func(nodeID string) string {
		if p := nodePkg[nodeID]; p != "" {
			return p
		}
		if strings.HasPrefix(nodeID, "pkg:") {
			return strings.TrimPrefix(nodeID, "pkg:")
		}
		return ""
	}

	aboveSet := map[string]bool{}
	belowSet := map[string]bool{}
	var upwardEv []EvidenceRecord

	for _, e := range importEdges {
		fromPkg := resolveNodePkg(e.FromID)
		toPkg := resolveNodePkg(e.ToID)
		if fromPkg == "" || toPkg == "" || fromPkg == toPkg {
			continue
		}
		fromInGroup := nodeGroup[e.FromID] == groupID || pkgMap[fromPkg] != nil
		toInGroup := nodeGroup[e.ToID] == groupID || pkgMap[toPkg] != nil

		if ps, ok := pkgMap[fromPkg]; ok {
			ps.Imports = appendUnique(ps.Imports, toPkg)
			if !toInGroup {
				belowSet[toPkg] = true
			}
			toLayer := nodeLayer[e.ToID]
			if toLayer == "" {
				toLayer = nodeLayer["pkg:"+toPkg]
			}
			if toLayer != "" && LayerOrder(toLayer) < LayerOrder(layer) {
				ps.Upward = appendUnique(ps.Upward, toPkg)
				upwardEv = append(upwardEv, e.Evidence...)
			}
		}
		if ps, ok := pkgMap[toPkg]; ok {
			ps.ImportedBy = appendUnique(ps.ImportedBy, fromPkg)
			if !fromInGroup {
				aboveSet[fromPkg] = true
			}
		}
	}

	pkgs := make([]PackageSummary, 0, len(pkgMap))
	for _, ps := range pkgMap {
		sort.Slice(ps.FileList, func(i, j int) bool { return ps.FileList[i].Lines > ps.FileList[j].Lines })
		pkgs = append(pkgs, *ps)
	}
	sort.Slice(pkgs, func(i, j int) bool {
		if pkgs[i].Lines != pkgs[j].Lines {
			return pkgs[i].Lines > pkgs[j].Lines
		}
		return pkgs[i].Name < pkgs[j].Name
	})

	return GroupPackagesResponse{
		GroupID:    groupID,
		Layer:      layer,
		RuleGlob:   glob,
		Packages:   pkgs,
		Above:      sortedKeys(aboveSet),
		Below:      sortedKeys(belowSet),
		UpwardList: upwardEv,
	}, nil
}

// NodeFocus returns callers, callees, source snippet, and store table reads/writes for a node (Map-Focus).
func (s *Service) NodeFocus(ctx context.Context, projectID, checkout, nodeID string) (NodeFocusResponse, error) {
	entry, st, _, release, err := s.acquireEntry(ctx, projectID, checkout, true)
	if err != nil {
		return NodeFocusResponse{}, err
	}
	defer release()
	node, ok, err := st.GetNode(ctx, nodeID)
	if err != nil {
		return NodeFocusResponse{}, err
	}
	if !ok {
		return NodeFocusResponse{}, fmt.Errorf("codemap node %q not found", nodeID)
	}

	inEdges, _ := st.ListEdges(ctx, "", nodeID, "")
	outEdges, _ := st.ListEdges(ctx, nodeID, "", "")

	// Batch-load all neighbor nodes and one-hop query nodes instead of N+1 per-edge GetNode lookups.
	neighborIDs := make([]string, 0, len(inEdges)+len(outEdges))
	for _, e := range inEdges {
		neighborIDs = append(neighborIDs, e.FromID)
	}
	nextQueryEdgesByCaller := make(map[string][]EdgeRecord, len(outEdges))
	for _, e := range outEdges {
		neighborIDs = append(neighborIDs, e.ToID)
		nextEdges, _ := st.ListEdges(ctx, e.ToID, "", EdgeKindQuery)
		if len(nextEdges) > 0 {
			nextQueryEdgesByCaller[e.ToID] = nextEdges
			for _, ne := range nextEdges {
				neighborIDs = append(neighborIDs, ne.ToID)
			}
		}
	}
	nodesByID, _ := st.GetNodesByIDs(ctx, neighborIDs)

	buildNeighbor := func(otherID string, e EdgeRecord) FocusNeighbor {
		other, found := nodesByID[otherID]
		if !found {
			return FocusNeighbor{NodeID: otherID, Name: otherID, Kind: e.Kind, Precision: e.Precision, Evidence: e.Evidence}
		}
		line := other.LineStart
		if len(e.Evidence) > 0 && e.Evidence[0].Line > 0 && e.Evidence[0].FilePath == other.Path {
			line = e.Evidence[0].Line
		}
		return FocusNeighbor{
			NodeID:    other.ID,
			Name:      other.Name,
			Path:      other.Path,
			Line:      line,
			Layer:     other.Layer,
			GroupID:   other.GroupID,
			Pkg:       other.Pkg,
			Kind:      e.Kind,
			Precision: e.Precision,
			Evidence:  e.Evidence,
		}
	}

	callers := make([]FocusNeighbor, 0, len(inEdges))
	for _, e := range inEdges {
		callers = append(callers, buildNeighbor(e.FromID, e))
	}
	calls := make([]FocusNeighbor, 0, len(outEdges))
	var writes, reads []DataQuerySummary
	for _, e := range outEdges {
		calls = append(calls, buildNeighbor(e.ToID, e))
		for _, ne := range nextQueryEdgesByCaller[e.ToID] {
			if qNode, found := nodesByID[ne.ToID]; found && qNode.Kind == NodeKindQuery {
				var meta struct {
					Verb    string `json:"verb"`
					IsWrite bool   `json:"isWrite"`
					Table   string `json:"table"`
				}
				_ = json.Unmarshal([]byte(qNode.MetaJSON), &meta)
				qSum := DataQuerySummary{
					ID: qNode.ID, Name: qNode.Name, Verb: meta.Verb, IsWrite: meta.IsWrite,
					Table: meta.Table, FilePath: qNode.Path, Line: qNode.LineStart,
				}
				if meta.IsWrite {
					writes = append(writes, qSum)
				} else {
					reads = append(reads, qSum)
				}
			}
		}
	}

	linesCount := 0
	if node.LineEnd >= node.LineStart && node.LineStart > 0 {
		linesCount = node.LineEnd - node.LineStart + 1
	}

	return NodeFocusResponse{
		Node:    node,
		Lines:   linesCount,
		Callers: callers,
		Calls:   calls,
		Writes:  writes,
		Reads:   reads,
		Snippet: readSourceSnippet(entry.checkoutPath, node.Path, node.LineStart, 12),
	}, nil
}

// DataView returns SQL tables, sqlc queries, and store callers for the Data screen (Map-Data).
func (s *Service) DataView(ctx context.Context, projectID, checkout string) (DataViewResponse, error) {
	_, st, _, release, err := s.acquireEntry(ctx, projectID, checkout, true)
	if err != nil {
		return DataViewResponse{}, err
	}
	defer release()
	tableNodes, err := st.ListNodes(ctx, NodeKindTable, "", "")
	if err != nil {
		return DataViewResponse{}, err
	}
	queryNodes, _ := st.ListNodes(ctx, NodeKindQuery, "", "")
	storeEdges, _ := st.ListEdges(ctx, "", "", EdgeKindQuery)

	callerIDs := make([]string, 0, len(storeEdges))
	for _, e := range storeEdges {
		callerIDs = append(callerIDs, e.FromID)
	}
	callersByID, _ := st.GetNodesByIDs(ctx, callerIDs)
	queryToCaller := map[string]NodeRecord{}
	for _, e := range storeEdges {
		if caller, found := callersByID[e.FromID]; found {
			queryToCaller[e.ToID] = caller
		}
	}

	tableQueries := map[string][]DataQuerySummary{}
	for _, qn := range queryNodes {
		var meta struct {
			Verb    string `json:"verb"`
			IsWrite bool   `json:"isWrite"`
			Table   string `json:"table"`
		}
		_ = json.Unmarshal([]byte(qn.MetaJSON), &meta)
		if meta.Table == "" {
			continue
		}
		qs := DataQuerySummary{
			ID:       qn.ID,
			Name:     qn.Name,
			Verb:     meta.Verb,
			IsWrite:  meta.IsWrite,
			Table:    meta.Table,
			FilePath: qn.Path,
			Line:     qn.LineStart,
		}
		if caller, ok := queryToCaller[qn.ID]; ok {
			qs.StoreCaller = caller.Name
			qs.StoreFile = caller.Path
			qs.StoreLine = caller.LineStart
		}
		tableQueries[meta.Table] = append(tableQueries[meta.Table], qs)
	}

	tables := make([]DataTableSummary, 0, len(tableNodes))
	for _, tn := range tableNodes {
		var meta struct {
			Columns      []string `json:"columns"`
			AddedColumns int      `json:"addedColumns"`
		}
		_ = json.Unmarshal([]byte(tn.MetaJSON), &meta)
		qs := tableQueries[tn.Name]
		reads, writes := 0, 0
		for _, q := range qs {
			if q.IsWrite {
				writes++
			} else {
				reads++
			}
		}
		tables = append(tables, DataTableSummary{
			ID:           tn.ID,
			Name:         tn.Name,
			FilePath:     tn.Path,
			Line:         tn.LineStart,
			Columns:      meta.Columns,
			AddedColumns: meta.AddedColumns,
			ReadCount:    reads,
			WriteCount:   writes,
			Queries:      qs,
		})
	}
	sort.Slice(tables, func(i, j int) bool {
		ti, tj := tables[i].ReadCount+tables[i].WriteCount, tables[j].ReadCount+tables[j].WriteCount
		if ti != tj {
			return ti > tj
		}
		return tables[i].Name < tables[j].Name
	})
	return DataViewResponse{Tables: tables}, nil
}

// Search runs FTS5 search over the checkout's codemap index.
func (s *Service) Search(ctx context.Context, projectID, checkout, query string, limit int) ([]SearchHit, error) {
	_, st, _, release, err := s.acquireEntry(ctx, projectID, checkout, true)
	if err != nil {
		return nil, err
	}
	defer release()
	return st.Search(ctx, query, limit)
}

func readSourceSnippet(checkoutRoot, relPath string, startLine, maxLines int) []FocusSnippetLine {
	if relPath == "" || startLine <= 0 {
		return nil
	}
	raw, err := os.ReadFile(filepath.Join(checkoutRoot, filepath.FromSlash(relPath)))
	if err != nil {
		return nil
	}
	all := strings.Split(string(raw), "\n")
	if startLine > len(all) {
		return nil
	}
	end := min(len(all), startLine+maxLines-1)
	out := make([]FocusSnippetLine, 0, end-startLine+1)
	for ln := startLine; ln <= end; ln++ {
		out = append(out, FocusSnippetLine{Line: ln, Text: all[ln-1]})
	}
	return out
}

func shortGroupLabel(groupID string) string {
	switch groupID {
	case "api":
		return "api client"
	case "browser-extension":
		return "browser ext."
	}
	if strings.HasPrefix(groupID, "internal/") {
		return strings.TrimPrefix(groupID, "internal/")
	}
	if strings.HasPrefix(groupID, "renderer/") {
		return strings.TrimPrefix(groupID, "renderer/")
	}
	return groupID
}

func appendUnique(list []string, v string) []string {
	for _, item := range list {
		if item == v {
			return list
		}
	}
	return append(list, v)
}

func sortedKeys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}
