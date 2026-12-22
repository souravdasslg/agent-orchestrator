package crew

import (
	"context"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

func TestDeriveSeatStateCoversAllSixStatesAndStructuredWaits(t *testing.T) {
	now := time.Now().UTC()
	cases := []struct {
		name       string
		job        domain.CrewJob
		seat       domain.CrewJobSeat
		rec        domain.SessionRecord
		hasSession bool
		wantState  domain.CrewSeatState
		wantWait   domain.CrewSeatWaitKind
	}{
		{
			name:      "captain awaiting approval needs you",
			job:       domain.CrewJob{Phase: domain.CrewJobPhaseAwaitingApproval},
			seat:      domain.CrewJobSeat{MemberID: domain.CrewCaptainID},
			wantState: domain.CrewSeatNeedsYou,
			wantWait:  domain.CrewWaitApproval,
		},
		{
			name:      "standby seat waits to be called",
			job:       domain.CrewJob{Phase: domain.CrewJobPhaseRunning},
			seat:      domain.CrewJobSeat{MemberID: "reviewer", Standby: true},
			wantState: domain.CrewSeatWaiting,
			wantWait:  domain.CrewWaitStandby,
		},
		{
			name:      "unspawned member waits for kickoff",
			job:       domain.CrewJob{Phase: domain.CrewJobPhaseAwaitingApproval},
			seat:      domain.CrewJobSeat{MemberID: "builder"},
			wantState: domain.CrewSeatWaiting,
			wantWait:  domain.CrewWaitStart,
		},
		{
			name:       "active session is working",
			job:        domain.CrewJob{Phase: domain.CrewJobPhaseRunning},
			seat:       domain.CrewJobSeat{MemberID: "builder", SessionID: "mer-1"},
			rec:        domain.SessionRecord{Activity: domain.Activity{State: domain.ActivityActive}},
			hasSession: true,
			wantState:  domain.CrewSeatWorking,
		},
		{
			name:       "idle session is idle",
			job:        domain.CrewJob{Phase: domain.CrewJobPhaseRunning},
			seat:       domain.CrewJobSeat{MemberID: "builder", SessionID: "mer-1"},
			rec:        domain.SessionRecord{Activity: domain.Activity{State: domain.ActivityIdle}},
			hasSession: true,
			wantState:  domain.CrewSeatIdle,
		},
		{
			name:       "waiting_input session needs you with input reason",
			job:        domain.CrewJob{Phase: domain.CrewJobPhaseRunning},
			seat:       domain.CrewJobSeat{MemberID: "builder", SessionID: "mer-1"},
			rec:        domain.SessionRecord{Activity: domain.Activity{State: domain.ActivityWaitingInput}},
			hasSession: true,
			wantState:  domain.CrewSeatNeedsYou,
			wantWait:   domain.CrewWaitInput,
		},
		{
			name:       "exited session is failed",
			job:        domain.CrewJob{Phase: domain.CrewJobPhaseRunning},
			seat:       domain.CrewJobSeat{MemberID: "builder", SessionID: "mer-1"},
			rec:        domain.SessionRecord{Activity: domain.Activity{State: domain.ActivityExited}},
			hasSession: true,
			wantState:  domain.CrewSeatFailed,
		},
		{
			name:      "completed seat is done",
			job:       domain.CrewJob{Phase: domain.CrewJobPhaseRunning},
			seat:      domain.CrewJobSeat{MemberID: "designer", CompletedAt: &now},
			wantState: domain.CrewSeatDone,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gotState, gotWait := deriveSeatState(tc.job, tc.seat, tc.rec, tc.hasSession)
			if gotState != tc.wantState {
				t.Fatalf("state = %s, want %s", gotState, tc.wantState)
			}
			var gotKind domain.CrewSeatWaitKind
			if gotWait != nil {
				gotKind = gotWait.Kind
			}
			if gotKind != tc.wantWait {
				t.Fatalf("wait kind = %q, want %q", gotKind, tc.wantWait)
			}
		})
	}
}

type countingBatchStore struct {
	Store
	listCalls int
	getCalls  int
	sessions  []domain.SessionRecord
}

func (c *countingBatchStore) ListSessions(_ context.Context, _ domain.ProjectID) ([]domain.SessionRecord, error) {
	c.listCalls++
	return c.sessions, nil
}

func (c *countingBatchStore) GetSession(ctx context.Context, id domain.SessionID) (domain.SessionRecord, bool, error) {
	c.getCalls++
	for _, s := range c.sessions {
		if s.ID == id {
			return s, true, nil
		}
	}
	return domain.SessionRecord{}, false, nil
}

func (c *countingBatchStore) CrewSessionsWithHeldTurns(context.Context, domain.ProjectID, string) ([]domain.SessionID, error) {
	return nil, nil
}

