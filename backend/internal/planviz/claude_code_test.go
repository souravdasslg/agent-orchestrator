package planviz

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func writeFileWithTime(t *testing.T, path, content string, mod time.Time) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("MkdirAll: %v", err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	if err := os.Chtimes(path, mod, mod); err != nil {
		t.Fatalf("Chtimes: %v", err)
	}
}

func TestParseClaudePlanMarkdownStagesAndNext(t *testing.T) {
	md := `# Ship the widgets

Intro paragraph ignored.

## Stage A — preparation
- [x] Audit existing widget tokens and color aliases
- [ ] Add focus-ring contrast checks across light and dark themes; verify keyboard traversal

## Notes without checklist
Just prose.

### Stage B: rollout
* [ ] Enable the toggle in preview builds
* [x] Document rollback steps
`
	parsed := ParseClaudePlanMarkdown("fallback", md)
	title, stages, done, total := parsed.Title, parsed.Stages, parsed.Done, parsed.Total
	if title != "Ship the widgets" {
		t.Fatalf("title = %q, want Ship the widgets", title)
	}
	if done != 2 || total != 4 {
		t.Fatalf("counts = %d/%d, want 2/4", done, total)
	}
	if len(stages) != 2 {
		t.Fatalf("got %d stages, want 2 (notes section without checklist must be omitted)", len(stages))
	}
	if stages[0].Title != "Stage A" || stages[0].Subtitle != "preparation" {
		t.Fatalf("stage 0 = (%q, %q)", stages[0].Title, stages[0].Subtitle)
	}
	if !stages[0].Items[1].Next {
		t.Fatalf("expected second item in Stage A to be marked Next")
	}
	if stages[1].Items[0].Next {
		t.Fatalf("only the first unticked item in file order should be Next")
	}
	if strings.Contains(stages[0].Items[1].Text, "verify keyboard traversal") {
		t.Fatalf("expected FirstClause to cut at semicolon, got %q", stages[0].Items[1].Text)
	}
	if !strings.Contains(stages[0].Items[1].FullText, "verify keyboard traversal") {
		t.Fatalf("expected FullText to preserve full line, got %q", stages[0].Items[1].FullText)
	}
}

