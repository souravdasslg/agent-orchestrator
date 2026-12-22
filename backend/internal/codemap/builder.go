// Fork addition (Map): full & incremental codemap builder coordinating inventory,
// language extractors, rule packs, layer assignment, and rollup persistence.
package codemap

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/typescript"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/rules"
	"github.com/aoagents/agent-orchestrator/backend/internal/process"
)

// BuildProgress reports incremental progress while scanning and parsing a checkout.
type BuildProgress struct {
	Phase string `json:"phase"` // "go", "ts", "sql", "rules", "done"
	Done  int    `json:"done"`
	Total int    `json:"total"`
}

// BuildSummary holds top-level counts produced by a build.
type BuildSummary struct {
	Branch          string        `json:"branch"`
	Commit          string        `json:"commit"`
	GoPackages      int           `json:"goPackages"`
	TSFiles         int           `json:"tsFiles"`
	GoImports       int           `json:"goImports"`
	RoutesCount     int           `json:"routesCount"`
	TablesCount     int           `json:"tablesCount"`
	TotalPackages   int           `json:"totalPackages"`
	GroupedByFolder bool          `json:"groupedByFolder"`
	Duration        time.Duration `json:"duration"`
}

// BuildFull scans root, extracts all supported languages and rule packs, persists facts into st,
// and computes layer assignments and rollups.
func BuildFull(ctx context.Context, st *Store, root string, onProgress func(BuildProgress)) (BuildSummary, error) {
	start := time.Now()
	inv, err := ScanInventory(ctx, root)
	if err != nil {
		return BuildSummary{}, fmt.Errorf("scan inventory: %w", err)
	}

	// Ensure default rules exist without overwriting any saved user rules.
	existingRules, err := st.ListLayerRules(ctx)
	if err != nil {
		return BuildSummary{}, err
	}
	hasDefaults := false
	for _, r := range existingRules {
		if r.Origin == LayerRuleDefault {
			hasDefaults = true
			break
		}
	}
	if !hasDefaults {
		if err := st.ReplaceLayerRules(ctx, LayerRuleDefault, DefaultLayerRules()); err != nil {
			return BuildSummary{}, err
		}
		existingRules, _ = st.ListLayerRules(ctx)
	}

	// Prepare resolvers once across all discovered files.
	allPaths := make([]string, 0, len(inv.Files))
	for _, f := range inv.Files {
		allPaths = append(allPaths, f.Path)
	}
	tsResolver := typescript.NewResolver(inv.Root, allPaths)
	packExtractors := registry.NewPackExtractors(inv.Root, allPaths)

	// Separate entries by language for accurate progress reporting and rule inputs.
	var (
		goEntries    []InventoryEntry
		tsEntries    []InventoryEntry
		otherEntries []InventoryEntry
		sqlEntries   []InventoryEntry
		fileRecords  = make([]FileRecord, 0, len(inv.Files))
	)
	for _, entry := range inv.Files {
		modDir := ""
		if entry.Language == "go" {
			if m, ok := inv.MatchGoModule(entry.Path); ok {
				modDir = m.RelDir
			}
		}
		grp, pkg := GroupIDForPath(entry.Path, entry.Language, modDir)
		fileRecords = append(fileRecords, FileRecord{
			Path:     entry.Path,
			Language: entry.Language,
			Hash:     entry.Hash,
			Lines:    entry.Lines,
			Parsed:   entry.Parsed,
			GroupID:  grp,
			Pkg:      pkg,
		})
		if !entry.Parsed {
			continue
		}
		switch entry.Language {
		case "go":
			if !entry.IsTest {
				goEntries = append(goEntries, entry)
			}
		case "typescript", "tsx", "javascript":
			if !entry.IsTest {
				tsEntries = append(tsEntries, entry)
			}
		case "sql":
			sqlEntries = append(sqlEntries, entry)
		default:
			if !entry.IsTest {
				otherEntries = append(otherEntries, entry)
			}
		}
	}

	// Parallel extraction with bounded worker pool.
	workers := min(max(runtime.NumCPU(), 2), 8)
	var (
		mu             sync.Mutex
		extractedFiles = make([]registry.ExtractedFile, 0, len(goEntries)+len(tsEntries)+len(otherEntries))
		chiRoutes      []rules.ChiRoute
		tsSources      = map[string][]byte{}
		sqlSources     = map[string][]byte{}
	)

	// 1. Go files
	emitProgress(onProgress, BuildProgress{Phase: "go", Done: 0, Total: len(goEntries)})
	extractBatch(ctx, workers, goEntries, func(entry InventoryEntry) {
		src, readErr := readEntryBytes(inv.Root, entry)
		if readErr != nil {
			return
		}
		mod, _ := inv.MatchGoModule(entry.Path)
		ext := extractSingleFile(entry, mod, src, tsResolver, packExtractors)
		var rts []rules.ChiRoute
		if bytes.Contains(src, []byte("chi.Router")) || strings.Contains(entry.Path, "httpd") || strings.Contains(entry.Path, "router") || strings.Contains(entry.Path, "controller") || strings.Contains(entry.Path, "routes") {
			rts = rules.ExtractChiRoutes(entry.Path, ext.Package, src)
		}
		mu.Lock()
		extractedFiles = append(extractedFiles, ext)
		if len(rts) > 0 {
			chiRoutes = append(chiRoutes, rts...)
		}
		mu.Unlock()
	}, func(done int) {
		if done%100 == 0 || done == len(goEntries) {
			emitProgress(onProgress, BuildProgress{Phase: "go", Done: done, Total: len(goEntries)})
		}
	})

	// 2. TS/TSX/JS files
	emitProgress(onProgress, BuildProgress{Phase: "ts", Done: 0, Total: len(tsEntries)})
	extractBatch(ctx, workers, tsEntries, func(entry InventoryEntry) {
		src, readErr := readEntryBytes(inv.Root, entry)
		if readErr != nil {
			return
		}
		ext := extractSingleFile(entry, GoModuleInfo{}, src, tsResolver, packExtractors)
		keepSource := bytes.Contains(src, []byte("ipcMain")) ||
			bytes.Contains(src, []byte("ipcRenderer")) ||
			bytes.Contains(src, []byte("contextBridge")) ||
			bytes.Contains(src, []byte("_CHANNEL")) ||
			bytes.Contains(src, []byte("window.ao"))
		mu.Lock()
		extractedFiles = append(extractedFiles, ext)
		if keepSource {
			tsSources[entry.Path] = src
		}
		mu.Unlock()
	}, func(done int) {
		if done%150 == 0 || done == len(tsEntries) {
			emitProgress(onProgress, BuildProgress{Phase: "ts", Done: done, Total: len(tsEntries)})
		}
	})

	// 3. Other registered language packs
	extractBatch(ctx, workers, otherEntries, func(entry InventoryEntry) {
		src, readErr := readEntryBytes(inv.Root, entry)
		if readErr != nil {
			return
		}
		ext := extractSingleFile(entry, GoModuleInfo{}, src, tsResolver, packExtractors)
		mu.Lock()
		extractedFiles = append(extractedFiles, ext)
		mu.Unlock()
	}, nil)

	// 4. SQL files (migrations + sqlc queries)
	emitProgress(onProgress, BuildProgress{Phase: "sql", Done: 0, Total: len(sqlEntries)})
	for _, entry := range sqlEntries {
		if entry.IsTest {
			continue
		}
		if src, readErr := readEntryBytes(inv.Root, entry); readErr == nil {
			sqlSources[entry.Path] = src
		}
	}
	tables := rules.ExtractSQLMigrations(sqlSources)
	queries := rules.ExtractSQLCQueries(sqlSources)
	emitProgress(onProgress, BuildProgress{Phase: "sql", Done: len(tables), Total: len(tables)})

	// 5. Rule packs & Graph assembly
	emitProgress(onProgress, BuildProgress{Phase: "rules", Done: 0, Total: 1})
	storeCalls := rules.ExtractStoreQueryCalls(extractedFiles, queries)
	apiMatches := rules.MatchAPIClientCalls(extractedFiles, chiRoutes)
	ipcChannels := rules.ExtractElectronIPC(tsSources)
	outsideMatches := rules.MatchOutsideSystems(extractedFiles)
	packIntra := registry.CollectPostExtractEdges(extractedFiles)

	nodes, edges, stats := assembleGraph(
		fileRecords, extractedFiles, existingRules,
		tables, queries, storeCalls, chiRoutes, apiMatches, ipcChannels, outsideMatches, packIntra,
	)

	if err := st.ReplaceAllFacts(ctx, fileRecords, nodes, edges); err != nil {
		return BuildSummary{}, fmt.Errorf("persist facts: %w", err)
	}
	if err := RecomputeRollups(ctx, st); err != nil {
		return BuildSummary{}, fmt.Errorf("recompute rollups: %w", err)
	}

	branch, commit := readGitHead(ctx, inv.Root)
	groupedByFolder := stats.goPackages > LargeRepoPackageThreshold || stats.totalPackages > 650

	metaPairs := map[string]string{
		"branch":            branch,
		"commit":            commit,
		"go_packages":       strconv.Itoa(stats.goPackages),
		"ts_files":          strconv.Itoa(stats.tsFiles),
		"go_imports":        strconv.Itoa(stats.goImports),
		"routes_count":      strconv.Itoa(len(chiRoutes)),
		"tables_count":      strconv.Itoa(len(tables)),
		"total_packages":    strconv.Itoa(stats.totalPackages),
		"grouped_by_folder": strconv.FormatBool(groupedByFolder),
		"built_at":          time.Now().UTC().Format(time.RFC3339),
	}
	for k, v := range metaPairs {
		if err := st.SetMeta(ctx, k, v); err != nil {
			return BuildSummary{}, err
		}
	}
	emitProgress(onProgress, BuildProgress{Phase: "done", Done: 1, Total: 1})

	return BuildSummary{
		Branch:          branch,
		Commit:          commit,
		GoPackages:      stats.goPackages,
		TSFiles:         stats.tsFiles,
		GoImports:       stats.goImports,
		RoutesCount:     len(chiRoutes),
		TablesCount:     len(tables),
		TotalPackages:   stats.totalPackages,
		GroupedByFolder: groupedByFolder,
		Duration:        time.Since(start),
	}, nil
}

