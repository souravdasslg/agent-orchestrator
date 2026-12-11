package codemap

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

func TestScanInventoryHashesModulesAndUnsupportedLanguages(t *testing.T) {
	dir := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		full := filepath.Join(dir, rel)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mustWrite("backend/go.mod", "module example.com/proj/backend\n\ngo 1.24\n")
	mustWrite("backend/internal/core/a.go", "package core\nfunc A() {}\n")
	mustWrite("frontend/src/app.tsx", "export function App() { return null; }\n")
	mustWrite(".github/scripts/check.py", "print('ok')\n")
	mustWrite("node_modules/pkg/index.js", "module.exports = 1;\n")

	for _, args := range [][]string{{"init", "-q"}, {"add", "."}} {
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}

	inv, err := ScanInventory(context.Background(), dir)
	if err != nil {
		t.Fatalf("ScanInventory: %v", err)
	}
	if len(inv.GoModules) != 1 || inv.GoModules[0].ModulePath != "example.com/proj/backend" {
		t.Fatalf("unexpected GoModules: %+v", inv.GoModules)
	}

	byPath := map[string]InventoryEntry{}
	for _, f := range inv.Files {
		byPath[f.Path] = f
	}
	if _, skipped := byPath["node_modules/pkg/index.js"]; skipped {
		t.Fatalf("expected node_modules file to be skipped")
	}
	if got := byPath["backend/internal/core/a.go"]; got.Language != "go" || !got.Parsed || got.Lines != 2 || got.Hash == "" {
		t.Fatalf("unexpected go entry: %+v", got)
	}
	if got := byPath["frontend/src/app.tsx"]; got.Language != "tsx" || !got.Parsed {
		t.Fatalf("unexpected tsx entry: %+v", got)
	}
	if got := byPath[".github/scripts/check.py"]; got.Language != "Python" || got.Parsed {
		t.Fatalf("expected Python file as Parsed=false, got: %+v", got)
	}
}

func TestIsTestFilePathCoversMultiLanguageConventions(t *testing.T) {
	cases := []struct {
		path string
		want bool
	}{
		{"backend/internal/service/foo_test.go", true},
		{"test/core/helper.ts", true},
		{"tests/unit/billing.ts", true},
		{"integration_test/app_flow.ts", true},
		{"src/androidTest/app/Flow.ts", true},
		{"lib/features/feed/feed_screen.ts", false},
		{"lib/services/auth_service.go", false},
	}
	for _, pack := range registry.RegisteredPacks() {
		for _, suffix := range pack.TestSuffixes {
			cases = append(cases, struct {
				path string
				want bool
			}{"src/pkg/sample" + suffix, true})
		}
		for _, ext := range pack.Extensions {
			cases = append(cases, struct {
				path string
				want bool
			}{"src/pkg/sample" + ext, false})
		}
	}
	for _, tc := range cases {
		if got := isTestFilePath(tc.path); got != tc.want {
			t.Errorf("isTestFilePath(%q) = %v, want %v", tc.path, got, tc.want)
		}
	}
}
