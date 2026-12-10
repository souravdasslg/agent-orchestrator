package codemap

import (
	"bytes"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/odvcencio/gotreesitter"
)

type spikeStats struct {
	GoFiles         int
	GoPackages      int
	GoNodes         int
	GoImportEdges   int
	GoGroupEdges    int
	TSFiles         int
	TSNodes         int
	TSImportEdges   int
	Duration        time.Duration
	HeapAllocBytes  uint64
	TotalAllocBytes uint64
}

func runParseSpike(repoRoot string) (spikeStats, map[string]map[string]bool, error) {
	start := time.Now()
	runtime.GC()
	var mBefore runtime.MemStats
	runtime.ReadMemStats(&mBefore)

	cmd := exec.Command("git", "ls-files")
	cmd.Dir = repoRoot
	out, err := cmd.Output()
	if err != nil {
		return spikeStats{}, nil, fmt.Errorf("git ls-files: %w", err)
	}
	files := strings.Split(strings.TrimSpace(string(out)), "\n")

	modulePath := readGoModulePath(filepath.Join(repoRoot, "backend", "go.mod"))
	if modulePath == "" {
		modulePath = readGoModulePath(filepath.Join(repoRoot, "go.mod"))
	}

	var stats spikeStats
	goPkgSet := map[string]bool{}
	goPkgImports := map[string]map[string]bool{}
	goGroupEdges := map[string]bool{}

	fset := token.NewFileSet()
	tsParser := gotreesitter.NewParser(GrammarLanguage("typescript"))
	tsxParser := gotreesitter.NewParser(GrammarLanguage("tsx"))
	jsParser := gotreesitter.NewParser(GrammarLanguage("javascript"))

	for _, rel := range files {
		if rel == "" {
			continue
		}
		abs := filepath.Join(repoRoot, rel)
		ext := strings.ToLower(filepath.Ext(rel))
		switch ext {
		case ".go":
			if strings.HasSuffix(rel, "_test.go") {
				continue
			}
			if !strings.HasPrefix(rel, "backend/") && modulePath != "" && strings.HasSuffix(modulePath, "/backend") {
				continue
			}
			src, err := os.ReadFile(abs)
			if err != nil {
				continue
			}
			f, err := parser.ParseFile(fset, abs, src, 0)
			if err != nil {
				continue
			}
			stats.GoFiles++
			pkgRel := filepath.ToSlash(filepath.Dir(rel))
			pkgRel = strings.TrimPrefix(pkgRel, "backend/")
			if pkgRel == "backend" || pkgRel == "." {
				pkgRel = "(root)"
			}
			goPkgSet[pkgRel] = true
			if goPkgImports[pkgRel] == nil {
				goPkgImports[pkgRel] = map[string]bool{}
			}
			for _, decl := range f.Decls {
				switch d := decl.(type) {
				case *ast.FuncDecl:
					stats.GoNodes++
				case *ast.GenDecl:
					for _, spec := range d.Specs {
						if _, ok := spec.(*ast.TypeSpec); ok {
							stats.GoNodes++
						}
					}
				}
			}
			for _, imp := range f.Imports {
				target := strings.Trim(imp.Path.Value, `"`)
				if modulePath != "" && strings.HasPrefix(target, modulePath+"/") {
					targetRel := strings.TrimPrefix(target, modulePath+"/")
					if !goPkgImports[pkgRel][targetRel] {
						goPkgImports[pkgRel][targetRel] = true
						stats.GoImportEdges++
					}
					srcGroup := spikeGoGroup(pkgRel)
					dstGroup := spikeGoGroup(targetRel)
					if srcGroup != dstGroup {
						goGroupEdges[srcGroup+"->"+dstGroup] = true
					}
				}
			}
		case ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs":
			if strings.Contains(rel, "node_modules/") || strings.Contains(rel, "/dist/") || strings.HasSuffix(rel, ".d.ts") {
				continue
			}
			src, err := os.ReadFile(abs)
			if err != nil {
				continue
			}
			var p *gotreesitter.Parser
			var lang *gotreesitter.Language
			switch ext {
			case ".tsx", ".jsx":
				p = tsxParser
				lang = GrammarLanguage("tsx")
			case ".ts":
				p = tsParser
				lang = GrammarLanguage("typescript")
			default:
				p = jsParser
				lang = GrammarLanguage("javascript")
			}
			tree, err := p.Parse(src)
			if err != nil || tree == nil {
				continue
			}
			stats.TSFiles++
			walkTSCounts(tree.RootNode(), lang, &stats)
			tree.Release()
		}
	}

	stats.GoPackages = len(goPkgSet)
	stats.GoGroupEdges = len(goGroupEdges)
	stats.Duration = time.Since(start)
	var mAfter runtime.MemStats
	runtime.ReadMemStats(&mAfter)
	stats.HeapAllocBytes = mAfter.HeapAlloc
	stats.TotalAllocBytes = mAfter.TotalAlloc - mBefore.TotalAlloc
	return stats, goPkgImports, nil
}

