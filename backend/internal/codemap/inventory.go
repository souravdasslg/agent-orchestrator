// Fork addition (Map): checkout file inventory with content hashing and language classification.
package codemap

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
	"github.com/aoagents/agent-orchestrator/backend/internal/process"
)

// GoModuleInfo identifies a Go module inside a repository checkout.
type GoModuleInfo struct {
	RelDir     string // "" for repo root, or e.g. "backend"
	ModulePath string
}

// InventoryEntry is one discovered source or data file in the checkout.
type InventoryEntry struct {
	Path     string // slash-separated repo-relative path
	Language string // "go", "typescript", "tsx", "javascript", "sql", registered language pack ID, or unsupported label
	Hash     string
	Lines    int
	Parsed   bool // true for languages the map extracts; false for recognized-but-unparsed languages
	IsTest   bool
	Content  []byte // retained during full build for parsed non-test files (bounded) to avoid double disk I/O
}

// Inventory holds the scanned files and detected Go modules for a checkout.
type Inventory struct {
	Root      string
	Files     []InventoryEntry
	GoModules []GoModuleInfo
}

var unsupportedExtensions = map[string]string{
	".py":    "Python",
	".rb":    "Ruby",
	".rs":    "Rust",
	".java":  "Java",
	".c":     "C",
	".h":     "C",
	".cc":    "C++",
	".cpp":   "C++",
	".hpp":   "C++",
	".cs":    "C#",
	".php":   "PHP",
	".sh":    "Shell",
	".bash":  "Shell",
	".zsh":   "Shell",
	".ex":    "Elixir",
	".exs":   "Elixir",
	".scala": "Scala",
	".lua":   "Lua",
	".zig":   "Zig",
}

// ShouldSkipRelPath reports whether a repo-relative slash path should be ignored by inventory and watcher.
func ShouldSkipRelPath(rel string) bool {
	rel = filepath.ToSlash(strings.TrimPrefix(rel, "./"))
	if rel == "" || rel == "." {
		return false
	}
	parts := strings.Split(rel, "/")
	for _, seg := range parts {
		switch seg {
		case ".git", "node_modules", "dist", "build", "out", "vendor", "target", ".next", ".nuxt", ".vite", ".turbo", "coverage", ".cache", "__pycache__", ".venv", ".build", ".gradle":
			return true
		}
	}
	lower := strings.ToLower(rel)
	if strings.HasSuffix(lower, ".min.js") || strings.HasSuffix(lower, ".min.mjs") || strings.HasSuffix(lower, ".map") {
		return true
	}
	return false
}

// ScanInventory discovers repository files (via git ls-files when available, else WalkDir),
// hashes them, counts lines, classifies languages, and reads go.mod module declarations.
func ScanInventory(ctx context.Context, root string) (*Inventory, error) {
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	relPaths, err := listRepoFiles(ctx, absRoot)
	if err != nil {
		return nil, err
	}
	sort.Strings(relPaths)

	inv := &Inventory{Root: absRoot}
	seen := make(map[string]bool, len(relPaths))
	const maxRetainedBytes = 64 * 1024 * 1024
	retainedBytes := 0

	for _, rel := range relPaths {
		rel = filepath.ToSlash(strings.TrimPrefix(rel, "./"))
		if rel == "" || seen[rel] || ShouldSkipRelPath(rel) {
			continue
		}
		seen[rel] = true

		base := filepath.Base(rel)
		if base == "go.mod" {
			if modPath := parseGoModPath(filepath.Join(absRoot, filepath.FromSlash(rel))); modPath != "" {
				dir := filepath.ToSlash(filepath.Dir(rel))
				if dir == "." {
					dir = ""
				}
				inv.GoModules = append(inv.GoModules, GoModuleInfo{RelDir: dir, ModulePath: modPath})
			}
			continue
		}

		lang, parsed, ok := classifyFileLanguage(rel)
		if !ok {
			continue
		}
		absPath := filepath.Join(absRoot, filepath.FromSlash(rel))
		info, statErr := os.Stat(absPath)
		if statErr != nil || info.IsDir() || info.Size() > 8*1024*1024 {
			continue
		}
		data, readErr := os.ReadFile(absPath)
		if readErr != nil {
			continue
		}
		sum := sha256.Sum256(data)
		isTest := isTestFilePath(rel)
		var content []byte
		if parsed && !isTest && retainedBytes+len(data) <= maxRetainedBytes {
			content = data
			retainedBytes += len(data)
		}
		inv.Files = append(inv.Files, InventoryEntry{
			Path:     rel,
			Language: lang,
			Hash:     hex.EncodeToString(sum[:16]),
			Lines:    registry.CountLines(data),
			Parsed:   parsed,
			IsTest:   isTest,
			Content:  content,
		})
	}

	// Sort Go modules longest RelDir first so prefix matching picks nested modules accurately.
	sort.Slice(inv.GoModules, func(i, j int) bool {
		return len(inv.GoModules[i].RelDir) > len(inv.GoModules[j].RelDir)
	})
	return inv, nil
}

