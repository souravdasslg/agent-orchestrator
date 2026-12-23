package planviz

import (
	"context"
	"encoding/json"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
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
	active, err := svc.List(ctx, "", false, SourceScopeAll)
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
	withOlder, err := svc.List(ctx, "", true, SourceScopeAll)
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
	filtered, err := svc.List(ctx, "ao-demo", true, SourceScopeAll)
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

func TestServiceListAOOnlyDoesNotStartClaudeReader(t *testing.T) {
	ctx := context.Background()
	st := sqlitetest.MustOpen(t)
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)

	claudeRoot := t.TempDir()
	writeFileWithTime(t, filepath.Join(claudeRoot, "plans", "external.md"), "# External\n\n## Run\n- [ ] Step\n", now)

	watcher := NewClaudeWatcher(claudeRoot, true, nil, WithClaudeClock(func() time.Time { return now }))
	svc := NewService(st, nil, WithServiceClock(func() time.Time { return now }), WithClaudeWatcher(watcher))
	defer svc.Close()

	aoPlans, err := svc.List(ctx, "", false, SourceScopeAO)
	if err != nil {
		t.Fatalf("List AO-only: %v", err)
	}
	if watcher.Running() {
		t.Fatalf("AO-only List must not start the Claude Code reader")
	}
	for _, p := range aoPlans {
		if p.Source == SourceClaudePlan || p.Source == SourceClaudeTasks {
			t.Fatalf("AO-only List leaked external plan %+v", p)
		}
	}

	allPlans, err := svc.List(ctx, "", false, SourceScopeAll)
	if err != nil {
		t.Fatalf("List all: %v", err)
	}
	if !watcher.Running() {
		t.Fatalf("List all should start the Claude Code reader")
	}
	if len(allPlans) != 1 || allPlans[0].ID != "cplan.external" {
		t.Fatalf("List all = %+v, want [cplan.external]", allPlans)
	}
}

func TestClaudeReaderStopsAfterPlansStreamClosesWithSidebarStreamOpen(t *testing.T) {
	st := sqlitetest.MustOpen(t)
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

	claudeRoot := t.TempDir()
	writeFileWithTime(t, filepath.Join(claudeRoot, "plans", "live.md"), "# Live\n\n## Stage\n- [ ] Step\n", cur)

	watcher := NewClaudeWatcher(
		claudeRoot,
		true,
		nil,
		WithClaudeClock(getNow),
		WithClaudeTimings(30*time.Millisecond, 5*time.Second, 5*time.Minute),
	)
	// Fast idle ticker poll so advancing the injected clock stops the watcher quickly.
	watcher.idlePollInterval = 15 * time.Millisecond

	svc := NewService(st, nil, WithServiceClock(getNow), WithClaudeWatcher(watcher))
	defer svc.Close()

	// Sidebar opens an AO-only stream -> must NOT start the Claude Code reader.
	_, closeSidebar := svc.Subscribe(false)
	defer closeSidebar()
	if watcher.Running() {
		t.Fatalf("AO-only sidebar stream must not start Claude Code reader")
	}

	// Plans page opens an all-plans stream -> starts the Claude Code reader.
	_, closePlansPage := svc.Subscribe(true)
	if !watcher.Running() {
		t.Fatalf("Plans page stream should start Claude Code reader")
	}

	// Plans page closes while sidebar stream stays open.
	closePlansPage()

	// Before 5 minutes elapse, reader stays running.
	advance(4 * time.Minute)
	time.Sleep(40 * time.Millisecond)
	if !watcher.Running() {
		t.Fatalf("reader stopped before 5 minutes elapsed")
	}

	// Past 5 minutes, reader stops even though sidebar stream is still open.
	advance(2 * time.Minute)
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && watcher.Running() {
		time.Sleep(15 * time.Millisecond)
	}
	if watcher.Running() {
		t.Fatalf("expected Claude Code reader to stop 5 minutes after Plans stream closed while sidebar stream stayed open")
	}
}

