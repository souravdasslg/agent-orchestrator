package codemap

import (
	"context"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

func TestComputeChangesAndBlastRadius(t *testing.T) {
	ctx := context.Background()
	repo := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		writeTestFile(t, repo, rel, body)
	}
	gitRun := func(args ...string) {
		t.Helper()
		runTestGit(t, repo, args...)
	}

	mustWrite("backend/go.mod", "module example.com/chg/backend\n\ngo 1.24\n")
	mustWrite("backend/internal/domain/item.go", "package domain\ntype Item struct{ ID string }\n")
	mustWrite("backend/internal/service/orders/orders.go", "package orders\nimport \"example.com/chg/backend/internal/domain\"\nfunc Make() domain.Item { return domain.Item{} }\n")
	mustWrite("backend/internal/httpd/api.go", "package httpd\nimport \"example.com/chg/backend/internal/service/orders\"\nfunc Handle() { _ = orders.Make() }\n")

	gitRun("init", "-q", "-b", "main")
	gitRun("add", ".")
	gitRun("commit", "-m", "init")
	gitRun("checkout", "-q", "-b", "feat/update-domain")

	// Modify domain/item.go on the feature branch
	mustWrite("backend/internal/domain/item.go", "package domain\ntype Item struct{\n\tID string\n\tTitle string\n}\n")
	gitRun("add", ".")
	gitRun("commit", "-m", "add title to Item")

	st, err := OpenStore(t.TempDir(), "proj-chg", repo)
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}
	defer st.Close()
	if _, err := BuildFull(ctx, st, repo, nil); err != nil {
		t.Fatalf("BuildFull: %v", err)
	}

	res, err := ComputeChanges(ctx, st, repo, "main")
	if err != nil {
		t.Fatalf("ComputeChanges: %v", err)
	}
	if res.Branch != "feat/update-domain" || res.Base != "main" || res.CommitsAhead != 1 {
		t.Fatalf("unexpected branch metadata: %+v", res)
	}
	if res.FilesChanged != 1 || res.TotalAdded < 3 {
		t.Fatalf("unexpected diff totals: %+v", res)
	}
	if !slices.Contains(res.ChangedPackages, "internal/domain") {
		t.Fatalf("expected internal/domain in ChangedPackages, got %v", res.ChangedPackages)
	}
	// internal/service/orders imports internal/domain -> must be in blast radius!
	if !slices.Contains(res.BlastRadiusPkgs, "internal/service/orders") {
		t.Fatalf("expected internal/service/orders in BlastRadiusPkgs, got %v", res.BlastRadiusPkgs)
	}
	if !slices.Contains(res.BlastRadiusGroups, "internal/service") {
		t.Fatalf("expected internal/service in BlastRadiusGroups, got %v", res.BlastRadiusGroups)
	}

	// Base refs starting with '-' must be rejected rather than passed as git flags.
	if _, err := ComputeChanges(ctx, st, repo, "--output=/tmp/bad"); err == nil {
		t.Fatalf("expected option-like base ref to be rejected")
	}
}

func TestGitNumstatReportsNewPathForRenames(t *testing.T) {
	repo := t.TempDir()
	body := "one\ntwo\nthree\nfour\nfive\n"
	renames := map[string]string{
		"old/a.go":     "new/b.go",
		"a/old/b.go":   "a/new/b.go",
		"a/c/old.go":   "a/c/new.go",
		"d/b.go":       "d/sub/b.go",
		"e/sub/b.go":   "e/b.go",
		"dépôt/é.go":   "dépôt/è.go",
		"f/a => b.txt": "f/c => d.txt",
	}
	for from := range renames {
		writeTestFile(t, repo, from, body+from+"\n")
	}
	writeTestFile(t, repo, "plain/file.go", "one\n")
	writeTestFile(t, repo, "plain/ünïcode.go", "one\n")
	runTestGit(t, repo, "init", "-q", "-b", "main")
	runTestGit(t, repo, "add", ".")
	runTestGit(t, repo, "commit", "-m", "init")
	want := []string{"plain/file.go", "plain/ünïcode.go"}
	for from, to := range renames {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(repo, to)), 0o755); err != nil {
			t.Fatal(err)
		}
		runTestGit(t, repo, "mv", from, to)
		want = append(want, to)
	}
	writeTestFile(t, repo, "plain/file.go", "one\ntwo\n")
	writeTestFile(t, repo, "plain/ünïcode.go", "one\ntwo\n")
	slices.Sort(want)

	var got []string
	for _, row := range runGitNumstat(context.Background(), repo, "HEAD") {
		got = append(got, row.path)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("numstat paths = %q, want %q", got, want)
	}
}

