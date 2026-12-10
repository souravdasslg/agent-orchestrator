package planviz

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

type fakeNotifier struct {
	ids []string
}

func (f *fakeNotifier) Notify(id string) {
	f.ids = append(f.ids, id)
}

type failingRevisionStore struct {
	err error
}

func (f *failingRevisionStore) AppendPlanvizRevision(context.Context, string, string, string, time.Time, int, func(string) bool) (int, bool, error) {
	return 0, false, f.err
}
func (f *failingRevisionStore) ListPlanvizRevisions(context.Context, string, string) ([]store.PlanvizRevisionRow, error) {
	return nil, f.err
}
func (f *failingRevisionStore) PlanvizConversationSessionID(context.Context, string) (string, bool, error) {
	return "", false, f.err
}
func (f *failingRevisionStore) AppendPlanvizCrewRevision(context.Context, string, string, time.Time, int, func(string) bool) (int, bool, error) {
	return 0, false, f.err
}
func (f *failingRevisionStore) ListPlanvizCrewRevisions(context.Context, string) ([]store.PlanvizRevisionRow, error) {
	return nil, f.err
}

func openTestSQLiteStore(t *testing.T) *store.Store {
	t.Helper()
	return sqlitetest.MustOpen(t)
}

func seedConversationTurn(t *testing.T, s *store.Store, sessID domain.SessionID, convID, turnID, providerTurnID string) {
	t.Helper()
	ctx := context.Background()
	now := time.Date(2026, 12, 10, 14, 0, 0, 0, time.UTC)
	if err := s.UpsertProject(ctx, domain.ProjectRecord{
		ID:           "proj-1",
		Path:         t.TempDir(),
		RegisteredAt: now,
	}); err != nil {
		t.Fatalf("UpsertProject: %v", err)
	}
	sess, err := s.CreateSession(ctx, domain.SessionRecord{
		ID:        sessID,
		ProjectID: "proj-1",
		Kind:      domain.KindWorker,
		Harness:   domain.HarnessClaudeCode,
		Mode:      domain.SessionModeChat,
		Activity:  domain.Activity{State: domain.ActivityActive, LastActivityAt: now},
		CreatedAt: now,
		UpdatedAt: now,
		Metadata: domain.SessionMetadata{
			ControllerGeneration: "gen-1",
		},
	})
	if err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	if _, err := s.CreateConversation(ctx, convID, domain.ConversationScopeSession, "proj-1", sess.ID, now); err != nil {
		t.Fatalf("CreateConversation: %v", err)
	}
	created, err := s.AppendUserMessage(ctx, convID, sess.ID, "gen-1", domain.ConversationMessage{
		ID:              "msg-" + turnID,
		Origin:          domain.MessageOriginHuman,
		Text:            "Add dark mode",
		ClientMessageID: "client-" + turnID,
	}, turnID, now)
	if err != nil || !created {
		t.Fatalf("AppendUserMessage: created=%v err=%v", created, err)
	}
	if err := s.BindTurnToProvider(ctx, turnID, providerTurnID, now); err != nil {
		t.Fatalf("BindTurnToProvider: %v", err)
	}
}

