// Fork addition (Map): branch diff grouping and reverse-import blast radius computation.
package codemap

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
	"github.com/aoagents/agent-orchestrator/backend/internal/process"
)

func validateGitRef(ref string) error {
	trimmed := strings.TrimSpace(ref)
	if trimmed == "" {
		return nil
	}
	if strings.HasPrefix(trimmed, "-") {
		return fmt.Errorf("invalid git ref %q: cannot start with '-'", trimmed)
	}
	for _, r := range trimmed {
		if r <= 0x20 || r == 0x7f {
			return fmt.Errorf("invalid git ref %q: contains whitespace or control character", trimmed)
		}
	}
	return nil
}

// Changes runs git diff --numstat <base>...HEAD in the checkout, groups changes by layer/group/package,
// and computes blast radius from stored import edges.
func (s *Service) Changes(ctx context.Context, projectID, checkout, base string) (ChangesResponse, error) {
	entry, st, _, release, err := s.acquireEntry(ctx, projectID, checkout, true)
	if err != nil {
		return ChangesResponse{}, err
	}
	defer release()
	return ComputeChanges(ctx, st, entry.checkoutPath, base)
}

// ComputeChanges calculates diff groups and blast radius directly against a Store and checkout root.
func ComputeChanges(ctx context.Context, st *Store, root, base string) (ChangesResponse, error) {
	if err := validateGitRef(base); err != nil {
		return ChangesResponse{}, err
	}
	branch, _ := readGitHead(ctx, root)
	resolvedBase := resolveBaseRef(ctx, root, base, branch)
	if err := validateGitRef(resolvedBase); err != nil {
		return ChangesResponse{}, err
	}
	commitsAhead := countCommitsAhead(ctx, root, resolvedBase)

	rawDiff := runGitNumstat(ctx, root, resolvedBase)

	filesList, _ := st.ListFiles(ctx)
	fileByPath := make(map[string]FileRecord, len(filesList))
	for _, f := range filesList {
		fileByPath[f.Path] = f
	}
	rules, _ := st.ListLayerRules(ctx)
	invModules := discoverGoModulesFast(root)

	groupAgg := map[string]*ChangesGroup{}
	changedPkgSet := map[string]bool{}
	changedFileSet := map[string]bool{}
	diffFiles := make([]ChangesFile, 0, len(rawDiff))
	totalAdded, totalDeleted := 0, 0

	for _, row := range rawDiff {
		rel := filepath.ToSlash(row.path)
		frec, known := fileByPath[rel]
		grp := frec.GroupID
		pkg := frec.Pkg
		if !known {
			lang, _, _ := classifyFileLanguage(rel)
			modDir := ""
			if lang == "go" {
				for _, m := range invModules {
					if m == "" || strings.HasPrefix(rel, m+"/") {
						modDir = m
						break
					}
				}
			}
			grp, pkg = GroupIDForPath(rel, lang, modDir)
		}
		layer, matchedGlob, _ := MatchLayerRule(grp, rules)
		if matchedGlob == "" {
			layer, _, _ = MatchLayerRule(rel, rules)
		}

		totalAdded += row.added
		totalDeleted += row.deleted
		diffFiles = append(diffFiles, ChangesFile{
			Path:    rel,
			GroupID: grp,
			Pkg:     pkg,
			Layer:   layer,
			Added:   row.added,
			Deleted: row.deleted,
			Total:   row.added + row.deleted,
		})
		if pkg != "" {
			changedPkgSet[pkg] = true
		}
		changedFileSet[rel] = true
		if grp != "" {
			cg, ok := groupAgg[grp]
			if !ok {
				cg = &ChangesGroup{
					GroupID: grp,
					Label:   shortGroupLabel(grp),
					Layer:   layer,
				}
				groupAgg[grp] = cg
			}
			cg.Files++
			cg.Added += row.added
			cg.Deleted += row.deleted
			cg.Total += row.added + row.deleted
		}
	}

	// Compute reverse-import blast radius from stored import edges.
	importEdges, _ := st.ListEdges(ctx, "", "", EdgeKindImport)
	pkgNodes, _ := st.ListNodes(ctx, NodeKindPackage, "", "")
	fileNodes, _ := st.ListNodes(ctx, NodeKindFile, "", "")
	nodeGroup := map[string]string{}
	nodePkg := map[string]string{}
	for _, n := range pkgNodes {
		nodeGroup[n.ID] = n.GroupID
		nodePkg[n.ID] = n.Pkg
	}
	for _, n := range fileNodes {
		nodeGroup[n.ID] = n.GroupID
		nodePkg[n.ID] = n.Pkg
	}

	blastPkgSet := map[string]bool{}
	blastGroupSet := map[string]bool{}
	for _, e := range importEdges {
		toPkg := strings.TrimPrefix(e.ToID, "pkg:")
		toFile := strings.TrimPrefix(e.ToID, "file:")
		if !changedPkgSet[toPkg] && !changedFileSet[toFile] {
			continue
		}
		fromPkg := nodePkg[e.FromID]
		if fromPkg == "" {
			fromPkg = strings.TrimPrefix(e.FromID, "pkg:")
		}
		fromGrp := nodeGroup[e.FromID]
		if fromPkg != "" && !changedPkgSet[fromPkg] {
			blastPkgSet[fromPkg] = true
		}
		if fromGrp != "" && groupAgg[fromGrp] == nil {
			blastGroupSet[fromGrp] = true
		}
	}

	changedGroups := make([]ChangesGroup, 0, len(groupAgg))
	for _, g := range groupAgg {
		changedGroups = append(changedGroups, *g)
	}
	sort.Slice(changedGroups, func(i, j int) bool {
		if changedGroups[i].Total != changedGroups[j].Total {
			return changedGroups[i].Total > changedGroups[j].Total
		}
		return changedGroups[i].GroupID < changedGroups[j].GroupID
	})

	changedPackages := sortedKeys(changedPkgSet)
	blastPackages := sortedKeys(blastPkgSet)
	blastGroups := sortedKeys(blastGroupSet)

	// Build project-aware test commands covering changed areas based on actual repository manifests.
	var testCmds []string
	hasGo, hasTS := false, false
	goTestDirs := map[string]bool{}
	changedExts := map[string]bool{}
	for _, f := range diffFiles {
		lower := strings.ToLower(f.Path)
		ext := strings.ToLower(filepath.Ext(lower))
		if ext != "" {
			changedExts[ext] = true
		}
		switch {
		case strings.HasSuffix(lower, ".go"):
			hasGo = true
			if f.Pkg != "" && f.Pkg != "(root)" {
				goTestDirs["./"+f.Pkg] = true
			}
		case strings.HasSuffix(lower, ".ts"), strings.HasSuffix(lower, ".tsx"):
			hasTS = true
		}
	}
	if hasGo {
		goPrefix := ""
		if len(invModules) > 0 && invModules[0] != "" {
			goPrefix = "cd " + invModules[0] + " && "
		}
		dirs := sortedKeys(goTestDirs)
		if len(dirs) > 6 {
			testCmds = append(testCmds, goPrefix+"go test ./...")
		} else if len(dirs) > 0 {
			testCmds = append(testCmds, goPrefix+"go test "+strings.Join(dirs, " "))
		}
	}
	if hasTS {
		if _, err := os.Stat(filepath.Join(root, "frontend", "package.json")); err == nil {
			testCmds = append(testCmds, "cd frontend && npm run typecheck && npm test")
		} else if _, err := os.Stat(filepath.Join(root, "package.json")); err == nil {
			testCmds = append(testCmds, "npm test")
		}
	}
	for _, pack := range registry.RegisteredPacks() {
		if pack.MarkerFile == "" || pack.TestCommand == "" {
			continue
		}
		matched := false
		for _, ext := range pack.Extensions {
			if changedExts[strings.ToLower(ext)] {
				matched = true
				break
			}
		}
		if !matched {
			continue
		}
		if _, err := os.Stat(filepath.Join(root, pack.MarkerFile)); err == nil {
			testCmds = append(testCmds, pack.TestCommand)
		}
	}

	return ChangesResponse{
		Branch:            branch,
		Base:              resolvedBase,
		CommitsAhead:      commitsAhead,
		FilesChanged:      len(diffFiles),
		TotalAdded:        totalAdded,
		TotalDeleted:      totalDeleted,
		WorktreeName:      filepath.Base(root),
		ChangedGroups:     changedGroups,
		BlastRadiusGroups: blastGroups,
		BlastRadiusPkgs:   blastPackages,
		ChangedPackages:   changedPackages,
		Files:             diffFiles,
		TestCommands:      testCmds,
	}, nil
}