// MatchGoModule returns the GoModuleInfo owning relPath, if any.
func (inv *Inventory) MatchGoModule(relPath string) (GoModuleInfo, bool) {
	relPath = filepath.ToSlash(relPath)
	for _, m := range inv.GoModules {
		if m.RelDir == "" {
			return m, true
		}
		if relPath == m.RelDir || strings.HasPrefix(relPath, m.RelDir+"/") {
			return m, true
		}
	}
	return GoModuleInfo{}, false
}

func classifyFileLanguage(rel string) (lang string, parsed, keep bool) {
	lower := strings.ToLower(rel)
	if strings.HasSuffix(lower, ".d.ts") {
		return "", false, false
	}
	ext := strings.ToLower(filepath.Ext(lower))
	switch ext {
	case ".go":
		return "go", true, true
	case ".sql":
		return "sql", true, true
	}
	if regLang, ok := registry.LanguageForExtension(ext); ok {
		return regLang, true, true
	}
	if unsup, ok := unsupportedExtensions[ext]; ok {
		return unsup, false, true
	}
	return "", false, false
}

func isTestFilePath(rel string) bool {
	lower := strings.ToLower(filepath.ToSlash(strings.TrimPrefix(rel, "./")))
	for _, seg := range strings.Split(lower, "/") {
		switch seg {
		case "test", "tests", "__tests__", "__mocks__", "testdata", "integration_test", "widget_test", "test_driver", "androidtest", "e2e", "uitests":
			return true
		}
	}
	base := filepath.Base(lower)
	if strings.HasSuffix(base, "_test.go") ||
		strings.HasSuffix(base, "_test.py") ||
		registry.HasLanguageTestSuffix(base) {
		return true
	}
	if strings.Contains(base, ".test.") || strings.Contains(base, ".spec.") {
		return true
	}
	return false
}

func parseGoModPath(path string) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "module ") {
			return strings.Trim(strings.TrimSpace(strings.TrimPrefix(line, "module ")), `"`)
		}
	}
	return ""
}

// CountCodeFiles counts the files of a folder that hold code, without reading them.
func CountCodeFiles(ctx context.Context, root string) (int, error) {
	files, err := listRepoFiles(ctx, root)
	n := 0
	for _, rel := range files {
		if _, _, ok := classifyFileLanguage(rel); ok && !ShouldSkipRelPath(rel) {
			n++
		}
	}
	return n, err
}

func listRepoFiles(ctx context.Context, absRoot string) ([]string, error) {
	cmd := process.CommandContext(ctx, "git", "ls-files", "--cached", "--others", "--exclude-standard")
	cmd.Dir = absRoot
	if out, err := cmd.Output(); err == nil {
		raw := strings.TrimSpace(string(out))
		if raw == "" {
			return nil, nil
		}
		return strings.Split(raw, "\n"), nil
	}
	// Fallback for non-git folders.
	var files []string
	err := filepath.WalkDir(absRoot, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil //nolint:nilerr // continue walking past unreadable entries
		}
		rel, err := filepath.Rel(absRoot, path)
		if err != nil {
			return nil //nolint:nilerr // skip paths that cannot be relativized
		}
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			if rel != "." && ShouldSkipRelPath(rel) {
				return filepath.SkipDir
			}
			return nil
		}
		if !ShouldSkipRelPath(rel) {
			files = append(files, rel)
		}
		return nil
	})
	return files, err
}
