// Fork addition (Map): full & incremental codemap builder coordinating inventory,
// language extractors, rule packs, layer assignment, and rollup persistence.
package codemap

import (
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

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/dart"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/golang"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/kotlin"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/swift"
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
	dartResolver := dart.NewResolver(inv.Root, allPaths)
	swiftResolver := swift.NewResolver(inv.Root)
	kotlinResolver := kotlin.NewResolver(allPaths)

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
		abs := filepath.Join(inv.Root, filepath.FromSlash(entry.Path))
		src, readErr := os.ReadFile(abs)
		if readErr != nil {
			return
		}
		mod, _ := inv.MatchGoModule(entry.Path)
		ext, _ := golang.ExtractFile(mod.RelDir, mod.ModulePath, entry.Path, src)
		var rts []rules.ChiRoute
		if strings.Contains(entry.Path, "httpd") || strings.Contains(entry.Path, "router") || strings.Contains(entry.Path, "controller") || strings.Contains(entry.Path, "routes") {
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
		abs := filepath.Join(inv.Root, filepath.FromSlash(entry.Path))
		src, readErr := os.ReadFile(abs)
		if readErr != nil {
			return
		}
		ext, _ := typescript.ExtractFile(entry.Language, entry.Path, src, tsResolver)
		keepSource := strings.Contains(entry.Path, "preload") || strings.Contains(entry.Path, "/main/") || strings.HasSuffix(entry.Path, "/main.ts") || strings.Contains(entry.Path, "/shared/") || strings.Contains(entry.Path, "crew-daemon-client")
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

	// 3. Other supported languages (Dart, Swift, Kotlin)
	extractBatch(ctx, workers, otherEntries, func(entry InventoryEntry) {
		abs := filepath.Join(inv.Root, filepath.FromSlash(entry.Path))
		src, readErr := os.ReadFile(abs)
		if readErr != nil {
			return
		}
		var ext registry.ExtractedFile
		switch entry.Language {
		case "dart":
			ext, _ = dart.ExtractFile(entry.Path, src, dartResolver)
		case "swift":
			ext, _ = swift.ExtractFile(entry.Path, src, swiftResolver)
		case "kotlin":
			ext, _ = kotlin.ExtractFile(entry.Path, src, kotlinResolver)
		default:
			return
		}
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
		abs := filepath.Join(inv.Root, filepath.FromSlash(entry.Path))
		if src, readErr := os.ReadFile(abs); readErr == nil {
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
	swiftIntra := swift.ResolveIntraModuleEdges(extractedFiles)

	nodes, edges, stats := assembleGraph(
		fileRecords, extractedFiles, existingRules,
		tables, queries, storeCalls, chiRoutes, apiMatches, ipcChannels, outsideMatches, swiftIntra,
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
	swiftIntra []swift.IntraModuleEdge,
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
	addEdge := func(kind EdgeKind, fromID, toID string, prec Precision, source string, ev EvidenceRecord) {
		if fromID == "" || toID == "" || fromID == toID {
			return
		}
		k := edgeKey{kind: kind, fromID: fromID, toID: toID}
		existing, ok := edgeMap[k]
		if !ok {
			edgeMap[k] = &EdgeRecord{
				Kind:      kind,
				FromID:    fromID,
				ToID:      toID,
				Count:     1,
				Precision: prec,
				Source:    source,
				Evidence:  []EvidenceRecord{ev},
			}
			return
		}
		existing.Count++
		if prec == PrecisionResolved {
			existing.Precision = PrecisionResolved
		}
		if len(existing.Evidence) < 50 {
			existing.Evidence = append(existing.Evidence, ev)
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
	fileByPath := map[string]FileRecord{}
	goPkgSet := map[string]bool{}
	var stats graphBuildStats

	for _, f := range fileRecords {
		fileByPath[f.Path] = f
		layer := resolveLayer(f.GroupID, f.Path)
		addNode(NodeRecord{
			ID:        "file:" + f.Path,
			Kind:      NodeKindFile,
			Name:      path.Base(f.Path),
			Path:      f.Path,
			LineStart: 1,
			LineEnd:   f.Lines,
			Precision: PrecisionResolved,
			Source:    f.Language,
			Pkg:       f.Pkg,
			GroupID:   f.GroupID,
			Layer:     layer,
		})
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
			if pkgLang[f.Pkg] == "" {
				pkgLang[f.Pkg] = f.Language
			}
		}
	}
	stats.goPackages = len(goPkgSet)
	stats.totalPackages = len(pkgFiles)

	for pkg, lines := range pkgLines {
		grp := pkgGroup[pkg]
		layer := resolveLayer(grp, pkg)
		metaBytes, _ := json.Marshal(map[string]any{"files": pkgFiles[pkg], "lines": lines, "language": pkgLang[pkg]})
		addNode(NodeRecord{
			ID:        "pkg:" + pkg,
			Kind:      NodeKindPackage,
			Name:      pkg,
			Path:      pkg,
			LineStart: 1,
			LineEnd:   lines,
			Precision: PrecisionResolved,
			Source:    pkgLang[pkg],
			Pkg:       pkg,
			GroupID:   grp,
			Layer:     layer,
			MetaJSON:  string(metaBytes),
		})
	}

	// Symbol index for call resolution: (pkg, symName) -> nodeID, and shortName -> []nodeID
	pkgSymID := map[string]string{}
	fileSymID := map[string]string{}
	shortSymIDs := map[string][]string{}
	goPkgImportSeen := map[string]bool{}

	for _, f := range extracted {
		frec := fileByPath[f.Path]
		layer := resolveLayer(frec.GroupID, f.Path)

		for _, s := range f.Symbols {
			symID := symbolNodeID(f.Language, f.Package, f.Path, s.Name)
			metaBytes, _ := json.Marshal(map[string]any{"symbolKind": s.Kind, "signature": s.Signature, "exported": s.Exported})
			addNode(NodeRecord{
				ID:        symID,
				Kind:      NodeKindSymbol,
				Name:      s.Name,
				Path:      f.Path,
				LineStart: s.LineStart,
				LineEnd:   s.LineEnd,
				Precision: PrecisionResolved,
				Source:    f.Language,
				Pkg:       frec.Pkg,
				GroupID:   frec.GroupID,
				Layer:     layer,
				MetaJSON:  string(metaBytes),
			})
			pkgSymID[f.Package+"::"+s.Name] = symID
			fileSymID[f.Path+"::"+s.Name] = symID
			short := s.Name
			if idx := strings.LastIndex(short, "."); idx >= 0 {
				short = short[idx+1:]
			}
			if len(shortSymIDs[short]) < 12 {
				shortSymIDs[short] = append(shortSymIDs[short], symID)
			}
		}

		// Import edges
		for _, imp := range f.Imports {
			if imp.External || imp.Resolved == "" {
				continue
			}
			if f.Language == "go" {
				fromPkgID := "pkg:" + f.Package
				toPkgID := "pkg:" + imp.Resolved
				if !goPkgImportSeen[f.Package+"->"+imp.Resolved] {
					goPkgImportSeen[f.Package+"->"+imp.Resolved] = true
					stats.goImports++
				}
				addEdge(EdgeKindImport, fromPkgID, toPkgID, PrecisionResolved, "go/ast", EvidenceRecord{
					FilePath: f.Path,
					Line:     imp.Line,
					Detail:   "imports " + imp.Resolved,
				})
			} else {
				fromID := "file:" + f.Path
				toID := "file:" + imp.Resolved
				if _, exists := fileByPath[imp.Resolved]; !exists {
					toID = "pkg:" + imp.Resolved
				}
				addEdge(EdgeKindImport, fromID, toID, Precision(imp.Precision), f.Language, EvidenceRecord{
					FilePath: f.Path,
					Line:     imp.Line,
					Detail:   "imports " + imp.RawPath,
				})
			}
		}
	}

	// Swift intra-module syntactic edges
	for _, se := range swiftIntra {
		addEdge(EdgeKindImport, "file:"+se.FromFile, "file:"+se.ToFile, PrecisionSyntactic, "swift", EvidenceRecord{
			FilePath: se.FromFile,
			Line:     se.Line,
			Detail:   "references " + se.Symbol,
		})
	}

	// Call edges across extracted symbols
	for _, f := range extracted {
		for _, c := range f.Calls {
			callerID := symbolNodeID(f.Language, f.Package, f.Path, c.CallerSymbol)
			if c.CallerSymbol == "" {
				callerID = "file:" + f.Path
			}
			targetID := ""
			prec := Precision(c.Precision)
			if c.TargetPkg != "" {
				if id, ok := pkgSymID[c.TargetPkg+"::"+c.CalleeName]; ok {
					targetID = id
				} else if id, ok := fileSymID[c.TargetPkg+"::"+c.CalleeName]; ok {
					targetID = id
				} else {
					// Look for receiver method in target package (e.g. Service.ApprovePlan or Store.ApproveCrewJob)
					for _, cand := range shortSymIDs[c.CalleeName] {
						if cn, ok := nodeMap[cand]; ok && (cn.Pkg == c.TargetPkg || cn.Path == c.TargetPkg) {
							targetID = cand
							break
						}
					}
				}
			}
			if targetID == "" && c.CalleeName != "" {
				cands := shortSymIDs[c.CalleeName]
				if len(cands) == 1 {
					targetID = cands[0]
					prec = PrecisionSyntactic
				} else if len(cands) > 1 {
					// Prefer match in an imported package/file of this file.
					impSet := map[string]bool{}
					for _, imp := range f.Imports {
						if !imp.External && imp.Resolved != "" {
							impSet[imp.Resolved] = true
						}
					}
					for _, cand := range cands {
						cn := nodeMap[cand]
						if impSet[cn.Pkg] || impSet[cn.Path] {
							targetID = cand
							break
						}
					}
				}
			}
			if targetID != "" && callerID != targetID {
				addEdge(EdgeKindCall, callerID, targetID, prec, f.Language, EvidenceRecord{
					FilePath: f.Path,
					Line:     c.Line,
					Detail:   "calls " + c.CalleeName,
				})
			}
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
			addEdge(edgeKind, qid, "table:"+q.Table, PrecisionResolved, "sqlc", EvidenceRecord{
				FilePath: q.FilePath,
				Line:     q.Line,
				Detail:   q.Verb + " " + q.Table,
			})
		}
	}

	// Go store calls -> sqlc query edges
	for _, sc := range storeCalls {
		fromID := symbolNodeID("go", sc.StorePkg, sc.FilePath, sc.StoreSymbol)
		if sc.StoreSymbol == "" {
			fromID = "file:" + sc.FilePath
		}
		addEdge(EdgeKindQuery, fromID, "query:"+sc.QueryName, PrecisionResolved, "sqlc-store", EvidenceRecord{
			FilePath: sc.FilePath,
			Line:     sc.Line,
			Detail:   "calls " + sc.QueryName,
		})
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
			if id, ok := pkgSymID[rt.Pkg+"::"+rt.Handler]; ok {
				handlerID = id
			} else {
				short := rt.Handler
				if idx := strings.LastIndex(short, "."); idx >= 0 {
					short = short[idx+1:]
				}
				for _, cand := range shortSymIDs[short] {
					if nodeMap[cand].Pkg == rt.Pkg {
						handlerID = cand
						break
					}
				}
			}
			if handlerID != "" {
				addEdge(EdgeKindRoute, rid, handlerID, PrecisionResolved, "chi", EvidenceRecord{
					FilePath: rt.FilePath,
					Line:     rt.Line,
					Detail:   "dispatches to " + rt.Handler,
				})
			}
		}
	}

	// TS apiClient -> chi route edges
	for _, am := range apiMatches {
		fromID := "file:" + am.FromFile
		if am.CallerSymbol != "" {
			if id, ok := fileSymID[am.FromFile+"::"+am.CallerSymbol]; ok {
				fromID = id
			} else {
				fromID = symbolNodeID("typescript", path.Dir(am.FromFile), am.FromFile, am.CallerSymbol)
			}
		}
		addEdge(EdgeKindHTTP, fromID, "route:"+am.Route.NormalizedKey, PrecisionResolved, "api-client", EvidenceRecord{
			FilePath: am.FromFile,
			Line:     am.Line,
			Detail:   am.Method + " " + am.RawPath,
		})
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
			addEdge(EdgeKindIPC, "file:"+ch.RendererFile, ipcID, PrecisionResolved, "electron-ipc", EvidenceRecord{
				FilePath: ch.RendererFile,
				Line:     ch.RendererLine,
				Detail:   "IPC " + ch.Channel,
			})
		}
	}

	// Outside systems nodes & edges
	outsideCounts := map[string]int{}
	for _, om := range outsideMatches {
		outsideCounts[om.OutsideID]++
		addNode(NodeRecord{
			ID:        om.OutsideID,
			Kind:      NodeKindOutside,
			Name:      om.OutsideName,
			Path:      om.Detail,
			Precision: PrecisionResolved,
			Source:    "outside-catalogue",
			GroupID:   "outside",
			Layer:     "outside",
		})
		fromID := "pkg:" + om.FromPkg
		if _, ok := nodeMap[fromID]; !ok {
			fromID = "file:" + om.FromFile
		}
		addEdge(EdgeKindOutside, fromID, om.OutsideID, PrecisionResolved, "outside-catalogue", EvidenceRecord{
			FilePath: om.FromFile,
			Line:     om.Line,
			Detail:   om.Evidence,
		})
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
