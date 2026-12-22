// Fork addition (Map): debounced workspace watcher and hash-diff incremental parser.
package codemap

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/golang"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/typescript"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/rules"
	"github.com/aoagents/agent-orchestrator/backend/internal/workspacewatch"
)

// DefaultWatchDebounce is the quiet period before an incremental refresh runs.
const DefaultWatchDebounce = 1500 * time.Millisecond

// IncrementalResult summarizes one hash-diff incremental refresh pass.
type IncrementalResult struct {
	ChangedFiles  int
	AddedFiles    int
	ModifiedFiles int
	DeletedFiles  int
	ChangedGroups []string
	Duration      time.Duration
}

// RefreshIncremental compares checkout file hashes against st, parses only changed files,
// removes deleted files, and recomputes rollups.
func RefreshIncremental(ctx context.Context, st *Store, root string, onStart func(changedCount int, groups []string)) (IncrementalResult, error) {
	start := time.Now()
	inv, err := ScanInventory(ctx, root)
	if err != nil {
		return IncrementalResult{}, fmt.Errorf("scan inventory: %w", err)
	}
	oldHashes, err := st.FileHashes(ctx)
	if err != nil {
		return IncrementalResult{}, fmt.Errorf("read stored hashes: %w", err)
	}

	currentByPath := make(map[string]InventoryEntry, len(inv.Files))
	allPaths := make([]string, 0, len(inv.Files))
	for _, f := range inv.Files {
		currentByPath[f.Path] = f
		allPaths = append(allPaths, f.Path)
	}

	var added, modified []InventoryEntry
	var deleted []string
	changedGroupSet := map[string]bool{}
	needRuleRefresh := false

	for _, entry := range inv.Files {
		oldHash, exists := oldHashes[entry.Path]
		if !exists {
			added = append(added, entry)
		} else if oldHash != entry.Hash {
			modified = append(modified, entry)
		} else {
			continue
		}
		modDir := ""
		if entry.Language == "go" {
			if m, ok := inv.MatchGoModule(entry.Path); ok {
				modDir = m.RelDir
			}
		}
		grp, _ := GroupIDForPath(entry.Path, entry.Language, modDir)
		if grp != "" {
			changedGroupSet[grp] = true
		}
		if !entry.IsTest && pathNeedsRuleRefresh(entry.Path, entry.Language) {
			needRuleRefresh = true
		}
	}
	for oldPath := range oldHashes {
		if _, exists := currentByPath[oldPath]; !exists {
			deleted = append(deleted, oldPath)
			lang, _, _ := classifyFileLanguage(oldPath)
			if !isTestFilePath(oldPath) && pathNeedsRuleRefresh(oldPath, lang) {
				needRuleRefresh = true
			}
		}
	}

	totalChanged := len(added) + len(modified) + len(deleted)
	if totalChanged == 0 {
		return IncrementalResult{Duration: time.Since(start)}, nil
	}

	changedGroups := make([]string, 0, len(changedGroupSet))
	for g := range changedGroupSet {
		changedGroups = append(changedGroups, g)
	}
	sort.Strings(changedGroups)
	if onStart != nil {
		onStart(totalChanged, changedGroups)
	}

	result := IncrementalResult{
		ChangedFiles:  totalChanged,
		AddedFiles:    len(added),
		ModifiedFiles: len(modified),
		DeletedFiles:  len(deleted),
		ChangedGroups: changedGroups,
	}
	runFullFallback := func() (IncrementalResult, error) {
		if _, err := BuildFull(ctx, st, root, nil); err != nil {
			return IncrementalResult{}, err
		}
		result.Duration = time.Since(start)
		return result, nil
	}

	// If SQL migrations/queries, routes/IPC definitions, or many files (>200) changed at once, do a clean full rebuild.
	if needRuleRefresh || totalChanged > 200 {
		return runFullFallback()
	}

	toParse := make([]InventoryEntry, 0, len(added)+len(modified))
	toParse = append(toParse, added...)
	toParse = append(toParse, modified...)

	sources := make(map[string][]byte, len(toParse))
	for _, entry := range toParse {
		if ctx.Err() != nil {
			return IncrementalResult{}, ctx.Err()
		}
		if !entry.Parsed || entry.IsTest {
			continue
		}
		src, readErr := readEntryBytes(inv.Root, entry)
		if readErr != nil {
			continue
		}
		if contentNeedsRuleRefresh(entry.Language, src) {
			return runFullFallback()
		}
		sources[entry.Path] = src
	}

	layerRules, err := st.ListLayerRules(ctx)
	if err != nil {
		return IncrementalResult{}, err
	}
	tsResolver := typescript.NewResolver(inv.Root, allPaths)
	packExtractors := registry.NewPackExtractors(inv.Root, allPaths)

	type preparedFile struct {
		entry   InventoryEntry
		grp     string
		pkg     string
		layer   string
		src     []byte
		ext     registry.ExtractedFile
		hasExt  bool
		symList []NodeRecord
	}

	prepared := make([]preparedFile, 0, len(toParse))
	toParsePaths := make(map[string]bool, len(toParse))
	candidatePkgIDs := make([]string, 0, len(toParse))
	pkgPaths := map[string][]string{}

	for _, entry := range toParse {
		if ctx.Err() != nil {
			return IncrementalResult{}, ctx.Err()
		}
		toParsePaths[entry.Path] = true
		mod, hasMod := inv.MatchGoModule(entry.Path)
		modDir := ""
		if hasMod {
			modDir = mod.RelDir
		}
		grp, pkg := GroupIDForPath(entry.Path, entry.Language, modDir)
		if pkg != "" {
			candidatePkgIDs = append(candidatePkgIDs, "pkg:"+pkg)
			if !entry.IsTest {
				pkgPaths[pkg] = append(pkgPaths[pkg], entry.Path)
			}
		}
		layer, matchedGlob, _ := MatchLayerRule(grp, layerRules)
		if matchedGlob == "" {
			layer, _, _ = MatchLayerRule(entry.Path, layerRules)
		}

		pf := preparedFile{entry: entry, grp: grp, pkg: pkg, layer: layer}
		if src, ok := sources[entry.Path]; ok {
			pf.src = src
			pf.ext = extractSingleFile(entry, mod, src, tsResolver, packExtractors)
			pf.hasExt = true
			for _, s := range pf.ext.Symbols {
				pf.symList = append(pf.symList, symbolNode(pf.ext, s, pkg, grp, layer))
			}
		}
		prepared = append(prepared, pf)
	}

	// Delete removed files from the store.
	for _, delPath := range deleted {
		if err := st.DeleteFileFacts(ctx, delPath); err != nil {
			return IncrementalResult{}, err
		}
	}
	if len(deleted) > 0 {
		if err := st.PruneOrphanedNodes(ctx); err != nil {
			return IncrementalResult{}, err
		}
	}

	symIdx := newSymbolIndex()
	var (
		storedRoutes     []rules.ChiRoute
		storedQueries    []rules.SQLCQuery
		ipcBridges       map[string][]*rules.IPCChannel
		existingPkgNodes map[string]NodeRecord
	)
	if len(sources) > 0 {
		// Index surviving stored symbols, then the freshly extracted ones.
		existingSymbols, err := st.ListNodes(ctx, NodeKindSymbol, "", "")
		if err != nil {
			return IncrementalResult{}, err
		}
		for _, n := range existingSymbols {
			if !toParsePaths[n.Path] {
				symIdx.add(n, "")
			}
		}
		for _, pf := range prepared {
			for _, symNode := range pf.symList {
				symIdx.add(symNode, pf.ext.Package)
			}
		}
		storedRoutes = loadStoredChiRoutes(ctx, st)
		storedQueries = loadStoredSQLCQueries(ctx, st)
		ipcBridges = rules.DedicatedBridges(loadStoredIPCChannels(ctx, st))
		existingPkgNodes, _ = st.GetNodesByIDs(ctx, candidatePkgIDs)
	}
	hasPkgNode := func(id string) bool {
		_, ok := existingPkgNodes[id]
		return ok
	}
	fileExists := func(p string) bool {
		_, ok := currentByPath[p]
		return ok
	}

	for _, pf := range prepared {
		if ctx.Err() != nil {
			return IncrementalResult{}, ctx.Err()
		}
		entry := pf.entry
		frec := FileRecord{
			Path:     entry.Path,
			Language: entry.Language,
			Hash:     entry.Hash,
			Lines:    entry.Lines,
			Parsed:   entry.Parsed,
			GroupID:  pf.grp,
			Pkg:      pf.pkg,
		}
		nodes := make([]NodeRecord, 0, 2+len(pf.symList))
		nodes = append(nodes, fileNode(frec, pf.layer))
		var edges []EdgeRecord

		if pf.hasExt {
			ext := pf.ext
			nodes = append(nodes, pf.symList...)

			if pf.pkg != "" && !hasPkgNode("pkg:"+pf.pkg) {
				pkgNode := packageNode(pf.pkg, pf.grp, pf.layer, entry.Language, 1, entry.Lines, pkgPaths[pf.pkg])
				nodes = append(nodes, pkgNode)
				existingPkgNodes[pkgNode.ID] = pkgNode
			}

			edges = append(edges, importEdges(ext, fileExists)...)
			edges = append(edges, symIdx.resolveCalls(ext)...)
			for _, am := range rules.MatchAPIClientCalls([]registry.ExtractedFile{ext}, storedRoutes) {
				edges = append(edges, symIdx.apiClientEdge(am))
			}
			for _, sc := range rules.ExtractStoreQueryCalls([]registry.ExtractedFile{ext}, storedQueries) {
				edges = append(edges, storeQueryEdge(sc))
			}
			rules.MatchRendererBridges(entry.Path, pf.src, ipcBridges, func(ch *rules.IPCChannel, line int) {
				edges = append(edges, ipcRendererEdge(ch.Channel, entry.Path, line))
			})

			for _, om := range rules.MatchOutsideSystems([]registry.ExtractedFile{ext}) {
				node, edge := outsideFacts(om, hasPkgNode)
				nodes = append(nodes, node)
				edges = append(edges, edge)
			}
		}

		if err := st.UpsertFileFacts(ctx, frec, nodes, edges); err != nil {
			return IncrementalResult{}, err
		}
	}

	if err := st.PruneOrphanedNodes(ctx); err != nil {
		return IncrementalResult{}, err
	}
	if err := RecomputeRollups(ctx, st); err != nil {
		return IncrementalResult{}, err
	}

	// Keep WAL size bounded during long-running soak sessions.
	_ = st.Checkpoint(ctx)

	branch, commit := readGitHead(ctx, inv.Root)
	_ = st.SetMeta(ctx, "branch", branch)
	_ = st.SetMeta(ctx, "commit", commit)
	_ = st.SetMeta(ctx, "built_at", time.Now().UTC().Format(time.RFC3339))

	// Update file, package, and import counts in meta so Overview stays consistent after incremental refreshes.
	allFiles, _ := st.ListFiles(ctx)
	goPkgs := map[string]bool{}
	allPkgs := map[string]bool{}
	tsCount := 0
	for _, f := range allFiles {
		if isTestFilePath(f.Path) {
			continue
		}
		if f.Pkg != "" {
			allPkgs[f.Pkg] = true
		}
		if f.Language == "go" {
			goPkgs[f.Pkg] = true
		}
		if (f.Language == "typescript" || f.Language == "tsx") && strings.HasPrefix(f.Path, "frontend/src/") {
			tsCount++
		}
	}
	importEdges, _ := st.ListEdges(ctx, "", "", EdgeKindImport)
	goImports := 0
	for _, e := range importEdges {
		if e.Source == "go/ast" {
			goImports++
		}
	}
	routes, _ := st.ListNodes(ctx, NodeKindRoute, "", "")
	tables, _ := st.ListNodes(ctx, NodeKindTable, "", "")
	_ = st.SetMeta(ctx, "go_packages", strconv.Itoa(len(goPkgs)))
	_ = st.SetMeta(ctx, "ts_files", strconv.Itoa(tsCount))
	_ = st.SetMeta(ctx, "go_imports", strconv.Itoa(goImports))
	_ = st.SetMeta(ctx, "total_packages", strconv.Itoa(len(allPkgs)))
	_ = st.SetMeta(ctx, "routes_count", strconv.Itoa(len(routes)))
	_ = st.SetMeta(ctx, "tables_count", strconv.Itoa(len(tables)))

	result.Duration = time.Since(start)
	return result, nil
}

