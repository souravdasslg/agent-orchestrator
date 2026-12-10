package planviz

import (
	"context"
	"encoding/json"
	"path/filepath"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
)

func TestServiceAggregatesAllFourSourcesAndSwitchModeApproval(t *testing.T) {
	ctx := context.Background()
	st := sqlitetest.MustOpen(t)
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)

	// 1. Seed project and two chat sessions: one running with a spanning plan, one waiting on switch_mode.
	if err := st.UpsertProject(ctx, domain.ProjectRecord{
		ID:           "ao-demo",
		Path:         filepath.Join(t.TempDir(), "ao-demo"),
		RegisteredAt: now,
	}); err != nil {
		t.Fatal(err)
	}

	// Session 1: active spanning plan.
	sessRun, err := st.CreateSession(ctx, domain.SessionRecord{
		ID:          "sess-run",
		ProjectID:   "ao-demo",
		Kind:        domain.KindWorker,
		Harness:     domain.HarnessClaudeCode,
		Mode:        domain.SessionModeChat,
		DisplayName: "Dark mode toggle",
		Activity:    domain.Activity{State: domain.ActivityActive, LastActivityAt: now},
		CreatedAt:   now.Add(-10 * time.Minute),
		UpdatedAt:   now,
		Metadata:    domain.SessionMetadata{ControllerGeneration: "gen-1"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateConversation(ctx, "conv-run", domain.ConversationScopeSession, "ao-demo", sessRun.ID, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.AppendUserMessage(ctx, "conv-run", sessRun.ID, "gen-1", domain.ConversationMessage{
		ID: "m-1", Origin: domain.MessageOriginHuman, Text: "Add dark mode", ClientMessageID: "c-1",
	}, "t-1", now.Add(-5*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if err := st.BindTurnToProvider(ctx, "t-1", "pt-1", now.Add(-5*time.Minute)); err != nil {
		t.Fatal(err)
	}
	rec := NewRecorder(st, nil).WithClock(func() time.Time { return now.Add(-4 * time.Minute) })
	hook := WrapChatStore(st, rec, nil)
	if _, err := hook.SetTurnPlan(ctx, "conv-run", "pt-1", domain.ConversationPlan{
		SpansTurns:  true,
		Explanation: "Keeping light theme as default.",
		Steps: []domain.ConversationPlanStep{
			{Text: "Read theme code", Status: domain.PlanStepCompleted},
			{Text: "Add dark palette", Status: domain.PlanStepInProgress},
		},
	}); err != nil {
		t.Fatal(err)
	}

	// Session 2: pending switch_mode approval (waiting for your yes).
	sessWait, err := st.CreateSession(ctx, domain.SessionRecord{
		ID:          "sess-wait",
		ProjectID:   "ao-demo",
		Kind:        domain.KindWorker,
		Harness:     domain.HarnessClaudeCode,
		Mode:        domain.SessionModeChat,
		DisplayName: "Refactor auth",
		Activity:    domain.Activity{State: domain.ActivityActive, LastActivityAt: now},
		CreatedAt:   now.Add(-6 * time.Minute),
		UpdatedAt:   now,
		Metadata:    domain.SessionMetadata{ControllerGeneration: "gen-2"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateConversation(ctx, "conv-wait", domain.ConversationScopeSession, "ao-demo", sessWait.ID, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.AppendUserMessage(ctx, "conv-wait", sessWait.ID, "gen-2", domain.ConversationMessage{
		ID: "m-2", Origin: domain.MessageOriginHuman, Text: "Plan auth refactor", ClientMessageID: "c-2",
	}, "t-2", now.Add(-3*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if err := st.BindTurnToProvider(ctx, "t-2", "pt-2", now.Add(-3*time.Minute)); err != nil {
		t.Fatal(err)
	}
	detailBytes, _ := json.Marshal(map[string]any{
		"protocol": "acp",
		"toolKind": "switch_mode",
		"input":    map[string]any{"plan": "1. Extract middleware\n2. Add tests"},
	})
	if err := st.UpsertActivity(ctx, "conv-wait", "pt-2", domain.ConversationActivity{
		ID:             "act-switch",
		Kind:           domain.ActivityKindApproval,
		Status:         domain.ActivityStatusPending,
		Summary:        "Exit plan mode",
		Detail:         detailBytes,
		RequestID:      "req-1",
		ProviderItemID: "item-switch",
	}, now.Add(-2*time.Minute)); err != nil {
		t.Fatal(err)
	}

	// 2. Seed a crew job awaiting approval.
	job := domain.CrewJob{
		ID:        "job-1",
		ProjectID: "ao-demo",
		Title:     "Dark mode for editor",
		InputText: "Add dark mode",
		Phase:     domain.CrewJobPhaseAwaitingApproval,
		Branch:    "crew/dark-mode",
		Seats:     []domain.CrewJobSeat{{JobID: "job-1", MemberID: "captain", Position: 0, CreatedAt: now}},
		CreatedAt: now.Add(-2 * time.Minute),
		UpdatedAt: now.Add(-1 * time.Minute),
	}
	if err := st.CreateCrewJob(ctx, job); err != nil {
		t.Fatal(err)
	}
	if err := st.UpdateCrewJobPlan(ctx, job.ID, domain.CrewJobPhaseAwaitingApproval, domain.CrewPlan{
		Summary: "Palette then editor",
		Steps:   []string{"Define tokens", "Wire editor"},
	}, nil, nil, []domain.CrewTask{
		{ID: "ct-1", JobID: job.ID, Position: 0, Title: "Define tokens", AssigneeID: "designer", State: domain.CrewTaskPending, UpdatedAt: now},
		{ID: "ct-2", JobID: job.ID, Position: 1, Title: "Wire editor", AssigneeID: "builder", State: domain.CrewTaskPending, UpdatedAt: now},
	}, now); err != nil {
		t.Fatal(err)
	}

	// 3. Seed fake Claude Code root with 1 active plan file, 1 older plan file, and 1 task list.
	claudeRoot := t.TempDir()
	writeFileWithTime(t, filepath.Join(claudeRoot, "plans", "ship-feature.md"), "# Ship feature\n\n## Phase 1\n- [x] Done\n- [ ] Next\n", now.Add(-1*time.Hour))
	writeFileWithTime(t, filepath.Join(claudeRoot, "plans", "ancient.md"), "# Ancient plan\n\n## Old\n- [ ] Stale\n", now.Add(-48*time.Hour))
	writeFileWithTime(t, filepath.Join(claudeRoot, "tasks", "cc-1", "1.json"), `{"id":"1","subject":"Build parser","status":"in_progress","blockedBy":[]}`, now.Add(-30*time.Minute))

	watcher := NewClaudeWatcher(claudeRoot, true, nil, WithClaudeClock(func() time.Time { return now }))
	svc := NewService(st, rec, WithServiceClock(func() time.Time { return now }), WithClaudeWatcher(watcher))
	defer svc.Close()

	// List active (no older).
	active, err := svc.List(ctx, "", false)
	if err != nil {
		t.Fatalf("List active: %v", err)
	}
	byID := map[string]PlanSummary{}
	for _, p := range active {
		byID[p.ID] = p
	}
	wantRunID := SessionPlanID(sessRun.ID)
	wantWaitID := SessionPlanID(sessWait.ID)
	for _, want := range []string{wantRunID, wantWaitID, "crew.job-1", "cplan.ship-feature", "ctasks.cc-1"} {
		if _, ok := byID[want]; !ok {
			t.Fatalf("expected %q in active list, got %v", want, active)
		}
	}
	if _, ok := byID["cplan.ancient"]; ok {
		t.Fatalf("older plan should be excluded unless older=1")
	}

	// List with older=1 includes ancient.md.
	withOlder, err := svc.List(ctx, "", true)
	if err != nil {
		t.Fatal(err)
	}
	foundAncient := false
	for _, p := range withOlder {
		if p.ID == "cplan.ancient" && p.Older {
			foundAncient = true
		}
	}
	if !foundAncient {
		t.Fatalf("expected cplan.ancient with older=1")
	}

	// Project filter excludes Claude Code plans and keeps ao-demo plans.
	filtered, err := svc.List(ctx, "ao-demo", true)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range filtered {
		if p.ProjectID != "ao-demo" {
			t.Fatalf("project filter leaked %+v", p)
		}
	}

	// Get waiting session plan checks proposal text from switch_mode approval.
	waitDetail, ok, err := svc.Get(ctx, wantWaitID)
	if err != nil || !ok {
		t.Fatalf("Get %s = (%v, %v)", wantWaitID, ok, err)
	}
	if waitDetail.State != StateWaiting || waitDetail.ProposalText != "1. Extract middleware\n2. Add tests" {
		t.Fatalf("waiting detail = state:%q proposal:%q", waitDetail.State, waitDetail.ProposalText)
	}
}
