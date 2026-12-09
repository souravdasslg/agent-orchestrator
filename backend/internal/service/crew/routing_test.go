// Fork addition (Crew): tests for automatic callWhen pre-selection on job
// creation and Captain-driven CallMember mid-job.
package crew_test

import (
	"context"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func TestRouting_PreselectAndCallMember(t *testing.T) {
	ctx := context.Background()
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	relay := &fakeRelay{}
	svc := crewsvc.New(store, spawns, crewsvc.WithRelay(relay), crewsvc.WithApprovalSecret("sec"))

	// Request with Figma link + "tests" pre-selects Designer and QA before Captain finishes planning.
	job, err := svc.CreateJob(ctx, crewtest.Project, "Match https://www.figma.com/design/abc/App and add tests")
	if err != nil {
		t.Fatalf("CreateJob: %v", err)
	}
	seated := map[string]domain.CrewJobSeat{}
	for _, s := range job.Seats {
		seated[s.MemberID] = s
	}
	if _, ok := seated["designer"]; !ok {
		t.Fatalf("expected designer pre-selected, seats=%+v", job.Seats)
	}
	if _, ok := seated["qa"]; !ok {
		t.Fatalf("expected qa pre-selected, seats=%+v", job.Seats)
	}
	// Pre-selected writers must NOT spawn before approval.
	if seated["designer"].SessionID != "" || seated["qa"].SessionID != "" {
		t.Fatalf("pre-selected members spawned before approval: %+v", job.Seats)
	}

	// Submit plan with Reviewer on standby, approve, then Captain calls Reviewer mid-job.
	captainSess := seated["captain"].SessionID
	job, err = svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary:       "Ship it",
		Steps:         []string{"Design", "Build"},
		Seats:         []string{"designer", "builder"},
		Standby:       []string{"reviewer"},
		CallerSession: captainSess,
	})
	if err != nil {
		t.Fatalf("SubmitPlan: %v", err)
	}
	job, err = svc.ApprovePlan(ctx, crewtest.Project, job.ID, "sec")
	if err != nil {
		t.Fatalf("ApprovePlan: %v", err)
	}

	spawnsBefore := len(spawns.spawned)
	job, err = svc.CallMember(ctx, crewtest.Project, job.ID, crewsvc.CallMemberInput{
		MemberID:      "reviewer",
		Note:          "Ready for final branch review",
		CallerSession: captainSess,
	})
	if err != nil {
		t.Fatalf("CallMember reviewer: %v", err)
	}
	if len(spawns.spawned) != spawnsBefore+1 {
		t.Fatalf("expected reviewer spawned on CallMember, spawned=%d", len(spawns.spawned))
	}
	if spawns.spawned[len(spawns.spawned)-1].JoinSession != job.OwnerSessionID {
		t.Fatalf("called reviewer did not join owner session: %+v", spawns.spawned[len(spawns.spawned)-1])
	}

	// Calling an already-active member is idempotent (no duplicate spawn).
	spawnsBefore = len(spawns.spawned)
	if _, err := svc.CallMember(ctx, crewtest.Project, job.ID, crewsvc.CallMemberInput{
		MemberID:      "reviewer",
		Note:          "Also check a11y",
		CallerSession: captainSess,
	}); err != nil {
		t.Fatalf("second CallMember: %v", err)
	}
	if len(spawns.spawned) != spawnsBefore {
		t.Fatalf("idempotent CallMember spawned a duplicate session")
	}
}
