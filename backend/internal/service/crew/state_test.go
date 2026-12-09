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
	svc.hydrateDerivedJobs(context.Background(), "mer", jobs)
	if cs.listCalls != 1 || cs.getCalls != 0 {
		t.Fatalf("expected 1 ListSessions and 0 GetSession calls, got list=%d get=%d", cs.listCalls, cs.getCalls)
	}
	if jobs[0].Seats[0].State != domain.CrewSeatWorking || jobs[0].Seats[1].State != domain.CrewSeatNeedsYou {
		t.Fatalf("derived states = (%s, %s)", jobs[0].Seats[0].State, jobs[0].Seats[1].State)
	}

	// Verify runtime maps clear on cleanupJobRuntimeState.
	svc.allowRate("job-1", "builder", time.Now())
	_ = svc.seatSpawnLock("job-1", "builder")
	svc.cleanupJobRuntimeState("job-1")
	if len(svc.rateBuckets) != 0 || len(svc.spawnLocks) != 0 {
		t.Fatalf("runtime maps not cleaned: rateBuckets=%d spawnLocks=%d", len(svc.rateBuckets), len(svc.spawnLocks))
	}
}
