package crew

import (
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