func TestClaudeReaderTasksCyclesProjectNamesAndActiveFilter(t *testing.T) {
	root := t.TempDir()
	t.Setenv(ClaudeDirEnv, root)
	resolved, enabled := ResolveClaudeDir()
	if !enabled || resolved != root {
		t.Fatalf("ResolveClaudeDir = (%q, %v), want (%q, true)", resolved, enabled, root)
	}

	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)

	// Active plan file + older (>24h) plan file.
	writeFileWithTime(t, filepath.Join(root, "plans", "recent-plan.md"), "# Recent Plan\n\n## Setup\n- [x] Done step\n- [ ] Next step\n", now.Add(-2*time.Hour))
	writeFileWithTime(t, filepath.Join(root, "plans", "old-plan.md"), "# Old Plan\n\n## Setup\n- [ ] Stale step\n", now.Add(-30*time.Hour))

	// Active task list with blockedBy DAG and project folder lookup via filename only.
	writeFileWithTime(t, filepath.Join(root, "projects", "-Users-dev-work-demo-app", "sess-dag.jsonl"), "NEVER_READ_THIS_CONTENT", now)
	writeFileWithTime(t, filepath.Join(root, "tasks", "sess-dag", "1.json"), `{"id":"1","subject":"Build tokens","status":"completed","blocks":["2","3"],"blockedBy":[]}`, now.Add(-1*time.Hour))
	writeFileWithTime(t, filepath.Join(root, "tasks", "sess-dag", "2.json"), `{"id":"2","subject":"Wire sidebar","activeForm":"Wiring sidebar...","status":"in_progress","blocks":["4"],"blockedBy":["1"]}`, now.Add(-30*time.Minute))
	writeFileWithTime(t, filepath.Join(root, "tasks", "sess-dag", "3.json"), `{"id":"3","subject":"Wire board","activeForm":"Wiring board...","status":"in_progress","blocks":["4"],"blockedBy":["1"]}`, now.Add(-20*time.Minute))
	writeFileWithTime(t, filepath.Join(root, "tasks", "sess-dag", "4.json"), `{"id":"4","subject":"Verify all","status":"pending","blocks":[],"blockedBy":["2","3"]}`, now.Add(-10*time.Minute))

	// Cycle task list must degrade cleanly to plain list with GraphNote.
	writeFileWithTime(t, filepath.Join(root, "tasks", "sess-cycle", "1.json"), `{"id":"1","subject":"Task A","status":"pending","blockedBy":["2"]}`, now.Add(-5*time.Minute))
	writeFileWithTime(t, filepath.Join(root, "tasks", "sess-cycle", "2.json"), `{"id":"2","subject":"Task B","status":"pending","blockedBy":["1"]}`, now.Add(-5*time.Minute))

	// Unreadable JSON task list surfaces ReadError without crashing.
	writeFileWithTime(t, filepath.Join(root, "tasks", "sess-bad", "1.json"), `{not json`, now.Add(-5*time.Minute))

	scanned := ScanClaudeRoot(root, now, map[string]*taskStatusRecord{}, true, true)

	recent, ok := scanned["cplan.recent-plan"]
	if !ok || recent.Older || recent.Done != 1 || recent.Total != 2 {
		t.Fatalf("recent plan = %+v (ok=%v)", recent, ok)
	}
	old, ok := scanned["cplan.old-plan"]
	if !ok || !old.Older {
		t.Fatalf("old plan should be marked Older: %+v (ok=%v)", old, ok)
	}

	dag, ok := scanned["ctasks.sess-dag"]
	if !ok {
		t.Fatalf("missing ctasks.sess-dag")
	}
	if dag.ProjectName != "demo-app" || !strings.Contains(dag.Title, "demo-app") {
		t.Fatalf("dag title/project = (%q, %q), want demo-app", dag.Title, dag.ProjectName)
	}
	if len(dag.Edges) != 4 || dag.GraphNote != "" {
		t.Fatalf("dag edges = %d graphNote=%q, want 4/empty", len(dag.Edges), dag.GraphNote)
	}
	if dag.Steps[1].ActiveForm != "Wiring sidebar..." {
		t.Fatalf("activeForm = %q", dag.Steps[1].ActiveForm)
	}
	if dag.Steps[1].StartedAt != nil {
		t.Fatalf("first scan should not invent start time, got %v", dag.Steps[1].StartedAt)
	}

	cyc, ok := scanned["ctasks.sess-cycle"]
	if !ok || len(cyc.Edges) != 0 || cyc.GraphNote != GraphNoteCycle {
		t.Fatalf("cycle task list = %+v (ok=%v)", cyc, ok)
	}

	bad, ok := scanned["ctasks.sess-bad"]
	if !ok || bad.ReadError != "read_error" {
		t.Fatalf("bad task list should report read_error code: %+v (ok=%v)", bad, ok)
	}
}

func snapshotTree(t *testing.T, root string) map[string]string {
	t.Helper()
	snap := map[string]string{}
	err := filepath.WalkDir(root, func(p string, _ os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			return err
		}
		if rel == "." {
			return nil
		}
		info, err := os.Lstat(p)
		if err != nil {
			return err
		}
		snap[rel] = fmt.Sprintf("mode=%v size=%d mtime=%d", info.Mode(), info.Size(), info.ModTime().UnixNano())
		return nil
	})
	if err != nil {
		t.Fatalf("snapshotTree %s: %v", root, err)
	}
	return snap
}