func walkTSCounts(n *gotreesitter.Node, lang *gotreesitter.Language, stats *spikeStats) {
	if n == nil {
		return
	}
	switch n.Type(lang) {
	case "function_declaration", "method_definition", "class_declaration", "interface_declaration", "type_alias_declaration":
		stats.TSNodes++
	case "import_statement":
		stats.TSImportEdges++
	}
	count := n.NamedChildCount()
	for i := 0; i < count; i++ {
		walkTSCounts(n.NamedChild(i), lang, stats)
	}
}

func readGoModulePath(goModPath string) string {
	raw, err := os.ReadFile(goModPath)
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "module ") {
			return strings.TrimSpace(strings.TrimPrefix(line, "module "))
		}
	}
	return ""
}

func spikeGoGroup(pkg string) string {
	parts := strings.Split(pkg, "/")
	if len(parts) >= 2 && (parts[0] == "internal" || parts[0] == "pkg" || parts[0] == "cmd") {
		return parts[0] + "/" + parts[1]
	}
	return pkg
}

func compareWithGoList(goDir, modulePath string, parsed map[string]map[string]bool) (goListEdges, matched, onlyParsed, onlyGoList int, err error) {
	cmd := exec.Command("go", "list", "-json", "./...")
	cmd.Dir = goDir
	cmd.Env = append(os.Environ(), "GOPROXY=off")
	out, err := cmd.Output()
	if err != nil {
		return 0, 0, 0, 0, fmt.Errorf("go list: %w", err)
	}
	type listPkg struct {
		ImportPath string   `json:"ImportPath"`
		Imports    []string `json:"Imports"`
	}
	listEdges := map[string]bool{}
	dec := json.NewDecoder(bytes.NewReader(out))
	for {
		var p listPkg
		if err := dec.Decode(&p); err != nil {
			if err == io.EOF {
				break
			}
			return 0, 0, 0, 0, err
		}
		src := strings.TrimPrefix(p.ImportPath, modulePath+"/")
		if p.ImportPath == modulePath {
			src = "(root)"
		}
		for _, imp := range p.Imports {
			if strings.HasPrefix(imp, modulePath+"/") {
				dst := strings.TrimPrefix(imp, modulePath+"/")
				listEdges[src+"->"+dst] = true
			}
		}
	}
	parsedEdges := map[string]bool{}
	for src, dsts := range parsed {
		for dst := range dsts {
			parsedEdges[src+"->"+dst] = true
		}
	}
	for e := range listEdges {
		if parsedEdges[e] {
			matched++
		} else {
			onlyGoList++
		}
	}
	for e := range parsedEdges {
		if !listEdges[e] {
			onlyParsed++
		}
	}
	return len(listEdges), matched, onlyParsed, onlyGoList, nil
}

