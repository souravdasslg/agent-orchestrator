// Fork addition (Crew): Required Part 3 Go test #5 — shared-checkout pen
// mutual exclusion, queueing a second writer until handoff, and concurrent
// reader delivery.
package crew_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func TestPen_SecondWriterWaitsUntilHandoff(t *testing.T) {
	ctx := context.Background()
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	relay := &fakeRelay{}
	svc := crewsvc.New(store, spawns, crewsvc.WithRelay(relay), crewsvc.WithApprovalSecret("sec"))

	job, err := svc.CreateJob(ctx, crewtest.Project, "Build theme switcher")
	if err != nil {
		t.Fatalf("CreateJob: %v", err)
	}
	if job.OwnerSessionID == "" {
		t.Fatalf("expected Captain to be recorded as OwnerSessionID")
	}

	seatSession := func(j domain.CrewJob, memberID string) domain.SessionID {
		for _, s := range j.Seats {
			if s.MemberID == memberID {
				return s.SessionID
			}
		}
		return ""
	}

	// Captain submits plan with Designer (writer), Builder (writer), and Reviewer (reader).
	captainSess := seatSession(job, "captain")
	job, err = svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary:       "Design, build, review",
		Steps:         []string{"Design tokens", "Implement switch"},
		Seats:         []string{"designer", "builder", "reviewer"},
		CallerSession: captainSess,
	})
	if err != nil {
		t.Fatalf("SubmitPlan: %v", err)
	}

	job, err = svc.ApprovePlan(ctx, crewtest.Project, job.ID, "sec")
	if err != nil {
		t.Fatalf("ApprovePlan: %v", err)
	}
	// First writer in plan order (Designer) holds the pen at kickoff.
	if job.Pen != "designer" {
		t.Fatalf("job.Pen = %q, want designer", job.Pen)
	}

	// Verify shared-checkout wiring: PM, Designer, Builder, Reviewer all joined Captain's session,
	// and readers (Captain, PM, Reviewer) spawned with ReadOnly=true while writers spawned ReadOnly=false.
	for _, cfg := range spawns.spawned {
		if cfg.CrewMemberID == "captain" {
			if cfg.Branch != job.Branch || cfg.JoinSession != "" || !cfg.ReadOnly {
				t.Fatalf("captain spawn = %+v", cfg)
			}
			continue
		}
		if cfg.JoinSession != job.OwnerSessionID {
			t.Fatalf("member %s JoinSession = %q, want %q", cfg.CrewMemberID, cfg.JoinSession, job.OwnerSessionID)
		}
		wantRO := cfg.CrewMemberID == "pm" || cfg.CrewMemberID == "reviewer"
		if cfg.ReadOnly != wantRO {
			t.Fatalf("member %s ReadOnly = %v, want %v", cfg.CrewMemberID, cfg.ReadOnly, wantRO)
		}
	}

	builderSess := seatSession(job, "builder")
	designerSess := seatSession(job, "designer")
	reviewerSess := seatSession(job, "reviewer")
	relay.deliveries = nil

	// Post addressing @Builder (second writer) and @Reviewer (reader) while Designer holds pen.
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "@Builder get ready for implementation; @Reviewer inspect design notes",
	}); err != nil {
		t.Fatalf("PostMessage: %v", err)
	}

	// Reviewer (reader) must receive immediately; Builder (writer) must have 0 deliveries while Designer holds pen.
	builderDelivered := 0
	reviewerDelivered := 0
	for _, d := range relay.deliveries {
		if d.sessionID == builderSess {
			builderDelivered++
		}
		if d.sessionID == reviewerSess {
			reviewerDelivered++
		}
	}
	if reviewerDelivered != 1 {
		t.Fatalf("reviewer deliveries = %d, want 1", reviewerDelivered)
	}
	if builderDelivered != 0 {
		t.Fatalf("builder deliveries = %d while designer held pen, want 0", builderDelivered)
	}

	// Builder's derived seat state must report waiting for the pen after designer.
	job, err = svc.GetJob(ctx, crewtest.Project, job.ID)
	if err != nil {
		t.Fatalf("GetJob: %v", err)
	}
	builderSeat, _ := job.SeatFor("builder")
	if builderSeat.State != domain.CrewSeatWaiting || builderSeat.Waiting == nil || builderSeat.Waiting.Kind != domain.CrewWaitPen || builderSeat.Waiting.AfterMemberID != "designer" {
		t.Fatalf("builder seat = state:%s waiting:%+v, want waiting/pen/designer", builderSeat.State, builderSeat.Waiting)
	}

	// A non-holder live seat cannot steal the pen via Handoff while Designer holds it.
	if _, err := svc.Handoff(ctx, crewtest.Project, job.ID, crewsvc.HandoffInput{
		ToMemberID:    "builder",
		CallerSession: reviewerSess,
	}); err == nil {
		t.Fatal("non-holder handoff succeeded")
	} else {
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Code != "CREW_PEN_NOT_HELD" {
			t.Fatalf("non-holder err = %v, want CREW_PEN_NOT_HELD", err)
		}
	}

	// Handing off to a read-only member must fail with CREW_PEN_TARGET_READONLY.
	if _, err := svc.Handoff(ctx, crewtest.Project, job.ID, crewsvc.HandoffInput{
		ToMemberID:    "reviewer",
		CallerSession: designerSess,
	}); err == nil {
		t.Fatal("handoff to reader succeeded")
	} else {
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Code != "CREW_PEN_TARGET_READONLY" {
			t.Fatalf("reader target err = %v, want CREW_PEN_TARGET_READONLY", err)
		}
	}

	// Designer hands off the pen to Builder: pen moves, handoff message logged, and Builder spawns with its queued messages!
	job, err = svc.Handoff(ctx, crewtest.Project, job.ID, crewsvc.HandoffInput{
		ToMemberID:    "builder",
		Note:          "Design tokens committed",
		CallerSession: designerSess,
	})
	if err != nil {
		t.Fatalf("Handoff designer->builder: %v", err)
	}
	if job.Pen != "builder" {
		t.Fatalf("job.Pen after handoff = %q, want builder", job.Pen)
	}
	var spawnedBuilderPrompt string
	for _, sp := range spawns.spawned {
		if sp.CrewMemberID == "builder" {
			spawnedBuilderPrompt = sp.Prompt
		}
	}
	if spawnedBuilderPrompt == "" || !strings.Contains(spawnedBuilderPrompt, "Design tokens committed") || !strings.Contains(spawnedBuilderPrompt, "@Builder") {
		t.Fatalf("builder did not receive queued + handoff prompt on spawn: %q", spawnedBuilderPrompt)
	}
}