func TestClaudeReaderSkipsSymlinksOversizeAndWritesNothing(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)

	secret := filepath.Join(outside, "secret.md")
	writeFileWithTime(t, secret, "# Secret\n\n## Private\n- [ ] Should never be read\n", now)
	if err := os.MkdirAll(filepath.Join(root, "plans"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secret, filepath.Join(root, "plans", "link.md")); err != nil {
		t.Fatal(err)
	}

	// Oversized (> 1 MiB) plan file skipped.
	huge := "# Huge\n\n## Big\n- [ ] item\n" + strings.Repeat("x", MaxClaudeFileBytes+1024)
	writeFileWithTime(t, filepath.Join(root, "plans", "huge.md"), huge, now)

	// Valid plan file, task list, and project log under fake root.
	writeFileWithTime(t, filepath.Join(root, "plans", "ok.md"), "# Safe\n\n## Run\n- [ ] Allowed\n", now)
	writeFileWithTime(t, filepath.Join(root, "tasks", "sess-ro", "1.json"), `{"id":"1","subject":"Read only check","status":"in_progress","blockedBy":[]}`, now)
	writeFileWithTime(t, filepath.Join(root, "projects", "-Users-dev-work-ro-app", "sess-ro.jsonl"), `{"never":"opened"}`, now)

	before := snapshotTree(t, root)

	scanned := ScanClaudeRoot(root, now, nil, true, false)
	if _, leaked := scanned["cplan.link"]; leaked {
		t.Fatalf("symlink plan file was followed!")
	}
	if _, oversized := scanned["cplan.huge"]; oversized {
		t.Fatalf("oversized >1MB plan file was not skipped!")
	}
	if _, ok := scanned["cplan.ok"]; !ok {
		t.Fatalf("expected safe plan file cplan.ok to be read")
	}
	if _, ok := scanned["ctasks.sess-ro"]; !ok {
		t.Fatalf("expected task list ctasks.sess-ro to be read")
	}

	watcher := NewClaudeWatcher(root, true, nil, WithClaudeClock(func() time.Time { return now }))
	_ = watcher.List(false)
	_ = watcher.List(true)
	_, _ = watcher.Get("cplan.ok")
	_, _ = watcher.Get("ctasks.sess-ro")
	watcher.rescanOnce()
	watcher.Stop()

	after := snapshotTree(t, root)
	if len(before) != len(after) {
		t.Fatalf("tree entry count changed: before=%d after=%d", len(before), len(after))
	}
	for rel, want := range before {
		if got := after[rel]; got != want {
			t.Fatalf("tree entry %q mutated: before=%q after=%q", rel, want, got)
		}
	}
}

func TestClaudeWatcherLazyStartDebounceStatusTimingAndIdleStop(t *testing.T) {
	root := t.TempDir()
	nowMu := sync.Mutex{}
	curTime := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)
	getNow := func() time.Time {
		nowMu.Lock()
		defer nowMu.Unlock()
		return curTime
	}
	advance := func(d time.Duration) {
		nowMu.Lock()
		curTime = curTime.Add(d)
		nowMu.Unlock()
	}

	writeFileWithTime(t, filepath.Join(root, "tasks", "sess-live", "1.json"), `{"id":"1","subject":"First step","status":"pending","blockedBy":[]}`, curTime)

	var changedMu sync.Mutex
	var changedIDs []string
	watcher := NewClaudeWatcher(
		root,
		true,
		func(ids []string) {
			changedMu.Lock()
			changedIDs = append(changedIDs, ids...)
			changedMu.Unlock()
		},
		WithClaudeClock(getNow),
		WithClaudeTimings(40*time.Millisecond, 5*time.Second, 150*time.Millisecond),
	)
	defer watcher.Stop()

	// Watcher stays stopped before first access.
	if watcher.Running() {
		t.Fatalf("watcher must not start before first /plans request or stream")
	}

	// First List starts it and filters older plans by default.
	list := watcher.List(false)
	if len(list) != 1 || list[0].ID != "ctasks.sess-live" {
		t.Fatalf("initial list = %+v", list)
	}
	if !watcher.Running() {
		t.Fatalf("watcher should be running after first List")
	}

	// Acquire a stream so idle stop won't fire while we update the task file.
	watcher.AcquireStream()
	advance(2 * time.Minute)
	writeFileWithTime(t, filepath.Join(root, "tasks", "sess-live", "1.json"), `{"id":"1","subject":"First step","activeForm":"Working...","status":"in_progress","blockedBy":[]}`, getNow())

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if d, ok := watcher.Get("ctasks.sess-live"); ok && len(d.Steps) == 1 && d.Steps[0].Status == StepInProgress {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	d, ok := watcher.Get("ctasks.sess-live")
	if !ok || d.Steps[0].Status != StepInProgress || d.Steps[0].StartedAt == nil {
		t.Fatalf("expected observed transition to record startedAt, got %+v", d)
	}

	// Release stream and advance past idle timeout -> watcher stops cleanly.
	watcher.ReleaseStream()
	advance(500 * time.Millisecond)
	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && watcher.Running() {
		time.Sleep(25 * time.Millisecond)
	}
	if watcher.Running() {
		t.Fatalf("expected watcher to stop after idle timeout")
	}
}

