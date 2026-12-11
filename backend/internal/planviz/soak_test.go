package planviz

import (
	"context"
	"fmt"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
)

func TestPlanvizRecorderAndWatcherSoak(t *testing.T) {
	ctx := context.Background()
	st := sqlitetest.MustOpen(t)
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)

	if err := st.UpsertProject(ctx, domain.ProjectRecord{
		ID:           "soak-proj",
		Path:         t.TempDir(),
		RegisteredAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	sess, err := st.CreateSession(ctx, domain.SessionRecord{
		ProjectID: "soak-proj",
		Kind:      domain.KindWorker,
		Harness:   domain.HarnessClaudeCode,
		Mode:      domain.SessionModeChat,
		Activity:  domain.Activity{State: domain.ActivityActive, LastActivityAt: now},
		CreatedAt: now,
		UpdatedAt: now,
		Metadata:  domain.SessionMetadata{ControllerGeneration: "gen-soak"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateConversation(ctx, "conv-soak", domain.ConversationScopeSession, "soak-proj", sess.ID, now); err != nil {
		t.Fatal(err)
	}

	// 1. Recorder soak: 10,000 revisions across 50 turns (200 per turn), plus verify cap & flat memory.
	runtime.GC()
	var memBefore runtime.MemStats
	runtime.ReadMemStats(&memBefore)
	goroutinesBefore := runtime.NumGoroutine()

	cur := now
	rec := NewRecorder(st, nil).WithClock(func() time.Time {
		cur = cur.Add(time.Second)
		return cur
	})

	const turns = 50
	const revsPerTurn = 200
	for turn := 0; turn < turns; turn++ {
		turnID := fmt.Sprintf("turn-%02d", turn)
		for r := 0; r < revsPerTurn; r++ {
			changed, err := rec.RecordSessionPlan(ctx, "conv-soak", turnID, domain.ConversationPlan{
				Steps: []domain.ConversationPlanStep{
					{Text: fmt.Sprintf("Step %d-%d", turn, r), Status: domain.PlanStepInProgress},
					{Text: "Final step", Status: domain.PlanStepPending},
				},
			})
			if err != nil || !changed {
				t.Fatalf("turn %d rev %d: changed=%v err=%v", turn, r, changed, err)
			}
		}
		// One extra revision past cap (201st) verifies middle pruning keeps count at 200.
		if _, err := rec.RecordSessionPlan(ctx, "conv-soak", turnID, domain.ConversationPlan{
			Steps: []domain.ConversationPlanStep{
				{Text: fmt.Sprintf("Step %d-final", turn), Status: domain.PlanStepCompleted},
			},
		}); err != nil {
			t.Fatalf("turn %d cap rev: %v", turn, err)
		}
	}

	rows, err := st.ListPlanvizRevisions(ctx, "conv-soak", "turn-00")
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != MaxRevisionsPerTurn {
		t.Fatalf("turn-00 stored %d revisions, want %d", len(rows), MaxRevisionsPerTurn)
	}
	if rows[0].Revision != 1 || rows[len(rows)-1].Revision != revsPerTurn+1 {
		t.Fatalf("turn-00 kept range [%d..%d], want [1..%d]", rows[0].Revision, rows[len(rows)-1].Revision, revsPerTurn+1)
	}

	// 2. Watcher soak: 500 files changing under a temp AO_PLANVIZ_CLAUDE_DIR, then clean Stop with no goroutine leak.
	claudeRoot := t.TempDir()
	for i := 0; i < 500; i++ {
		p := filepath.Join(claudeRoot, "plans", fmt.Sprintf("plan-%03d.md", i))
		writeFileWithTime(t, p, fmt.Sprintf("# Plan %d\n\n## Stage 1\n- [ ] Task %d\n", i, i), now)
	}

	changedCh := make(chan []string, 64)
	w := NewClaudeWatcher(
		claudeRoot,
		true,
		func(ids []string) {
			select {
			case changedCh <- ids:
			default:
			}
		},
		WithClaudeClock(func() time.Time { return now }),
		WithClaudeTimings(30*time.Millisecond, 10*time.Second, 2*time.Second),
	)
	w.AcquireStream()
	initial := w.List(false)
	if len(initial) == 0 || len(initial) > MaxClaudeFilesPerScan {
		t.Fatalf("initial watcher count = %d, want 1..%d", len(initial), MaxClaudeFilesPerScan)
	}

	// Mutate a batch of files while watcher is active and verify the watcher observes the updates.
	for i := 0; i < 50; i++ {
		p := filepath.Join(claudeRoot, "plans", fmt.Sprintf("plan-%03d.md", i))
		writeFileWithTime(t, p, fmt.Sprintf("# Plan %d\n\n## Stage 1\n- [x] Task %d\n", i, i), now.Add(time.Minute))
	}
	select {
	case <-changedCh:
	case <-time.After(2 * time.Second):
		t.Fatalf("watcher never emitted a change callback after mutating 50 plan files")
	}
	// Verify updated checklist state is reflected in the cached plan.
	updated, found := w.Get("cplan.plan-000")
	if !found || updated.Done != 1 {
		t.Fatalf("watcher did not reflect updated plan-000 after mutation: found=%v done=%d", found, updated.Done)
	}

	w.ReleaseStream()
	w.Stop()

	// Wait briefly for runtime cleanup and assert no leaked goroutines & bounded heap.
	time.Sleep(50 * time.Millisecond)
	runtime.GC()
	var memAfter runtime.MemStats
	runtime.ReadMemStats(&memAfter)
	goroutinesAfter := runtime.NumGoroutine()

	if goroutinesAfter > goroutinesBefore+2 {
		t.Fatalf("goroutine leak: before=%d after=%d", goroutinesBefore, goroutinesAfter)
	}
	var heapGrowthMB float64
	if memAfter.HeapAlloc > memBefore.HeapAlloc {
		heapGrowthMB = float64(memAfter.HeapAlloc-memBefore.HeapAlloc) / (1024 * 1024)
	}
	t.Logf("soak complete: 10050 revisions across 50 turns, 500 watcher files, goroutines %d->%d, heap delta %.2f MB",
		goroutinesBefore, goroutinesAfter, heapGrowthMB)
	if heapGrowthMB > 64 {
		t.Fatalf("unexpected heap growth: %.2f MB", heapGrowthMB)
	}
}