type numstatRow struct {
	path    string
	added   int
	deleted int
}

func resolveBaseRef(ctx context.Context, root, requested, branch string) string {
	if strings.TrimSpace(requested) != "" {
		return strings.TrimSpace(requested)
	}
	// Try upstream tracking ref first, then main, master, origin/main.
	candidates := []string{"main", "master", "origin/main", "origin/master"}
	if upCmd := process.CommandContext(ctx, "git", "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"); true {
		upCmd.Dir = root
		if out, err := upCmd.Output(); err == nil {
			if up := strings.TrimSpace(string(out)); up != "" && up != branch {
				candidates = append([]string{up}, candidates...)
			}
		}
	}
	for _, ref := range candidates {
		if ref == branch {
			continue
		}
		cmd := process.CommandContext(ctx, "git", "rev-parse", "--verify", "--quiet", ref)
		cmd.Dir = root
		if cmd.Run() == nil {
			return ref
		}
	}
	// Fallback to HEAD~1 if available, else HEAD.
	cmd := process.CommandContext(ctx, "git", "rev-parse", "--verify", "--quiet", "HEAD~1")
	cmd.Dir = root
	if cmd.Run() == nil {
		return "HEAD~1"
	}
	return "HEAD"
}

func countCommitsAhead(ctx context.Context, root, base string) int {
	if base == "" || base == "HEAD" {
		return 0
	}
	cmd := process.CommandContext(ctx, "git", "rev-list", "--count", base+"..HEAD")
	cmd.Dir = root
	out, err := cmd.Output()
	if err != nil {
		return 0
	}
	n, _ := strconv.Atoi(strings.TrimSpace(string(out)))
	return n
}