func (c *countingBatchStore) CrewMembers(_ context.Context, _ domain.ProjectID) ([]domain.CrewMember, error) {
	return nil, nil
}

func (c *countingBatchStore) GetProject(_ context.Context, _ string) (domain.ProjectRecord, bool, error) {
	return domain.ProjectRecord{}, false, nil
}

type fakeModelFactsStore struct {
	countingBatchStore
	facts   map[domain.SessionID]domain.SessionModelFacts
	members []domain.CrewMember
	project domain.ProjectRecord
}

func (f *fakeModelFactsStore) ListSessionModelFacts(_ context.Context, _ domain.ProjectID, _ string) (map[domain.SessionID]domain.SessionModelFacts, error) {
	return f.facts, nil
}

func (f *fakeModelFactsStore) CrewMembers(_ context.Context, _ domain.ProjectID) ([]domain.CrewMember, error) {
	return f.members, nil
}

func (f *fakeModelFactsStore) GetProject(_ context.Context, _ string) (domain.ProjectRecord, bool, error) {
	return f.project, f.project.ID != "", nil
}

func TestHydrateDerivedJobs_ObservedModelBeatsStaleRerouteAndBlankSettings(t *testing.T) {
	t0 := time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)
	fs := &fakeModelFactsStore{
		countingBatchStore: countingBatchStore{
			sessions: []domain.SessionRecord{
				{ID: "mer-cap", ProjectID: "mer", Harness: domain.HarnessClaudeCode, Activity: domain.Activity{State: domain.ActivityIdle}},
				{ID: "mer-bld", ProjectID: "mer", Harness: domain.HarnessClaudeCode, Activity: domain.Activity{State: domain.ActivityActive}},
				{ID: "mer-rev", ProjectID: "mer", Harness: domain.HarnessCodex, Activity: domain.Activity{State: domain.ActivityIdle}},
			},
		},
		project: domain.ProjectRecord{ID: "mer"},
		members: []domain.CrewMember{
			{ID: "captain", Role: domain.CrewRoleCaptain, Name: "Captain", Access: domain.CrewAccessReads},
			{ID: "builder", Role: domain.CrewRoleMember, Name: "Builder", Access: domain.CrewAccessWrites},
			{ID: "reviewer", Role: domain.CrewRoleMember, Name: "Reviewer", Access: domain.CrewAccessReads, Harness: domain.HarnessCodex, Model: "gpt-6.3-astra", Effort: "high"},
			{ID: "qa", Role: domain.CrewRoleMember, Name: "QA", Access: domain.CrewAccessWrites, Harness: domain.HarnessClaudeCode, Model: "claude-sonnet-5-6", Effort: "medium"},
		},
		facts: map[domain.SessionID]domain.SessionModelFacts{
			// Newer observed report beats stale reroute, even with blank saved settings.
			"mer-cap": {
				ModelReroute: &domain.ConversationModelReroute{ToModel: "claude-opus-5-5", At: t0},
				Observed:     &domain.ObservedModelReport{Model: "claude-opus-5-6", Effort: "xhigh", ObservedAt: t0.Add(time.Minute)},
			},
			// Blank saved settings + usage fallback before first live report.
			"mer-bld": {
				UsageModel: "claude-opus-5-6",
			},
			// Newer reroute beats an older observed report.
			"mer-rev": {
				ConfiguredModel:  "gpt-6.3-astra",
				ConfiguredEffort: "high",
				Observed:         &domain.ObservedModelReport{Model: "gpt-6.3-astra", Effort: "high", ObservedAt: t0},
				ModelReroute:     &domain.ConversationModelReroute{ToModel: "gpt-6.3-safety", At: t0.Add(2 * time.Minute)},
			},
		},
	}
	svc := New(fs, nil)
	jobs := []domain.CrewJob{
		{
			ID: "job-models", ProjectID: "mer", Phase: domain.CrewJobPhaseRunning,
			Seats: []domain.CrewJobSeat{
				{MemberID: "captain", SessionID: "mer-cap"},
				{MemberID: "builder", SessionID: "mer-bld"},
				{MemberID: "reviewer", SessionID: "mer-rev"},
				{MemberID: "qa", Standby: true},
			},
		},
	}
	svc.hydrateDerivedJobs(context.Background(), "mer", jobs, fs.members, &fs.project)

	capSeat := jobs[0].Seats[0]
	if capSeat.ObservedModel != "claude-opus-5-6" || capSeat.ObservedEffort != "xhigh" || capSeat.ConfiguredModel != "" {
		t.Fatalf("captain seat = %+v, want observed claude-opus-5-6/xhigh with blank configured", capSeat)
	}
	bldSeat := jobs[0].Seats[1]
	if bldSeat.ObservedModel != "claude-opus-5-6" || bldSeat.ConfiguredModel != "" {
		t.Fatalf("builder seat = %+v, want usage fallback claude-opus-5-6", bldSeat)
	}
	revSeat := jobs[0].Seats[2]
	if revSeat.ObservedModel != "gpt-6.3-safety" || revSeat.ObservedEffort != "high" {
		t.Fatalf("reviewer seat = %+v, want newer reroute gpt-6.3-safety + high effort", revSeat)
	}
	qaSeat := jobs[0].Seats[3]
	if qaSeat.Harness != domain.HarnessClaudeCode || qaSeat.ObservedModel != "" || qaSeat.ConfiguredModel != "claude-sonnet-5-6" || qaSeat.ConfiguredEffort != "medium" {
		t.Fatalf("standby qa seat = %+v, want configured fallback only", qaSeat)
	}
}