func readEntryBytes(root string, entry InventoryEntry) ([]byte, error) {
	if len(entry.Content) > 0 {
		return entry.Content, nil
	}
	return os.ReadFile(filepath.Join(root, filepath.FromSlash(entry.Path)))
}

type graphBuildStats struct {
	goPackages    int
	tsFiles       int
	goImports     int
	totalPackages int
}

func assembleGraph(
	fileRecords []FileRecord,
	extracted []registry.ExtractedFile,
	layerRules []LayerRule,
	tables []rules.TableSchema,
	queries []rules.SQLCQuery,
	storeCalls []rules.StoreQueryCall,
	chiRoutes []rules.ChiRoute,
	apiMatches []rules.APIClientMatch,
	ipcChannels []rules.IPCChannel,
	outsideMatches []rules.OutsideMatch,
	packIntra []registry.IntraModuleEdge,
) ([]NodeRecord, []EdgeRecord, graphBuildStats) {
	nodeMap := map[string]NodeRecord{}
	addNode := func(n NodeRecord) {
		if _, exists := nodeMap[n.ID]; !exists {
			nodeMap[n.ID] = n
		}
	}

	type edgeKey struct {
		kind   EdgeKind
		fromID string
		toID   string
	}
	edgeMap := map[edgeKey]*EdgeRecord{}
	addEdge := func(e EdgeRecord) {
		if e.FromID == "" || e.ToID == "" || e.FromID == e.ToID {
			return
		}
		k := edgeKey{kind: e.Kind, fromID: e.FromID, toID: e.ToID}
		existing, ok := edgeMap[k]
		if !ok {
			edgeMap[k] = &e
			return
		}
		existing.Count++
		if e.Precision == PrecisionResolved {
			existing.Precision = PrecisionResolved
		}
		if len(existing.Evidence) < 50 {
			existing.Evidence = append(existing.Evidence, e.Evidence...)
		}
	}

	resolveLayer := func(groupID, pathHint string) string {
		l, matched, _ := MatchLayerRule(groupID, layerRules)
		if matched == "" && pathHint != "" {
			l, _, _ = MatchLayerRule(pathHint, layerRules)
		}
		return l
	}

	// File nodes & package nodes.
	pkgLines := map[string]int{}
	pkgFiles := map[string]int{}
	pkgGroup := map[string]string{}
	pkgLang := map[string]string{}
	pkgFilePaths := map[string][]string{}
	fileByPath := map[string]FileRecord{}
	goPkgSet := map[string]bool{}
	var stats graphBuildStats

	for _, f := range fileRecords {
		fileByPath[f.Path] = f
		addNode(fileNode(f, resolveLayer(f.GroupID, f.Path)))
		if f.Language == "go" && !isTestFilePath(f.Path) {
			goPkgSet[f.Pkg] = true
		}
		if (f.Language == "typescript" || f.Language == "tsx") && strings.HasPrefix(f.Path, "frontend/src/") && !isTestFilePath(f.Path) {
			stats.tsFiles++
		}
		if f.Pkg != "" && !isTestFilePath(f.Path) {
			pkgLines[f.Pkg] += f.Lines
			pkgFiles[f.Pkg]++
			pkgGroup[f.Pkg] = f.GroupID
			pkgFilePaths[f.Pkg] = append(pkgFilePaths[f.Pkg], f.Path)
			if pkgLang[f.Pkg] == "" {
				pkgLang[f.Pkg] = f.Language
			}
		}
	}
	stats.goPackages = len(goPkgSet)
	stats.totalPackages = len(pkgFiles)

	for pkg, lines := range pkgLines {
		grp := pkgGroup[pkg]
		addNode(packageNode(pkg, grp, resolveLayer(grp, pkg), pkgLang[pkg], pkgFiles[pkg], lines, pkgFilePaths[pkg]))
	}

	// Symbol index for call resolution: (pkg, symName) -> nodeID, and shortName -> []nodeID
	symIdx := newSymbolIndex()
	goPkgImportSeen := map[string]bool{}
	fileExists := func(p string) bool {
		_, ok := fileByPath[p]
		return ok
	}

	for _, f := range extracted {
		frec := fileByPath[f.Path]
		layer := resolveLayer(frec.GroupID, f.Path)

		for _, s := range f.Symbols {
			symNode := symbolNode(f, s, frec.Pkg, frec.GroupID, layer)
			addNode(symNode)
			symIdx.add(symNode, f.Package)
		}

		for _, e := range importEdges(f, fileExists) {
			if f.Language == "go" && !goPkgImportSeen[e.FromID+"->"+e.ToID] {
				goPkgImportSeen[e.FromID+"->"+e.ToID] = true
				stats.goImports++
			}
			addEdge(e)
		}
	}

	// Language-pack intra-module syntactic edges
	for _, pe := range packIntra {
		addEdge(newEdge(EdgeKindImport, "file:"+pe.FromFile, "file:"+pe.ToFile, PrecisionSyntactic, pe.Language, EvidenceRecord{
			FilePath: pe.FromFile,
			Line:     pe.Line,
			Detail:   "references " + pe.Symbol,
		}))
	}

	// Call edges across extracted symbols
	for _, f := range extracted {
		for _, ce := range symIdx.resolveCalls(f) {
			addEdge(ce)
		}
	}

	// SQL tables
	for _, tbl := range tables {
		metaBytes, _ := json.Marshal(map[string]any{"columns": tbl.Columns, "addedColumns": tbl.AddedColumns})
		addNode(NodeRecord{
			ID:        "table:" + tbl.Name,
			Kind:      NodeKindTable,
			Name:      tbl.Name,
			Path:      tbl.FilePath,
			LineStart: tbl.Line,
			Precision: PrecisionResolved,
			Source:    "sql-migration",
			Pkg:       path.Dir(tbl.FilePath),
			GroupID:   "internal/storage",
			Layer:     "storage",
			MetaJSON:  string(metaBytes),
		})
	}

	// sqlc queries -> table edges
	for _, q := range queries {
		qid := "query:" + q.Name
		metaBytes, _ := json.Marshal(map[string]any{"verb": q.Verb, "isWrite": q.IsWrite, "table": q.Table, "kind": q.Kind})
		addNode(NodeRecord{
			ID:        qid,
			Kind:      NodeKindQuery,
			Name:      q.Name,
			Path:      q.FilePath,
			LineStart: q.Line,
			Precision: PrecisionResolved,
			Source:    "sqlc",
			Pkg:       path.Dir(q.FilePath),
			GroupID:   "internal/storage",
			Layer:     "storage",
			MetaJSON:  string(metaBytes),
		})
		if q.Table != "" {
			edgeKind := EdgeKindRead
			if q.IsWrite {
				edgeKind = EdgeKindWrite
			}
			addEdge(newEdge(edgeKind, qid, "table:"+q.Table, PrecisionResolved, "sqlc", EvidenceRecord{
				FilePath: q.FilePath,
				Line:     q.Line,
				Detail:   q.Verb + " " + q.Table,
			}))
		}
	}

	// Go store calls -> sqlc query edges
	for _, sc := range storeCalls {
		addEdge(storeQueryEdge(sc))
	}

	// Chi routes -> handler symbol edges
	for _, rt := range chiRoutes {
		rid := "route:" + rt.NormalizedKey
		metaBytes, _ := json.Marshal(map[string]any{"method": rt.Method, "path": rt.Path, "handler": rt.Handler})
		addNode(NodeRecord{
			ID:        rid,
			Kind:      NodeKindRoute,
			Name:      rt.Method + " " + rt.Path,
			Path:      rt.FilePath,
			LineStart: rt.Line,
			Precision: PrecisionResolved,
			Source:    "chi",
			Pkg:       rt.Pkg,
			GroupID:   "internal/httpd",
			Layer:     "entry",
			MetaJSON:  string(metaBytes),
		})
		if rt.Handler != "" {
			handlerID := ""
			if id, ok := symIdx.pkgSymID[rt.Pkg+"::"+rt.Handler]; ok {
				handlerID = id
			} else {
				short := rt.Handler
				if idx := strings.LastIndex(short, "."); idx >= 0 {
					short = short[idx+1:]
				}
				for _, cand := range symIdx.shortSymIDs[short] {
					if nodeMap[cand].Pkg == rt.Pkg {
						handlerID = cand
						break
					}
				}
			}
			if handlerID != "" {
				addEdge(newEdge(EdgeKindRoute, rid, handlerID, PrecisionResolved, "chi", EvidenceRecord{
					FilePath: rt.FilePath,
					Line:     rt.Line,
					Detail:   "dispatches to " + rt.Handler,
				}))
			}
		}
	}

	// TS apiClient -> chi route edges
	for _, am := range apiMatches {
		addEdge(symIdx.apiClientEdge(am))
	}

	// Electron IPC nodes & edges
	for _, ch := range ipcChannels {
		ipcID := "ipc:" + ch.Channel
		metaBytes, _ := json.Marshal(ch)
		addNode(NodeRecord{
			ID:        ipcID,
			Kind:      NodeKindIPC,
			Name:      ch.Channel,
			Path:      ch.MainFile,
			LineStart: ch.MainLine,
			Precision: PrecisionResolved,
			Source:    "electron-ipc",
			Pkg:       path.Dir(ch.MainFile),
			GroupID:   "main",
			Layer:     "desktop",
			MetaJSON:  string(metaBytes),
		})
		if ch.RendererFile != "" {
			addEdge(ipcRendererEdge(ch.Channel, ch.RendererFile, ch.RendererLine))
		}
	}

	// Outside systems nodes & edges
	outsideCounts := map[string]int{}
	hasNode := func(id string) bool {
		_, ok := nodeMap[id]
		return ok
	}
	for _, om := range outsideMatches {
		outsideCounts[om.OutsideID]++
		node, edge := outsideFacts(om, hasNode)
		addNode(node)
		addEdge(edge)
	}
	// Enrich agent-clis detail with exact harness package count if detected.
	if n, ok := nodeMap["outside:agent-clis"]; ok && outsideCounts["outside:agent-clis"] > 0 {
		n.Path = fmt.Sprintf("%d harnesses", outsideCounts["outside:agent-clis"])
		nodeMap["outside:agent-clis"] = n
	}

	nodes := make([]NodeRecord, 0, len(nodeMap))
	for _, n := range nodeMap {
		nodes = append(nodes, n)
	}
	sort.Slice(nodes, func(i, j int) bool { return nodes[i].ID < nodes[j].ID })

	edges := make([]EdgeRecord, 0, len(edgeMap))
	for _, e := range edgeMap {
		edges = append(edges, *e)
	}
	sort.Slice(edges, func(i, j int) bool {
		if edges[i].Kind != edges[j].Kind {
			return edges[i].Kind < edges[j].Kind
		}
		return edges[i].FromID+edges[i].ToID < edges[j].FromID+edges[j].ToID
	})

	return nodes, edges, stats
}