func extractSingleFile(
	entry InventoryEntry,
	mod GoModuleInfo,
	src []byte,
	tsResolver *typescript.Resolver,
	packExtractors map[string]registry.FileExtractor,
) registry.ExtractedFile {
	switch entry.Language {
	case "go":
		ext, _ := golang.ExtractFile(mod.RelDir, mod.ModulePath, entry.Path, src)
		return ext
	case "typescript", "tsx", "javascript":
		ext, _ := typescript.ExtractFile(entry.Language, entry.Path, src, tsResolver)
		return ext
	default:
		if extractor, ok := packExtractors[entry.Language]; ok {
			ext, _ := extractor.ExtractFile(entry.Path, src)
			return ext
		}
		return registry.ExtractedFile{Path: entry.Path, Language: entry.Language}
	}
}

func pathNeedsRuleRefresh(relPath, lang string) bool {
	if lang == "sql" || strings.HasSuffix(relPath, ".sql") {
		return true
	}
	if lang == "go" && (strings.Contains(relPath, "controllers") || strings.Contains(relPath, "httpd") || strings.Contains(relPath, "router") || strings.Contains(relPath, "routes")) {
		return true
	}
	if strings.Contains(relPath, "preload") || strings.Contains(relPath, "frontend/src/main") {
		return true
	}
	return false
}