func TestConfiguredModelIsWhatTheSeatsAgentStartsWith(t *testing.T) {
	project := domain.ProjectRecord{ID: "mer"}
	project.Config.Worker.Harness = domain.HarnessClaudeCode
	project.Config.Worker.AgentConfig.Model = "claude-opus-5-6"
	fs := &fakeModelFactsStore{
		countingBatchStore: countingBatchStore{sessions: []domain.SessionRecord{
			{ID: "switched", ProjectID: "mer", Harness: domain.HarnessCodex},
		}},
		project: project,
		members: []domain.CrewMember{
			{ID: "designer", Name: "Designer"},
			{ID: "builder", Name: "Builder", Harness: domain.HarnessCodex},
			{ID: "qa", Name: "QA", Model: "claude-sonnet-5-6", Effort: "high"},
		},
	}
	jobs := []domain.CrewJob{{ID: "job", ProjectID: "mer", Phase: domain.CrewJobPhaseRunning, Seats: []domain.CrewJobSeat{
		{MemberID: "designer"}, {MemberID: "builder"}, {MemberID: "qa", SessionID: "switched"},
	}}}
	New(fs, nil).hydrateDerivedJobs(context.Background(), "mer", jobs, fs.members, &project)
	for i, want := range []string{"claude-opus-5-6", "", ""} {
		if got := jobs[0].Seats[i]; got.ConfiguredModel != want || got.ConfiguredEffort != "" {
			t.Errorf("%s = %q %q, want %q and no effort", got.MemberID, got.ConfiguredModel, got.ConfiguredEffort, want)
		}
	}
}

func TestHydratingClearsAnOldBudgetBlock(t *testing.T) {
	jobs := []domain.CrewJob{{ID: "job", ProjectID: "mer", BudgetBlocked: []string{"builder"}}}
	New(&countingBatchStore{}, nil).hydrateDerivedJobs(context.Background(), "mer", jobs, nil, nil)
	if len(jobs[0].BudgetBlocked) != 0 {
		t.Fatalf("budget blocked = %v after it was cleared", jobs[0].BudgetBlocked)
	}
}

func TestHydrateDerivedJobs_BatchesSessionsAndCleansRuntimeMaps(t *testing.T) {
	cs := &countingBatchStore{
		sessions: []domain.SessionRecord{
			{ID: "mer-1", ProjectID: "mer", Activity: domain.Activity{State: domain.ActivityActive}},
			{ID: "mer-2", ProjectID: "mer", Activity: domain.Activity{State: domain.ActivityWaitingInput}},
		},
	}
	svc := New(cs, nil)
	jobs := []domain.CrewJob{
		{ID: "job-1", ProjectID: "mer", Phase: domain.CrewJobPhaseRunning, Seats: []domain.CrewJobSeat{{MemberID: "captain", SessionID: "mer-1"}, {MemberID: "builder", SessionID: "mer-2"}}},
	}
	svc.hydrateDerivedJobs(context.Background(), "mer", jobs, nil, nil)
	if cs.listCalls != 1 || cs.getCalls != 0 {
		t.Fatalf("expected 1 ListSessions and 0 GetSession calls, got list=%d get=%d", cs.listCalls, cs.getCalls)
	}
	if jobs[0].Seats[0].State != domain.CrewSeatWorking || jobs[0].Seats[1].State != domain.CrewSeatNeedsYou {
		t.Fatalf("derived states = (%s, %s)", jobs[0].Seats[0].State, jobs[0].Seats[1].State)
	}

	// Verify runtime maps clear on cleanupJobRuntimeState.
	svc.allowRate("job-1", "builder", time.Now())
	svc.setStalled("job-1", "builder")
	svc.notePenWait("job-1", "builder", "waits")
	svc.recordBudgetBlocked("job-1", "builder")
	svc.cleanupJobRuntimeState("job-1")
	if kept := len(svc.rateBuckets) + len(svc.stalled) + len(svc.penWaits) + len(svc.budgetBlocked); kept != 0 {
		t.Fatalf("a closed job kept %d runtime entries", kept)
	}
}