func TestResolveClaudeDirOffDisablesReader(t *testing.T) {
	t.Setenv(ClaudeDirEnv, "off")
	if _, enabled := ResolveClaudeDir(); enabled {
		t.Fatalf("expected AO_PLANVIZ_CLAUDE_DIR=off to disable Claude Code reader")
	}
}

func TestResolveClaudeDirHonorsClaudeConfigDirAndOverride(t *testing.T) {
	customDir := t.TempDir()
	overrideDir := t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", customDir)
	t.Setenv(ClaudeDirEnv, "")
	if err := os.Unsetenv(ClaudeDirEnv); err != nil {
		t.Fatal(err)
	}
	dir, enabled := ResolveClaudeDir()
	if !enabled || dir != filepath.Clean(customDir) {
		t.Fatalf("ResolveClaudeDir with CLAUDE_CONFIG_DIR = (%q, %v), want (%q, true)", dir, enabled, customDir)
	}
	t.Setenv(ClaudeDirEnv, overrideDir)
	dir, enabled = ResolveClaudeDir()
	if !enabled || dir != filepath.Clean(overrideDir) {
		t.Fatalf("ResolveClaudeDir with AO_PLANVIZ_CLAUDE_DIR = (%q, %v), want (%q, true)", dir, enabled, overrideDir)
	}
}

func TestScanClaudeRootFreshTaskListSurvivesOldChatLogsAndOldPlans(t *testing.T) {
	root := t.TempDir()
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)
	oldTime := now.Add(-72 * time.Hour)
	freshTime := now.Add(-5 * time.Minute)

	projSlugDir := filepath.Join(root, "projects", "-Users-alice-work-demo")
	for i := 0; i < 600; i++ {
		writeFileWithTime(t, filepath.Join(projSlugDir, fmt.Sprintf("old-chat-%04d.jsonl", i)), "", oldTime)
		writeFileWithTime(t, filepath.Join(root, "plans", fmt.Sprintf("old-plan-%04d.md", i)), "# Old plan\n\n## Stage\n- [ ] stale\n", oldTime)
	}
	writeFileWithTime(t, filepath.Join(projSlugDir, "fresh-sess.jsonl"), "", freshTime)
	writeFileWithTime(
		t,
		filepath.Join(root, "tasks", "fresh-sess", "1.json"),
		`{"id":"1","subject":"Ship fix","status":"in_progress","blockedBy":[]}`,
		freshTime,
	)

	scanned := ScanClaudeRoot(root, now, nil, true, false)
	detail, ok := scanned["ctasks.fresh-sess"]
	if !ok {
		t.Fatalf("expected fresh task list ctasks.fresh-sess to survive 600 old chat logs and 600 old plans, got %d plans", len(scanned))
	}
	if detail.ProjectName != "demo" {
		t.Fatalf("ProjectName = %q, want %q", detail.ProjectName, "demo")
	}
	if len(scanned) != 1 {
		t.Fatalf("active-only scan read old plans: got %d plans, want 1", len(scanned))
	}

	// Even when older files are requested, fresh task lists still get their own budget.
	scannedWithOlder := ScanClaudeRoot(root, now, nil, true, true)
	if _, ok := scannedWithOlder["ctasks.fresh-sess"]; !ok {
		t.Fatalf("expected fresh task list to survive even with older=true")
	}
}