func contentNeedsRuleRefresh(lang string, src []byte) bool {
	if lang == "go" && bytes.Contains(src, []byte("chi.Router")) {
		return true
	}
	if lang == "typescript" || lang == "tsx" || lang == "javascript" {
		if bytes.Contains(src, []byte("ipcMain")) ||
			bytes.Contains(src, []byte("ipcRenderer")) ||
			bytes.Contains(src, []byte("contextBridge")) ||
			bytes.Contains(src, []byte("_CHANNEL")) {
			return true
		}
	}
	return false
}

func loadStoredChiRoutes(ctx context.Context, st *Store) []rules.ChiRoute {
	nodes, err := st.ListNodes(ctx, NodeKindRoute, "", "")
	if err != nil || len(nodes) == 0 {
		return nil
	}
	out := make([]rules.ChiRoute, 0, len(nodes))
	for _, n := range nodes {
		var meta struct {
			Method  string `json:"method"`
			Path    string `json:"path"`
			Handler string `json:"handler"`
		}
		_ = json.Unmarshal([]byte(n.MetaJSON), &meta)
		out = append(out, rules.ChiRoute{
			Method:        meta.Method,
			Path:          meta.Path,
			NormalizedKey: strings.TrimPrefix(n.ID, "route:"),
			Handler:       meta.Handler,
			FilePath:      n.Path,
			Line:          n.LineStart,
			Pkg:           n.Pkg,
		})
	}
	return out
}

