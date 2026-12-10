package codemap

import (
	"bytes"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const gotreesitterGrammarPrefix = "github.com/odvcencio/gotreesitter/grammars/"

func TestNoDisallowedGrammarImports(t *testing.T) {
	registered := RegisteredGrammars()
	if len(registered) != 6 {
		t.Fatalf("expected 6 registered grammars, got %d: %v", len(registered), registered)
	}
	allowedImports := make(map[string]bool, len(registered))
	for name := range registered {
		allowedImports[gotreesitterGrammarPrefix+name] = true
	}

	backendRoot, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatalf("resolve backend root: %v", err)
	}
	fset := token.NewFileSet()
	err = filepath.WalkDir(backendRoot, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			base := d.Name()
			if base == ".git" || base == "vendor" || base == "node_modules" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") {
			return nil
		}
		file, parseErr := parser.ParseFile(fset, path, nil, 0)
		if parseErr != nil {
			return parseErr
		}
		for _, imp := range file.Imports {
			importPath := strings.Trim(imp.Path.Value, `"`)
			if strings.HasPrefix(importPath, gotreesitterGrammarPrefix) {
				if !allowedImports[importPath] {
					t.Errorf("disallowed grammar import %q in %s", importPath, path)
				}
			}
		}
		ast.Inspect(file, func(n ast.Node) bool {
			sel, ok := n.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			ident, ok := sel.X.(*ast.Ident)
			if ok && ident.Name == "grammarblobs" {
				t.Errorf("direct grammarblobs.%s reference in %s", sel.Sel.Name, path)
			}
			return true
		})
		return nil
	})
	if err != nil {
		t.Fatalf("walk backend source: %v", err)
	}
}

func TestBuiltBinaryContainsOnlyAllowedGrammarBlobs(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping binary blob check in -short mode")
	}
	backendRoot, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatalf("resolve backend root: %v", err)
	}
	goModCacheCmd := exec.Command("go", "env", "GOMODCACHE")
	goModCacheCmd.Dir = backendRoot
	cacheOut, err := goModCacheCmd.Output()
	if err != nil {
		t.Fatalf("go env GOMODCACHE: %v", err)
	}
	blobDir := filepath.Join(
		strings.TrimSpace(string(cacheOut)),
		"github.com", "odvcencio", "gotreesitter@v0.59.0", "grammars", "grammar_blobs",
	)
	if _, err := os.Stat(blobDir); err != nil {
		t.Fatalf("grammar_blobs directory not found at %s: %v", blobDir, err)
	}

	probeDir := filepath.Join(backendRoot, "internal", "codemap", ".blobprobe_tmp")
	if err := os.MkdirAll(probeDir, 0o755); err != nil {
		t.Fatalf("mkdir probeDir: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(probeDir) })

	probeMain := `package main

import (
	"fmt"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap"
)

func main() {
	for name := range codemap.RegisteredGrammars() {
		fmt.Println(name, codemap.GrammarLanguage(name) != nil)
	}
}
`
	if err := os.WriteFile(filepath.Join(probeDir, "main.go"), []byte(probeMain), 0o644); err != nil {
		t.Fatalf("write probe main: %v", err)
	}

	binPath := filepath.Join(t.TempDir(), "codemap-probe")
	build := exec.Command("go", "build", "-o", binPath, "./internal/codemap/.blobprobe_tmp")
	build.Dir = backendRoot
	build.Env = append(os.Environ(), "CGO_ENABLED=0", "GOPROXY=off")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build probe binary: %v\n%s", err, out)
	}
	binBytes, err := os.ReadFile(binPath)
	if err != nil {
		t.Fatalf("read probe binary: %v", err)
	}

	copyleftBlobs := []string{"caddy.bin", "jq.bin", "nim.bin", "disassembly.bin"}
	for _, name := range copyleftBlobs {
		blob, err := os.ReadFile(filepath.Join(blobDir, name))
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			t.Fatalf("read copyleft blob %s: %v", name, err)
		}
		needle := middleSlice(blob, 64)
		if bytes.Contains(binBytes, needle) {
			t.Errorf("copyleft blob %s found in built binary", name)
		}
	}

	for langName, blobFile := range RegisteredGrammars() {
		blob, err := os.ReadFile(filepath.Join(blobDir, blobFile))
		if err != nil {
			t.Fatalf("read allowed blob %s: %v", blobFile, err)
		}
		needle := middleSlice(blob, 64)
		if !bytes.Contains(binBytes, needle) {
			t.Errorf("expected allowed blob %s (%s) missing from built binary", blobFile, langName)
		}
	}
}

func middleSlice(data []byte, n int) []byte {
	if len(data) <= n {
		return data
	}
	start := (len(data) - n) / 2
	return data[start : start+n]
}
