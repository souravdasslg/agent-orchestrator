package codemap

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestLayerRulesUserWinsAndUpwardDetection(t *testing.T) {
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
	mustWrite("backend/go.mod", "module example.com/app/backend\n\ngo 1.24\n")
	mustWrite("backend/internal/httpd/apierr/err.go", "package apierr\nfunc Bad() error { return nil }\n")
	mustWrite("backend/internal/service/billing/bill.go", "package billing\nimport \"example.com/app/backend/internal/httpd/apierr\"\nfunc Charge() error { return apierr.Bad() }\n")
	mustWrite("backend/internal/domain/item.go", "package domain\ntype Item struct{}\n")
	mustWrite("backend/internal/service/orders/orders.go", "package orders\nimport \"example.com/app/backend/internal/domain\"\nfunc Make() domain.Item { return domain.Item{} }\n")

	for _, args := range [][]string{{"init", "-q"}, {"add", "."}} {
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}

	st, err := OpenStore(t.TempDir(), "proj-layer", repo)
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}
	defer st.Close()

	summary, err := BuildFull(ctx, st, repo, nil)
	if err != nil {
		t.Fatalf("BuildFull: %v", err)
	}
	if summary.GoPackages != 4 || summary.GroupedByFolder {
		t.Fatalf("unexpected summary: %+v", summary)
	}

	rollups, err := st.ListRollups(ctx, "group")
	if err != nil {
		t.Fatalf("ListRollups: %v", err)
	}
	var sawUpward, sawDownward bool
	for _, r := range rollups {
		if r.FromID == "internal/service" && r.ToID == "internal/httpd" && r.Upward && r.Count == 1 {
			sawUpward = true
		}
		if r.FromID == "internal/service" && r.ToID == "internal/domain" && !r.Upward && r.Count == 1 {
			sawDownward = true
		}
	}
	if !sawUpward || !sawDownward {
		t.Fatalf("expected upward(service->httpd) and downward(service->domain), got %+v", rollups)
	}

	// User overrides internal/httpd -> core: now service -> httpd is no longer upward!
	if err := st.UpsertLayerRule(ctx, LayerRule{
		Glob:     "internal/httpd/**",
		Layer:    "core",
		Origin:   LayerRuleUser,
		Priority: 100,
	}); err != nil {
		t.Fatalf("UpsertLayerRule: %v", err)
	}
	if err := RecomputeRollups(ctx, st); err != nil {
		t.Fatalf("RecomputeRollups: %v", err)
	}
	rollupsAfter, err := st.ListRollups(ctx, "group")
	if err != nil {
		t.Fatalf("ListRollups after override: %v", err)
	}
	for _, r := range rollupsAfter {
		if r.FromID == "internal/service" && r.ToID == "internal/httpd" && r.Upward {
			t.Fatalf("expected user override to clear upward flag, got %+v", r)
		}
	}
}

func TestLargeRepoTriggersFolderGrouping(t *testing.T) {
	ctx := context.Background()
	repo := t.TempDir()
	if err := os.WriteFile(filepath.Join(repo, "go.mod"), []byte("module example.com/big\n\ngo 1.24\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	// Create 405 packages (> LargeRepoPackageThreshold=400)
	for i := 0; i < 405; i++ {
		dir := filepath.Join(repo, "internal", fmt.Sprintf("pkg%03d", i))
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "a.go"), []byte(fmt.Sprintf("package pkg%03d\nfunc F() {}\n", i)), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	st, err := OpenStore(t.TempDir(), "proj-big", repo)
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}
	defer st.Close()

	summary, err := BuildFull(ctx, st, repo, nil)
	if err != nil {
		t.Fatalf("BuildFull: %v", err)
	}
	if !summary.GroupedByFolder || summary.TotalPackages != 405 {
		t.Fatalf("expected GroupedByFolder=true for 405 packages, got %+v", summary)
	}
}

func TestDefaultLayerRulesDoNotPutFeatureControllersInEntryPoints(t *testing.T) {
	rules := DefaultLayerRules()
	if layer, _, _ := MatchLayerRule("lib/features/feed/controllers", rules); layer == "entry" {
		t.Fatalf("feature UI controllers should not map to entry, got %q", layer)
	}
	if layer, _, _ := MatchLayerRule("lib/features/feed", rules); layer != "renderer" {
		t.Fatalf("expected lib/features/feed -> renderer, got %q", layer)
	}
	if layer, _, _ := MatchLayerRule("internal/httpd/controllers", rules); layer != "entry" {
		t.Fatalf("expected internal/httpd/controllers -> entry, got %q", layer)
	}
}