func loadStoredSQLCQueries(ctx context.Context, st *Store) []rules.SQLCQuery {
	nodes, err := st.ListNodes(ctx, NodeKindQuery, "", "")
	if err != nil || len(nodes) == 0 {
		return nil
	}
	out := make([]rules.SQLCQuery, 0, len(nodes))
	for _, n := range nodes {
		var meta struct {
			Verb    string `json:"verb"`
			IsWrite bool   `json:"isWrite"`
			Table   string `json:"table"`
			Kind    string `json:"kind"`
		}
		_ = json.Unmarshal([]byte(n.MetaJSON), &meta)
		out = append(out, rules.SQLCQuery{
			Name:     n.Name,
			Kind:     meta.Kind,
			Verb:     meta.Verb,
			IsWrite:  meta.IsWrite,
			Table:    meta.Table,
			FilePath: n.Path,
			Line:     n.LineStart,
		})
	}
	return out
}

func loadStoredIPCChannels(ctx context.Context, st *Store) []*rules.IPCChannel {
	nodes, err := st.ListNodes(ctx, NodeKindIPC, "", "")
	if err != nil || len(nodes) == 0 {
		return nil
	}
	out := make([]*rules.IPCChannel, 0, len(nodes))
	for _, n := range nodes {
		var ch rules.IPCChannel
		if json.Unmarshal([]byte(n.MetaJSON), &ch) == nil && ch.Channel != "" {
			out = append(out, &ch)
		}
	}
	return out
}

// StartCheckoutWatcher watches root via workspacewatch.WatchSkipping and invokes onTrigger
// after debounce quiet time following any filesystem signal.
func StartCheckoutWatcher(ctx context.Context, root string, debounce time.Duration, onTrigger func(context.Context)) error {
	if debounce <= 0 {
		debounce = DefaultWatchDebounce
	}
	signals, err := workspacewatch.WatchSkipping(ctx, root, ShouldSkipRelPath)
	if err != nil {
		return err
	}
	go func() {
		var timer *time.Timer
		var timerC <-chan time.Time
		for {
			select {
			case <-ctx.Done():
				if timer != nil {
					timer.Stop()
				}
				return
			case _, ok := <-signals:
				if !ok {
					if timer != nil {
						timer.Stop()
					}
					return
				}
				if timer == nil {
					timer = time.NewTimer(debounce)
					timerC = timer.C
				} else {
					if !timer.Stop() {
						select {
						case <-timer.C:
						default:
						}
					}
					timer.Reset(debounce)
				}
			case <-timerC:
				timer = nil
				timerC = nil
				onTrigger(ctx)
			}
		}
	}()
	return nil
}