func symbolNodeID(lang, pkg, filePath, symName string) string {
	if lang == "go" {
		return "sym:" + pkg + ":" + symName
	}
	return "sym:" + filePath + ":" + symName
}

type symbolOwner struct {
	pkg, path string
}

type symbolIndex struct {
	pkgSymID    map[string]string
	fileSymID   map[string]string
	shortSymIDs map[string][]string
	owners      map[string]symbolOwner
}

func newSymbolIndex() *symbolIndex {
	return &symbolIndex{
		pkgSymID:    map[string]string{},
		fileSymID:   map[string]string{},
		shortSymIDs: map[string][]string{},
		owners:      map[string]symbolOwner{},
	}
}

func (idx *symbolIndex) add(n NodeRecord, pkgOverride string) {
	pkg := pkgOverride
	if pkg == "" {
		pkg = n.Pkg
	}
	idx.owners[n.ID] = symbolOwner{pkg: n.Pkg, path: n.Path}
	if pkg != "" {
		idx.pkgSymID[pkg+"::"+n.Name] = n.ID
	}
	if n.Path != "" {
		idx.fileSymID[n.Path+"::"+n.Name] = n.ID
	}
	short := n.Name
	if i := strings.LastIndex(short, "."); i >= 0 {
		short = short[i+1:]
	}
	if len(idx.shortSymIDs[short]) < 12 {
		idx.shortSymIDs[short] = append(idx.shortSymIDs[short], n.ID)
	}
}