func TestClaudeWatcherRescansOnRestartAndWatchesOnlyFreshTaskDirs(t *testing.T) {
	root := t.TempDir()
	var mu sync.Mutex
	cur := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)
	getNow := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return cur
	}
	advance := func(d time.Duration) {
		mu.Lock()
		cur = cur.Add(d)
		mu.Unlock()
	}

	writeFileWithTime(t, filepath.Join(root, "plans", "live.md"), "# V1\n\n## Stage\n- [ ] Step 1\n", cur)
	writeFileWithTime(t, filepath.Join(root, "tasks", "fresh-task", "1.json"), `{"id":"1","subject":"Fresh","status":"in_progress","blockedBy":[]}`, cur)
	writeFileWithTime(t, filepath.Join(root, "tasks", "stale-task", "1.json"), `{"id":"1","subject":"Stale","status":"pending","blockedBy":[]}`, cur.Add(-48*time.Hour))
	if err := os.Chtimes(filepath.Join(root, "tasks", "stale-task"), cur.Add(-48*time.Hour), cur.Add(-48*time.Hour)); err != nil {
		t.Fatal(err)
	}

	watcher := NewClaudeWatcher(
		root,
		true,
		nil,
		WithClaudeClock(getNow),
		WithClaudeTimings(30*time.Millisecond, 60*time.Second, 5*time.Minute),
	)
	watcher.idlePollInterval = 15 * time.Millisecond
	defer watcher.Stop()

	list := watcher.List(false)
	if len(list) != 2 {
		t.Fatalf("initial list = %d, want 2", len(list))
	}
	// Check that stale-task is NOT watched, while fresh-task IS watched.
	watched := watcher.WatchedPaths()
	staleDir := filepath.Join(root, "tasks", "stale-task")
	freshDir := filepath.Join(root, "tasks", "fresh-task")
	if watched[staleDir] {
		t.Fatalf("stale task dir %s (>24h old) must not be watched", staleDir)
	}
	if !watched[freshDir] {
		t.Fatalf("fresh task dir %s should be watched", freshDir)
	}

	// Let watcher go idle and stop.
	advance(6 * time.Minute)
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && watcher.Running() {
		time.Sleep(15 * time.Millisecond)
	}
	if watcher.Running() {
		t.Fatalf("watcher did not stop after idle timeout")
	}

	// While watcher is stopped, modify live.md.
	writeFileWithTime(t, filepath.Join(root, "plans", "live.md"), "# V2 Updated\n\n## Stage\n- [x] Step 1\n", getNow())

	// Restart via List -> must rescan immediately and see V2 Updated (not wait 60s).
	restarted := watcher.List(false)
	var title string
	for _, p := range restarted {
		if p.ID == "cplan.live" {
			title = p.Title
		}
	}
	if title != "V2 Updated" {
		t.Fatalf("after restart after idle stop, cplan.live title = %q, want %q", title, "V2 Updated")
	}
}

func TestClaudeCacheDoesNotCacheReadErrorsAndPrunesProjectNames(t *testing.T) {
	root := t.TempDir()
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	taskDir := filepath.Join(root, "tasks", "sess-retry")
	projDir := filepath.Join(root, "projects", "-tmp-demo-app")
	if err := os.MkdirAll(taskDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(projDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(projDir, "sess-retry.jsonl"), []byte(""), 0o644); err != nil {
		t.Fatal(err)
	}

	// Write corrupt JSON with exact length equal to valid JSON so size+mtime can collide.
	validJSON := `{"id":"1","subject":"Build","status":"pending"}`
	corruptJSON := `{bad json padded to match exact byte length!!!}`
	if len(corruptJSON) != len(validJSON) {
		t.Fatalf("test setup length mismatch: %d vs %d", len(corruptJSON), len(validJSON))
	}
	taskPath := filepath.Join(taskDir, "1.json")
	if err := os.WriteFile(taskPath, []byte(corruptJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(taskPath, now, now); err != nil {
		t.Fatal(err)
	}

	cache := newClaudeScanCache()
	first := scanClaudeRootCached(root, now, nil, cache, true, true)
	if got := first["ctasks.sess-retry"].ReadError; got == "" {
		t.Fatalf("expected initial read error for corrupt task JSON, got %+v", first["ctasks.sess-retry"])
	}
	if _, ok := cache.projectNames["sess-retry"]; !ok {
		t.Fatalf("expected projectNames to cache sess-retry")
	}

	// Replace with valid JSON having the EXACT same size and mtime; must not stay stuck in read_error!
	if err := os.WriteFile(taskPath, []byte(validJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(taskPath, now, now); err != nil {
		t.Fatal(err)
	}
	second := scanClaudeRootCached(root, now, nil, cache, false, true)
	if got := second["ctasks.sess-retry"]; got.ReadError != "" || len(got.Steps) != 1 || got.Steps[0].Text != "Build" {
		t.Fatalf("expected transient read error to recover on rescan, got %+v", got)
	}

	// Remove task session directory; cache.projectNames must prune it.
	if err := os.RemoveAll(taskDir); err != nil {
		t.Fatal(err)
	}
	_ = scanClaudeRootCached(root, now, nil, cache, false, true)
	if _, stillCached := cache.projectNames["sess-retry"]; stillCached {
		t.Fatalf("expected deleted session to be pruned from cache.projectNames")
	}
}