func TestServiceIdleSessionSpanningPlanDoesNotCountAsRunning(t *testing.T) {
	ctx := context.Background()
	st := sqlitetest.MustOpen(t)
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)

	if err := st.UpsertProject(ctx, domain.ProjectRecord{
		ID:           "ao-idle-test",
		Path:         filepath.Join(t.TempDir(), "ao-idle-test"),
		RegisteredAt: now,
	}); err != nil {
		t.Fatal(err)
	}

	rec := NewRecorder(st, nil).WithClock(func() time.Time { return now.Add(-2 * time.Minute) })
	hook := WrapChatStore(st, rec, nil)

	seedSpanning := func(sessID domain.SessionID, convID, turnID, ptID string, activity domain.ActivityState, completeTurn bool) domain.SessionID {
		sess, err := st.CreateSession(ctx, domain.SessionRecord{
			ID:          sessID,
			ProjectID:   "ao-idle-test",
			Kind:        domain.KindWorker,
			Harness:     domain.HarnessClaudeCode,
			Mode:        domain.SessionModeChat,
			DisplayName: string(sessID),
			Activity:    domain.Activity{State: activity, LastActivityAt: now},
			CreatedAt:   now.Add(-10 * time.Minute),
			UpdatedAt:   now,
			Metadata:    domain.SessionMetadata{ControllerGeneration: "gen-" + string(sessID)},
		})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := st.CreateConversation(ctx, convID, domain.ConversationScopeSession, "ao-idle-test", sess.ID, now); err != nil {
			t.Fatal(err)
		}
		if _, err := st.AppendUserMessage(ctx, convID, sess.ID, "gen-"+string(sessID), domain.ConversationMessage{
			ID: "msg-" + turnID, Origin: domain.MessageOriginHuman, Text: "work", ClientMessageID: "c-" + turnID,
		}, turnID, now.Add(-5*time.Minute)); err != nil {
			t.Fatal(err)
		}
		if err := st.BindTurnToProvider(ctx, turnID, ptID, now.Add(-5*time.Minute)); err != nil {
			t.Fatal(err)
		}
		if _, err := hook.SetTurnPlan(ctx, convID, ptID, domain.ConversationPlan{
			SpansTurns: true,
			Steps: []domain.ConversationPlanStep{
				{Text: "Step 1", Status: domain.PlanStepCompleted},
				{Text: "Step 2", Status: domain.PlanStepInProgress},
			},
		}); err != nil {
			t.Fatal(err)
		}
		if completeTurn {
			if err := st.SettleTurn(ctx, convID, ptID, domain.TurnStateCompleted, "", now.Add(-1*time.Minute)); err != nil {
				t.Fatal(err)
			}
		}
		return sess.ID
	}

	seedSpanning("sess-active", "conv-active", "t-active", "pt-active", domain.ActivityActive, false)
	idleSessID := seedSpanning("sess-idle", "conv-idle", "t-idle", "pt-idle", domain.ActivityIdle, true)

	svc := NewService(st, rec, WithServiceClock(func() time.Time { return now }), WithClaudeWatcher(NewClaudeWatcher("", false, nil)))
	defer svc.Close()

	plans, err := svc.List(ctx, "", false, SourceScopeAO)
	if err != nil {
		t.Fatalf("List: %v", err)
	}

	runningCount := 0
	var idlePlan PlanSummary
	for _, p := range plans {
		if p.State == StateRunning {
			runningCount++
		}
		if p.ID == SessionPlanID(idleSessID) {
			idlePlan = p
		}
	}
	if runningCount != 1 {
		t.Fatalf("runningCount = %d, want 1 (idle session leftover to-dos must not count as running); plans=%+v", runningCount, plans)
	}
	if idlePlan.ID == "" || idlePlan.State == StateRunning {
		t.Fatalf("idle session spanning plan = %+v, want non-running paused state", idlePlan)
	}
}

type countingSnapshotReader struct {
	inner ConversationSnapshotReader
	calls int
}

func (c *countingSnapshotReader) LoadConversationSnapshot(ctx context.Context, conversationID string) (store.ConversationSnapshot, error) {
	c.calls++
	return c.inner.LoadConversationSnapshot(ctx, conversationID)
}