func (idx *symbolIndex) resolveCalls(f registry.ExtractedFile) []EdgeRecord {
	var out []EdgeRecord
	var impSet map[string]bool
	for _, c := range f.Calls {
		callerID := symbolNodeID(f.Language, f.Package, f.Path, c.CallerSymbol)
		if c.CallerSymbol == "" {
			callerID = "file:" + f.Path
		}
		targetID := ""
		prec := Precision(c.Precision)
		if c.TargetPkg != "" {
			if id, ok := idx.pkgSymID[c.TargetPkg+"::"+c.CalleeName]; ok {
				targetID = id
			} else if id, ok := idx.fileSymID[c.TargetPkg+"::"+c.CalleeName]; ok {
				targetID = id
			} else {
				for _, cand := range idx.shortSymIDs[c.CalleeName] {
					if owner := idx.owners[cand]; owner.pkg == c.TargetPkg || owner.path == c.TargetPkg {
						targetID = cand
						break
					}
				}
			}
		}
		if targetID == "" && c.CalleeName != "" {
			cands := idx.shortSymIDs[c.CalleeName]
			if len(cands) == 1 {
				targetID = cands[0]
				prec = PrecisionSyntactic
			} else if len(cands) > 1 {
				if impSet == nil {
					impSet = map[string]bool{}
					for _, imp := range f.Imports {
						if !imp.External && imp.Resolved != "" {
							impSet[imp.Resolved] = true
						}
					}
				}
				for _, cand := range cands {
					owner := idx.owners[cand]
					if impSet[owner.pkg] || impSet[owner.path] {
						targetID = cand
						break
					}
				}
			}
		}
		if targetID != "" && callerID != targetID {
			out = append(out, newEdge(EdgeKindCall, callerID, targetID, prec, f.Language, EvidenceRecord{
				FilePath: f.Path,
				Line:     c.Line,
				Detail:   "calls " + c.CalleeName,
			}))
		}
	}
	return out
}