func TestComputeChangesSuggestsRegisteredPackTestCommands(t *testing.T) {
	ctx := context.Background()
	packs := registry.RegisteredPacks()
	if len(packs) == 0 {
		t.Fatal("expected registered language packs")
	}
	for _, pack := range packs {
		if pack.MarkerFile == "" || pack.TestCommand == "" || len(pack.Extensions) == 0 {
			continue
		}
		t.Run(pack.Name, func(t *testing.T) {
			repo := t.TempDir()
			mustWrite := func(rel, body string) {
				t.Helper()
				writeTestFile(t, repo, rel, body)
			}
			gitRun := func(args ...string) {
				t.Helper()
				runTestGit(t, repo, args...)
			}

			srcFile := "src/app" + pack.Extensions[0]
			mustWrite(pack.MarkerFile, "// manifest\n")
			mustWrite(srcFile, "// v1\n")
			gitRun("init", "-q", "-b", "main")
			gitRun("add", ".")
			gitRun("commit", "-m", "init")
			gitRun("checkout", "-q", "-b", "feat/check")
			mustWrite(srcFile, "// v1\n// v2\n")
			gitRun("add", ".")
			gitRun("commit", "-m", "update")

			st, err := OpenStore(t.TempDir(), "proj-pack-chg", repo)
			if err != nil {
				t.Fatalf("OpenStore: %v", err)
			}
			defer st.Close()
			if _, err := BuildFull(ctx, st, repo, nil); err != nil {
				t.Fatalf("BuildFull: %v", err)
			}

			res, err := ComputeChanges(ctx, st, repo, "main")
			if err != nil {
				t.Fatalf("ComputeChanges: %v", err)
			}
			if !slices.Contains(res.TestCommands, pack.TestCommand) {
				t.Fatalf("expected TestCommands to contain %q, got %v", pack.TestCommand, res.TestCommands)
			}
		})
	}
}

func TestNoLanguagePackNamesOutsideLangDir(t *testing.T) {
	entries, err := os.ReadDir("lang")
	if err != nil {
		t.Fatalf("ReadDir(lang): %v", err)
	}
	var packNames []string
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		switch e.Name() {
		case "all", "golang", "registry", "typescript":
			continue
		default:
			packNames = append(packNames, strings.ToLower(e.Name()))
		}
	}
	if len(packNames) == 0 {
		t.Fatal("expected at least one pluggable language pack directory under lang/")
	}

	err = filepath.WalkDir(".", func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		slash := filepath.ToSlash(p)
		if d.IsDir() {
			if slash == "lang" || slash == "testdata" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(slash, ".go") {
			return nil
		}
		raw, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		lower := strings.ToLower(string(raw))
		for _, name := range packNames {
			if strings.Contains(lower, name) {
				t.Errorf("file %s outside lang/ and testdata/ must not name language pack %q", slash, name)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("WalkDir: %v", err)
	}
}

func writeTestFile(t *testing.T, root, rel, body string) {
	t.Helper()
	full := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func runTestGit(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=Test", "GIT_AUTHOR_EMAIL=test@example.com",
		"GIT_COMMITTER_NAME=Test", "GIT_COMMITTER_EMAIL=test@example.com",
		"GIT_CONFIG_COUNT=1", "GIT_CONFIG_KEY_0=commit.gpgsign", "GIT_CONFIG_VALUE_0=false",
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}