func TestSpikeSyntheticGoAndTS(t *testing.T) {
	dir := t.TempDir()
	mustWrite := func(rel, content string) {
		t.Helper()
		full := filepath.Join(dir, rel)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mustWrite("go.mod", "module example.com/demo\n\ngo 1.24\n")
	mustWrite("internal/core/core.go", "package core\n\ntype Item struct{}\nfunc Make() Item { return Item{} }\n")
	mustWrite("internal/svc/svc.go", "package svc\n\nimport \"example.com/demo/internal/core\"\n\nfunc Run() core.Item { return core.Make() }\n")
	mustWrite("web/app.ts", "import { helper } from './helper';\nexport function start() { return helper(); }\n")
	mustWrite("web/helper.ts", "export function helper() { return 42; }\n")

	for _, args := range [][]string{
		{"init", "-q"},
		{"add", "."},
	} {
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}

	stats, parsed, err := runParseSpike(dir)
	if err != nil {
		t.Fatalf("runParseSpike: %v", err)
	}
	if stats.GoFiles != 2 || stats.GoPackages != 2 {
		t.Fatalf("unexpected Go counts: %+v", stats)
	}
	if stats.GoImportEdges != 1 {
		t.Fatalf("expected 1 Go import edge, got %d", stats.GoImportEdges)
	}
	if stats.TSFiles != 2 || stats.TSNodes < 2 || stats.TSImportEdges != 1 {
		t.Fatalf("unexpected TS counts: %+v", stats)
	}
	listCount, matched, onlyParsed, onlyGoList, err := compareWithGoList(dir, "example.com/demo", parsed)
	if err != nil {
		t.Fatalf("compareWithGoList: %v", err)
	}
	if listCount != 1 || matched != 1 || onlyParsed != 0 || onlyGoList != 0 {
		t.Fatalf("go list mismatch: list=%d matched=%d onlyParsed=%d onlyGoList=%d", listCount, matched, onlyParsed, onlyGoList)
	}
}

func TestSpikeRealRepo(t *testing.T) {
	repo := strings.TrimSpace(os.Getenv("AO_CODEMAP_SPIKE_REPO"))
	if repo == "" {
		t.Skip("set AO_CODEMAP_SPIKE_REPO to a temp clone to run the real-repo parse spike")
	}
	stats, parsed, err := runParseSpike(repo)
	if err != nil {
		t.Fatalf("runParseSpike: %v", err)
	}
	modPath := readGoModulePath(filepath.Join(repo, "backend", "go.mod"))
	listCount, matched, onlyParsed, onlyGoList, err := compareWithGoList(filepath.Join(repo, "backend"), modPath, parsed)
	if err != nil {
		t.Fatalf("compareWithGoList: %v", err)
	}
	// Note: build-tagged files (e.g. windows/linux) appear in parser but not host go list.
	keys := make([]string, 0, len(parsed))
	for k := range parsed {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	t.Logf("SPIKE_RESULT duration=%s heapMB=%.1f totalAllocMB=%.1f goFiles=%d goPkgs=%d goNodes=%d goImports=%d goGroupEdges=%d tsFiles=%d tsNodes=%d tsImports=%d goListEdges=%d matched=%d onlyParsed=%d onlyGoList=%d",
		stats.Duration.Round(time.Millisecond),
		float64(stats.HeapAllocBytes)/(1024*1024),
		float64(stats.TotalAllocBytes)/(1024*1024),
		stats.GoFiles, stats.GoPackages, stats.GoNodes, stats.GoImportEdges, stats.GoGroupEdges,
		stats.TSFiles, stats.TSNodes, stats.TSImportEdges,
		listCount, matched, onlyParsed, onlyGoList,
	)
	if onlyGoList > 0 {
		t.Errorf("parser missed %d edges reported by go list", onlyGoList)
	}
}