func TestServiceListDoesNotCallSnapshotReader(t *testing.T) {
	ctx := context.Background()
	st := sqlitetest.MustOpen(t)
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)

	if err := st.UpsertProject(ctx, domain.ProjectRecord{
		ID:           "ao-nosnap",
		Path:         filepath.Join(t.TempDir(), "ao-nosnap"),
		RegisteredAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	sess, err := st.CreateSession(ctx, domain.SessionRecord{
		ID:          "sess-nosnap",
		ProjectID:   "ao-nosnap",
		Kind:        domain.KindWorker,
		Harness:     domain.HarnessClaudeCode,
		Mode:        domain.SessionModeChat,
		DisplayName: "No snapshot in list",
		Activity:    domain.Activity{State: domain.ActivityActive, LastActivityAt: now},
		CreatedAt:   now.Add(-5 * time.Minute),
		UpdatedAt:   now,
		Metadata:    domain.SessionMetadata{ControllerGeneration: "gen-ns"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateConversation(ctx, "conv-ns", domain.ConversationScopeSession, "ao-nosnap", sess.ID, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.AppendUserMessage(ctx, "conv-ns", sess.ID, "gen-ns", domain.ConversationMessage{
		ID: "msg-ns", Origin: domain.MessageOriginHuman, Text: "go", ClientMessageID: "c-ns",
	}, "t-ns", now.Add(-4*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if err := st.BindTurnToProvider(ctx, "t-ns", "pt-ns", now.Add(-4*time.Minute)); err != nil {
		t.Fatal(err)
	}
	rec := NewRecorder(st, nil).WithClock(func() time.Time { return now.Add(-3 * time.Minute) })
	hook := WrapChatStore(st, rec, nil)
	if _, err := hook.SetTurnPlan(ctx, "conv-ns", "pt-ns", domain.ConversationPlan{
		SpansTurns: true,
		Steps: []domain.ConversationPlanStep{
			{Text: "Step A", Status: domain.PlanStepCompleted},
			{Text: "Step B", Status: domain.PlanStepInProgress},
		},
	}); err != nil {
		t.Fatal(err)
	}

	counter := &countingSnapshotReader{inner: st}
	svc := NewService(
		st,
		rec,
		WithServiceClock(func() time.Time { return now }),
		WithClaudeWatcher(NewClaudeWatcher("", false, nil)),
		WithSnapshotReader(counter),
	)
	defer svc.Close()

	plans, err := svc.List(ctx, "", false, SourceScopeAO)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(plans) != 1 || plans[0].ID != SessionPlanID(sess.ID) || plans[0].Done != 1 || plans[0].Total != 2 {
		t.Fatalf("List = %+v, want 1 summary with 1/2", plans)
	}
	if counter.calls != 0 {
		t.Fatalf("List called LoadConversationSnapshot %d times, want 0", counter.calls)
	}

	// Get for the selected plan still loads the full detail snapshot.
	if _, ok, err := svc.Get(ctx, SessionPlanID(sess.ID)); err != nil || !ok {
		t.Fatalf("Get = (%v, %v)", ok, err)
	}
	if counter.calls != 1 {
		t.Fatalf("Get called LoadConversationSnapshot %d times, want 1", counter.calls)
	}
}

func TestServiceShowsEachPieceOfWorkOnceAndOnlyWorkingAgentsAsRunning(t *testing.T) {
	ctx := context.Background()
	st := sqlitetest.MustOpen(t)
	now := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	root := t.TempDir()
	if err := st.UpsertProject(ctx, domain.ProjectRecord{ID: "ao-demo", Path: filepath.Join(t.TempDir(), "ao-demo"), RegisteredAt: now}); err != nil {
		t.Fatal(err)
	}
	session := func(name, native string, state domain.ActivityState, last time.Time) domain.SessionRecord {
		t.Helper()
		sess, err := st.CreateSession(ctx, domain.SessionRecord{
			ProjectID: "ao-demo", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode, Mode: domain.SessionModeChat, DisplayName: name,
			Activity: domain.Activity{State: state, LastActivityAt: last}, CreatedAt: last, UpdatedAt: last,
			Metadata: domain.SessionMetadata{ControllerGeneration: "gen-" + name, ProviderConversationID: native},
		})
		if err != nil {
			t.Fatal(err)
		}
		return sess
	}
	yesterday := now.Add(-30 * time.Hour)
	builder := session("Builder", "native-builder", domain.ActivityIdle, now.Add(-time.Hour))
	captain := session("Captain", "native-captain", domain.ActivityIdle, yesterday)
	solo := session("Fix search", "native-solo", domain.ActivityActive, now)

	job := domain.CrewJob{
		ID: "job-1", ProjectID: "ao-demo", Title: "Write the specs", Phase: domain.CrewJobPhaseRunning, Branch: "crew/specs",
		Seats: []domain.CrewJobSeat{
			{JobID: "job-1", MemberID: "captain", SessionID: captain.ID, CreatedAt: yesterday},
			{JobID: "job-1", MemberID: "builder", Position: 1, SessionID: builder.ID, CreatedAt: yesterday},
		},
		Tasks:     []domain.CrewTask{{ID: "t1", JobID: "job-1", Title: "Write them", State: domain.CrewTaskInProgress, UpdatedAt: yesterday}},
		CreatedAt: yesterday, UpdatedAt: yesterday,
	}
	if err := st.CreateCrewJob(ctx, job); err != nil {
		t.Fatal(err)
	}

	task := func(list, id, status string, at time.Time) {
		t.Helper()
		writeFileWithTime(t, filepath.Join(root, "tasks", list, id+".json"), `{"id":"`+id+`","subject":"Step `+id+`","status":"`+status+`"}`, at)
	}
	rec := NewRecorder(st, nil).WithClock(func() time.Time { return yesterday })
	hook := WrapChatStore(st, rec, nil)
	if _, err := st.CreateConversation(ctx, "conv-b", domain.ConversationScopeSession, "ao-demo", builder.ID, yesterday); err != nil {
		t.Fatal(err)
	}
	if _, err := st.AppendUserMessage(ctx, "conv-b", builder.ID, "gen-Builder", domain.ConversationMessage{
		ID: "m-b", Origin: domain.MessageOriginHuman, Text: "go", ClientMessageID: "c-b",
	}, "t-b", yesterday); err != nil {
		t.Fatal(err)
	}
	if err := st.BindTurnToProvider(ctx, "t-b", "pt-b", yesterday); err != nil {
		t.Fatal(err)
	}
	if _, err := hook.SetTurnPlan(ctx, "conv-b", "pt-b", domain.ConversationPlan{SpansTurns: true, Steps: []domain.ConversationPlanStep{
		{Text: "Step 3", Status: domain.PlanStepInProgress},
	}}); err != nil {
		t.Fatal(err)
	}
	if err := st.SettleTurn(ctx, "conv-b", "pt-b", domain.TurnStateCompleted, "", yesterday); err != nil {
		t.Fatal(err)
	}
	task("native-builder", "1", "completed", yesterday)
	task("native-builder", "2", "completed", yesterday)
	task("native-builder", "3", "pending", yesterday)
	task("native-solo", "1", "in_progress", now.Add(-time.Hour))
	task("outside-stale", "1", "in_progress", now.Add(-time.Hour))
	task("outside-live", "1", "in_progress", now.Add(-time.Minute))

	clock := func() time.Time { return now }
	svc := NewService(st, rec, WithServiceClock(clock), WithClaudeWatcher(NewClaudeWatcher(root, true, nil, WithClaudeClock(clock))))
	defer svc.Close()
	plans, err := svc.List(ctx, "", false, SourceScopeAll)
	if err != nil {
		t.Fatal(err)
	}
	got := make(map[string]PlanSummary, len(plans))
	for _, p := range plans {
		got[p.ID] = p
	}
	want := map[string]PlanState{
		SessionPlanID(builder.ID): StateIdle,
		SessionPlanID(solo.ID):    StateRunning,
		CrewPlanID("job-1"):       StateIdle,
		"ctasks.outside-stale":    StateIdle,
		"ctasks.outside-live":     StateRunning,
	}
	if len(got) != len(want) {
		t.Fatalf("plans = %+v, want %d rows", plans, len(want))
	}
	for id, state := range want {
		if got[id].State != state {
			t.Errorf("%s = %q, want %q", id, got[id].State, state)
		}
	}
	row := got[SessionPlanID(builder.ID)]
	if row.Done != 2 || row.Total != 3 || row.JobID != "job-1" || row.Member == nil || row.Member.ID != "builder" || row.Next != "Step 3" {
		t.Fatalf("builder row = %+v, want 2/3 of its own list inside job-1", row)
	}
	// A restart touches every session; the end of its last turn still says when it stopped.
	if row.LastActiveAt == nil || !row.LastActiveAt.Equal(yesterday) {
		t.Fatalf("builder stopped at %v, want %v", row.LastActiveAt, yesterday)
	}

	detail, ok, err := svc.Get(ctx, "ctasks.native-builder")
	if err != nil || !ok || detail.ID != SessionPlanID(builder.ID) || len(detail.Steps) != 3 {
		t.Fatalf("old task list link = %+v (%v, %v), want the builder's plan with 3 steps", detail.PlanSummary, ok, err)
	}
	if detail.Steps[2].StartedAt == nil {
		t.Fatal("the recorded start time of step 3 is lost")
	}
}