func extractBatch(ctx context.Context, workers int, entries []InventoryEntry, fn func(InventoryEntry), onDone func(int)) {
	if len(entries) == 0 {
		return
	}
	ch := make(chan InventoryEntry, len(entries))
	for _, e := range entries {
		ch <- e
	}
	close(ch)

	var (
		wg     sync.WaitGroup
		doneMu sync.Mutex
		done   int
	)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for entry := range ch {
				if ctx.Err() != nil {
					return
				}
				fn(entry)
				if onDone != nil {
					doneMu.Lock()
					done++
					d := done
					doneMu.Unlock()
					onDone(d)
				}
			}
		}()
	}
	wg.Wait()
}

func emitProgress(cb func(BuildProgress), p BuildProgress) {
	if cb != nil {
		cb(p)
	}
}

func readGitHead(ctx context.Context, root string) (branch, commit string) {
	bCmd := process.CommandContext(ctx, "git", "rev-parse", "--abbrev-ref", "HEAD")
	bCmd.Dir = root
	if out, err := bCmd.Output(); err == nil {
		branch = strings.TrimSpace(string(out))
	}
	cCmd := process.CommandContext(ctx, "git", "rev-parse", "--short", "HEAD")
	cCmd.Dir = root
	if out, err := cCmd.Output(); err == nil {
		commit = strings.TrimSpace(string(out))
	}
	return branch, commit
}