func runGitNumstat(ctx context.Context, root, base string) []numstatRow {
	merged := map[string]numstatRow{}
	parseInto := func(args ...string) {
		cmd := process.CommandContext(ctx, "git", args...)
		cmd.Dir = root
		out, err := cmd.Output()
		if err != nil {
			return
		}
		records := strings.Split(string(out), "\x00")
		for i := 0; i < len(records); i++ {
			fields := strings.SplitN(records[i], "\t", 3)
			if len(fields) < 3 {
				continue
			}
			add, _ := strconv.Atoi(fields[0])
			del, _ := strconv.Atoi(fields[1])
			p := fields[2]
			// With -z, a rename has an empty path here and its old and new paths in the next two records.
			if p == "" && i+2 < len(records) {
				p = records[i+2]
				i += 2
			}
			cur := merged[p]
			cur.path = p
			cur.added += add
			cur.deleted += del
			merged[p] = cur
		}
	}
	if base != "" && base != "HEAD" {
		parseInto("diff", "--numstat", "-z", base+"...HEAD", "--")
	}
	// Also include uncommitted working-tree changes against HEAD.
	parseInto("diff", "--numstat", "-z", "HEAD", "--")

	out := make([]numstatRow, 0, len(merged))
	for _, r := range merged {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].path < out[j].path })
	return out
}

func discoverGoModulesFast(root string) []string {
	var mods []string
	for _, rel := range []string{"backend/go.mod", "go.mod"} {
		if info, err := os.Stat(filepath.Join(root, rel)); err == nil && !info.IsDir() {
			dir := filepath.ToSlash(filepath.Dir(rel))
			if dir == "." {
				dir = ""
			}
			mods = append(mods, dir)
		}
	}
	return mods
}