func TestRecorderRecordsChangesSkipsRepeatsAndChainsSpanningPlans(t *testing.T) {
	ctx := context.Background()
	s := openTestSQLiteStore(t)
	seedConversationTurn(t, s, "sess-1", "conv-1", "t-1", "pt-1")

	now := time.Date(2026, 12, 10, 14, 25, 0, 0, time.UTC)
	notifier := &fakeNotifier{}
	rec := NewRecorder(s, notifier).WithClock(func() time.Time { return now })

	plan1 := domain.ConversationPlan{
		SpansTurns: true,
		Steps: []domain.ConversationPlanStep{
			{Text: "Read theme code", Status: domain.PlanStepInProgress},
			{Text: "Add dark palette", Status: domain.PlanStepPending},
		},
	}
	changed, err := rec.RecordSessionPlan(ctx, "conv-1", "pt-1", plan1)
	if err != nil || !changed {
		t.Fatalf("first record = (%v, %v), want (true, nil)", changed, err)
	}

	// Re-sending identical plan on next turn is deduplicated.
	now = now.Add(30 * time.Second)
	changed, err = rec.RecordSessionPlan(ctx, "conv-1", "pt-2", plan1)
	if err != nil || changed {
		t.Fatalf("repeat record across spanning turns = (%v, %v), want (false, nil)", changed, err)
	}

	// Advancing a step on turn 2 chains onto revision 2.
	now = now.Add(48 * time.Second)
	plan2 := domain.ConversationPlan{
		SpansTurns: true,
		Steps: []domain.ConversationPlanStep{
			{Text: "Read theme code", Status: domain.PlanStepCompleted},
			{Text: "Add dark palette", Status: domain.PlanStepInProgress},
		},
	}
	changed, err = rec.RecordSessionPlan(ctx, "conv-1", "pt-2", plan2)
	if err != nil || !changed {
		t.Fatalf("second change = (%v, %v), want (true, nil)", changed, err)
	}

	rows, err := s.ListPlanvizRevisions(ctx, "conv-1", SpanningTurnKey)
	if err != nil {
		t.Fatalf("ListPlanvizRevisions: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("got %d spanning revisions, want 2", len(rows))
	}
	if len(notifier.ids) != 2 {
		t.Fatalf("got %d notifications, want 2", len(notifier.ids))
	}
}

func TestChatStoreHookRecordsOnSuccessAndSwallowsRecorderErrors(t *testing.T) {
	ctx := context.Background()
	s := openTestSQLiteStore(t)
	seedConversationTurn(t, s, "sess-hook", "conv-hook", "t-1", "pt-1")

	// 1. Real recorder: records only when SetTurnPlan matches an existing turn.
	rec := NewRecorder(s, nil)
	hook := WrapChatStore(s, rec, nil)

	plan := domain.ConversationPlan{
		Steps: []domain.ConversationPlanStep{
			{Text: "Inspect files", Status: domain.PlanStepInProgress},
		},
	}

	found, err := hook.SetTurnPlan(ctx, "conv-hook", "missing-turn", plan)
	if err != nil || found {
		t.Fatalf("missing turn = (%v, %v), want (false, nil)", found, err)
	}
	rows, err := s.ListPlanvizRevisions(ctx, "conv-hook", "missing-turn")
	if err != nil || len(rows) != 0 {
		t.Fatalf("missing turn must not record revisions: len=%d err=%v", len(rows), err)
	}

	found, err = hook.SetTurnPlan(ctx, "conv-hook", "pt-1", plan)
	if err != nil || !found {
		t.Fatalf("valid turn = (%v, %v), want (true, nil)", found, err)
	}
	rows, err = s.ListPlanvizRevisions(ctx, "conv-hook", "pt-1")
	if err != nil || len(rows) != 1 {
		t.Fatalf("valid turn must record 1 revision: len=%d err=%v", len(rows), err)
	}

	// 2. Failing recorder: SetTurnPlan still succeeds and never fails the chat path.
	failingRec := NewRecorder(&failingRevisionStore{err: errors.New("disk full")}, nil)
	failingHook := WrapChatStore(s, failingRec, nil)
	found, err = failingHook.SetTurnPlan(ctx, "conv-hook", "pt-1", domain.ConversationPlan{
		Steps: []domain.ConversationPlanStep{
			{Text: "Inspect files", Status: domain.PlanStepCompleted},
		},
	})
	if err != nil || !found {
		t.Fatalf("SetTurnPlan with failing recorder = (%v, %v), want (true, nil)", found, err)
	}
}

func TestStoreRevisionCap200PreservesFirstAndTrailing(t *testing.T) {
	ctx := context.Background()
	s := sqlitetest.MustOpen(t)
	base := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)

	if err := s.UpsertProject(ctx, domain.ProjectRecord{
		ID: "proj-cap", Path: "/tmp/proj-cap", RegisteredAt: base,
	}); err != nil {
		t.Fatal(err)
	}
	sess, err := s.CreateSession(ctx, domain.SessionRecord{
		ProjectID: "proj-cap", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode,
		Mode: domain.SessionModeChat, CreatedAt: base, UpdatedAt: base,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateConversation(ctx, "conv-cap", domain.ConversationScopeSession, "proj-cap", sess.ID, base); err != nil {
		t.Fatal(err)
	}

	now := base
	rec := NewRecorder(s, nil).WithClock(func() time.Time { return now })
	for i := 1; i <= 250; i++ {
		now = base.Add(time.Duration(i) * time.Second)
		recorded, err := rec.RecordSessionPlan(ctx, "conv-cap", "pt-cap", domain.ConversationPlan{
			Steps: []domain.ConversationPlanStep{
				{Text: fmt.Sprintf("Step %d", i), Status: domain.PlanStepInProgress},
			},
		})
		if err != nil || !recorded {
			t.Fatalf("rev %d: recorded=%v err=%v", i, recorded, err)
		}
	}

	rows, err := s.ListPlanvizRevisions(ctx, "conv-cap", "pt-cap")
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != MaxRevisionsPerTurn {
		t.Fatalf("stored revisions = %d, want %d", len(rows), MaxRevisionsPerTurn)
	}
	if rows[0].Revision != 1 || rows[1].Revision != 52 || rows[len(rows)-1].Revision != 250 {
		t.Fatalf("kept revisions = [%d, %d, ..., %d], want [1, 52, ..., 250]",
			rows[0].Revision, rows[1].Revision, rows[len(rows)-1].Revision)
	}
}

func TestDeletingCrewJobCascadesPlanvizCrewRevisions(t *testing.T) {
	ctx := context.Background()
	dataDir := t.TempDir()
	s := sqlitetest.MustOpenAt(t, dataDir)
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)

	if err := s.UpsertProject(ctx, domain.ProjectRecord{
		ID: "proj-cascade", Path: "/tmp/proj-cascade", RegisteredAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	job := domain.CrewJob{
		ID:        "job-cascade",
		ProjectID: "proj-cascade",
		Title:     "Cascade test",
		InputText: "Delete me",
		Phase:     domain.CrewJobPhaseRunning,
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := s.CreateCrewJob(ctx, job); err != nil {
		t.Fatal(err)
	}

	rec := NewRecorder(s, nil).WithClock(func() time.Time { return now })
	recorded, err := rec.RecordCrewPlan(ctx, job.ID, "Test", []StepSnapshot{
		{Text: "Step 1", Status: StepInProgress},
	})
	if err != nil || !recorded {
		t.Fatalf("RecordCrewPlan = (%v, %v)", recorded, err)
	}
	rows, err := s.ListPlanvizCrewRevisions(ctx, job.ID)
	if err != nil || len(rows) != 1 {
		t.Fatalf("before delete: rows=%d err=%v", len(rows), err)
	}

	raw, err := sql.Open("sqlite", "file:"+filepath.Join(dataDir, "ao.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = raw.Close() })
	if _, err := raw.ExecContext(ctx, `DELETE FROM crew_jobs WHERE id = ?`, job.ID); err != nil {
		t.Fatalf("delete crew_jobs: %v", err)
	}

	after, err := s.ListPlanvizCrewRevisions(ctx, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(after) != 0 {
		t.Fatalf("expected 0 planviz_crew_revisions after crew_jobs delete, got %d", len(after))
	}
}

type unknownSessionRevisionStore struct{}

func (u *unknownSessionRevisionStore) AppendPlanvizRevision(context.Context, string, string, string, time.Time, int, func(string) bool) (int, bool, error) {
	return 1, true, nil
}
func (u *unknownSessionRevisionStore) ListPlanvizRevisions(context.Context, string, string) ([]store.PlanvizRevisionRow, error) {
	return nil, nil
}
func (u *unknownSessionRevisionStore) AppendPlanvizCrewRevision(context.Context, string, string, time.Time, int, func(string) bool) (int, bool, error) {
	return 1, true, nil
}
func (u *unknownSessionRevisionStore) ListPlanvizCrewRevisions(context.Context, string) ([]store.PlanvizRevisionRow, error) {
	return nil, nil
}
func (u *unknownSessionRevisionStore) PlanvizConversationSessionID(context.Context, string) (string, bool, error) {
	return "", false, nil
}

func TestRecorderSkipsNotifyWhenSessionIDUnknown(t *testing.T) {
	notifier := &fakeNotifier{}
	rec := NewRecorder(&unknownSessionRevisionStore{}, notifier)

	recorded, err := rec.RecordSessionPlan(context.Background(), "conv-orphan", "pt-1", domain.ConversationPlan{
		Steps: []domain.ConversationPlanStep{{Text: "Step 1", Status: domain.PlanStepInProgress}},
	})
	if err != nil || !recorded {
		t.Fatalf("RecordSessionPlan = (%v, %v), want (true, nil)", recorded, err)
	}
	if len(notifier.ids) != 0 {
		t.Fatalf("expected no notification for unknown session, got %v", notifier.ids)
	}
}
