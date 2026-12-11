// Fork addition (Map): debounced workspace watcher and hash-diff incremental parser.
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
		if entry.Language == "sql" || strings.Contains(entry.Path, "controllers") || strings.Contains(entry.Path, "preload") {
			needRuleRefresh = true
		}
	}
	for oldPath := range oldHashes {
		if _, exists := currentByPath[oldPath]; !exists {
			deleted = append(deleted, oldPath)
			if strings.HasSuffix(oldPath, ".sql") {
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

	// If SQL migrations/queries or many files (>200) changed at once, do a clean full rebuild.
	if needRuleRefresh || totalChanged > 200 {
		_, err := BuildFull(ctx, st, root, nil)
		if err != nil {
			return IncrementalResult{}, err
		}
		return IncrementalResult{
			ChangedFiles:  totalChanged,
			AddedFiles:    len(added),
			ModifiedFiles: len(modified),
			DeletedFiles:  len(deleted),
			ChangedGroups: changedGroups,
			Duration:      time.Since(start),
		}, nil
	}

	// Delete removed files from the store.
	for _, delPath := range deleted {
		if err := st.DeleteFileFacts(ctx, delPath); err != nil {
			return IncrementalResult{}, err
		}
	}

	// Parse only added + modified files.
	toParse := make([]InventoryEntry, 0, len(added)+len(modified))
	toParse = append(toParse, added...)
	toParse = append(toParse, modified...)
	layerRules, err := st.ListLayerRules(ctx)
	if err != nil {
		return IncrementalResult{}, err
	}
	tsResolver := typescript.NewResolver(inv.Root, allPaths)
	packExtractors := registry.NewPackExtractors(inv.Root, allPaths)

	// Batch-check existing package nodes once before the parse loop.
	candidatePkgIDs := make([]string, 0, len(toParse))
	for _, entry := range toParse {
		modDir := ""
		if entry.Language == "go" {
			if m, ok := inv.MatchGoModule(entry.Path); ok {
				modDir = m.RelDir
			}
		}
		_, pkg := GroupIDForPath(entry.Path, entry.Language, modDir)
		if pkg != "" {
			candidatePkgIDs = append(candidatePkgIDs, "pkg:"+pkg)
		}
	}
	existingPkgNodes, _ := st.GetNodesByIDs(ctx, candidatePkgIDs)

	for _, entry := range toParse {
		if ctx.Err() != nil {
			return IncrementalResult{}, ctx.Err()
		}
		mod, hasMod := inv.MatchGoModule(entry.Path)
		modDir := ""
		if hasMod {
			modDir = mod.RelDir
		}
		grp, pkg := GroupIDForPath(entry.Path, entry.Language, modDir)
		layer, matchedGlob, _ := MatchLayerRule(grp, layerRules)
		if matchedGlob == "" {
			layer, _, _ = MatchLayerRule(entry.Path, layerRules)
		}

		frec := FileRecord{
			Path:     entry.Path,
			Language: entry.Language,
			Hash:     entry.Hash,
			Lines:    entry.Lines,
			Parsed:   entry.Parsed,
			GroupID:  grp,
			Pkg:      pkg,
		}
		nodes := []NodeRecord{{
			ID:        "file:" + entry.Path,
			Kind:      NodeKindFile,
			Name:      path.Base(entry.Path),
			Path:      entry.Path,
			LineStart: 1,
			LineEnd:   entry.Lines,
			Precision: PrecisionResolved,
			Source:    entry.Language,
			Pkg:       pkg,
			GroupID:   grp,
			Layer:     layer,
		}}
		var edges []EdgeRecord

		if entry.Parsed && !entry.IsTest {
			abs := filepath.Join(inv.Root, filepath.FromSlash(entry.Path))
			src, readErr := os.ReadFile(abs)
			if readErr == nil {
				ext := extractSingleFile(entry, mod, src, tsResolver, packExtractors)
				for _, s := range ext.Symbols {
					symID := symbolNodeID(ext.Language, ext.Package, ext.Path, s.Name)
					metaBytes, _ := json.Marshal(map[string]any{"symbolKind": s.Kind, "signature": s.Signature, "exported": s.Exported})
					nodes = append(nodes, NodeRecord{
						ID:        symID,
						Kind:      NodeKindSymbol,
						Name:      s.Name,
						Path:      ext.Path,
						LineStart: s.LineStart,
						LineEnd:   s.LineEnd,
						Precision: PrecisionResolved,
						Source:    ext.Language,
						Pkg:       pkg,
						GroupID:   grp,
						Layer:     layer,
						MetaJSON:  string(metaBytes),
					})
				}
				for _, imp := range ext.Imports {
					if imp.External || imp.Resolved == "" {
						continue
					}
					if ext.Language == "go" {
						edges = append(edges, EdgeRecord{
							Kind:      EdgeKindImport,
							FromID:    "pkg:" + ext.Package,
							ToID:      "pkg:" + imp.Resolved,
							Count:     1,
							Precision: PrecisionResolved,
							Source:    "go/ast",
							Evidence:  []EvidenceRecord{{FilePath: ext.Path, Line: imp.Line, Detail: "imports " + imp.Resolved}},
						})
					} else {
						edges = append(edges, EdgeRecord{
							Kind:      EdgeKindImport,
							FromID:    "file:" + ext.Path,
							ToID:      "file:" + imp.Resolved,
							Count:     1,
							Precision: Precision(imp.Precision),
							Source:    ext.Language,
							Evidence:  []EvidenceRecord{{FilePath: ext.Path, Line: imp.Line, Detail: "imports " + imp.RawPath}},
						})
					}
				}
				// Ensure package node exists for newly added packages.
				if pkg != "" {
					if _, exists := existingPkgNodes["pkg:"+pkg]; !exists {
						metaBytes, _ := json.Marshal(map[string]any{"files": 1, "lines": entry.Lines, "language": entry.Language})
						pkgNode := NodeRecord{
							ID:        "pkg:" + pkg,
							Kind:      NodeKindPackage,
							Name:      pkg,
							Path:      pkg,
							LineStart: 1,
							LineEnd:   entry.Lines,
							Precision: PrecisionResolved,
							Source:    entry.Language,
							Pkg:       pkg,
							GroupID:   grp,
							Layer:     layer,
							MetaJSON:  string(metaBytes),
						}
						nodes = append(nodes, pkgNode)
						existingPkgNodes["pkg:"+pkg] = pkgNode
					}
				}
				// Also extract outside system matches for changed file.
				for _, om := range rules.MatchOutsideSystems([]registry.ExtractedFile{ext}) {
					edges = append(edges, EdgeRecord{
						Kind:      EdgeKindOutside,
						FromID:    "file:" + om.FromFile,
						ToID:      om.OutsideID,
						Count:     1,
						Precision: PrecisionResolved,
						Source:    "outside-catalogue",
						Evidence:  []EvidenceRecord{{FilePath: om.FromFile, Line: om.Line, Detail: om.Evidence}},
					})
				}
			}
		}

		if err := st.UpsertFileFacts(ctx, frec, nodes, edges); err != nil {
			return IncrementalResult{}, err
		}
	}

	if err := RecomputeRollups(ctx, st); err != nil {
		return IncrementalResult{}, err
	}

	// Keep WAL size bounded during long-running soak sessions.
	st.mu.Lock()
	_, _ = st.db.ExecContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE)`)
	st.mu.Unlock()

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

	return IncrementalResult{
		ChangedFiles:  totalChanged,
		AddedFiles:    len(added),
		ModifiedFiles: len(modified),
		DeletedFiles:  len(deleted),
		ChangedGroups: changedGroups,
		Duration:      time.Since(start),
	}, nil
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
