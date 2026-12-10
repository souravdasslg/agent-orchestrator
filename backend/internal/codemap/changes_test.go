package codemap

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
)

func TestComputeChangesAndBlastRadius(t *testing.T) {
	ctx := context.Background()
	repo := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		full := filepath.Join(repo, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	gitRun := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		cmd.Env = append(os.Environ(),
			"GIT_AUTHOR_NAME=Test", "GIT_AUTHOR_EMAIL=test@example.com",
			"GIT_COMMITTER_NAME=Test", "GIT_COMMITTER_EMAIL=test@example.com",
			"GIT_CONFIG_COUNT=1", "GIT_CONFIG_KEY_0=commit.gpgsign", "GIT_CONFIG_VALUE_0=false",
		)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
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
}
