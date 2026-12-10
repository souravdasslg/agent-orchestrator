package codemap

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

type staticResolver struct {
	root string
	name string
}

func (r staticResolver) ResolveCheckout(_ context.Context, _, _ string) (string, string, error) {
	return r.root, r.name, nil
}

func TestServiceBuildWatcherIncrementalRefreshAndHubEvents(t *testing.T) {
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
	mustWrite("go.mod", "module example.com/live\n\ngo 1.24\n")
	mustWrite("internal/domain/model.go", "package domain\ntype Task struct{}\n")
	mustWrite("internal/service/work/work.go", "package work\nimport \"example.com/live/internal/domain\"\nfunc Do() domain.Task { return domain.Task{} }\n")
	mustWrite(".github/scripts/tool.py", "print('hi')\n")

	for _, args := range [][]string{{"init", "-q"}, {"add", "."}} {
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}

	svc := NewService(t.TempDir(), staticResolver{root: repo, name: "live-demo"}, WithDebounce(100*time.Millisecond))
	defer svc.Close()

	ch, unsub := svc.Subscribe("proj-live")
	defer unsub()

	ov, err := svc.Overview(ctx, "proj-live", "")
	if err != nil {
		t.Fatalf("Overview: %v", err)
	}
	if ov.Status != "ready" || ov.GoPackages != 2 {
		t.Fatalf("unexpected overview: status=%s goPkgs=%d", ov.Status, ov.GoPackages)
	}
	if len(ov.UnreadFolders) != 1 || ov.UnreadFolders[0].Language != "Python" {
		t.Fatalf("expected 1 unread Python folder, got %+v", ov.UnreadFolders)
	}

	// Drain initial build events.
	drainEvents(ch)

	// Modify a Go file and add a new Go file; watcher should trigger debounced incremental refresh.
	mustWrite("internal/service/work/extra.go", "package work\nfunc Extra() {}\n")

	deadline := time.After(5 * time.Second)
	var sawUpdated bool
	for !sawUpdated {
		select {
		case ev := <-ch:
			if ev.Kind == "updated" && ev.ChangedFiles >= 1 {
				sawUpdated = true
			}
		case <-deadline:
			t.Fatalf("timed out waiting for incremental refresh updated event")
		}
	}

	// Confirm newly added symbol is searchable via FTS5.
	hits, err := svc.Search(ctx, "proj-live", "", "Extra", 10)
	if err != nil || len(hits) == 0 {
		t.Fatalf("expected Extra symbol in search after incremental refresh, got hits=%+v err=%v", hits, err)
	}
}

func drainEvents(ch <-chan Event) {
	for {
		select {
		case <-ch:
		default:
			return
		}
	}
}
