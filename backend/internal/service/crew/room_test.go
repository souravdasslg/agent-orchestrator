package crew_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func TestCrewRoomMentionsStandbyWakeThrottleAndClosedJob(t *testing.T) {
	const secret = "sec"
	svc, _, spawns, relay, now := newJobHarness(t, secret)
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "Build feature")
	if err != nil {
		t.Fatal(err)
	}
	captainSess := job.Seats[0].SessionID
	if _, err := svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary: "Plan", Steps: []string{"Build"}, Seats: []string{"builder", "qa"}, Standby: []string{"reviewer"}, CallerSession: captainSess,
	}); err != nil {
		t.Fatal(err)
	}
	running, err := svc.ApprovePlan(ctx, crewtest.Project, job.ID, secret)
	if err != nil {
		t.Fatal(err)
	}
	seatSession := func(id string) domain.SessionID {
		for _, s := range running.Seats {
			if s.MemberID == id {
				return s.SessionID
			}
		}
		return ""
	}
	builderSess := seatSession("builder")
	qaSess := seatSession("qa")

	// @Builder wakes ONLY Builder, not QA or Captain.
	beforeBuilder := relay.countFor(builderSess)
	beforeQA := relay.countFor(qaSess)
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "@Builder please check the spec", CallerSession: captainSess,
	}); err != nil {
		t.Fatal(err)
	}
	if relay.countFor(builderSess) != beforeBuilder+1 || relay.countFor(qaSess) != beforeQA {
		t.Fatalf("mention delivery mismatch: builder=%d qa=%d", relay.countFor(builderSess), relay.countFor(qaSess))
	}

	// Identical repeat within 60s returns 200 suppressed=true with no extra relay or budget increment.
	dup, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "  @Builder   please check the spec ", CallerSession: captainSess,
	})
	if err != nil || !dup.Suppressed {
		t.Fatalf("duplicate post = %+v, err=%v; want suppressed=true", dup, err)
	}
	if relay.countFor(builderSess) != beforeBuilder+1 {
		t.Fatalf("suppressed repeat must not re-wake builder")
	}

	// @all delivers immediately to the pen holder (builder) and readers (pm), while queueing the second writer (qa) behind the pen.
	var pmSess domain.SessionID
	for _, s := range job.Seats {
		if s.MemberID == "pm" {
			pmSess = s.SessionID
		}
	}
	beforeBuilder = relay.countFor(builderSess)
	beforePM := relay.countFor(pmSess)
	beforeQA = relay.countFor(qaSess)
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "@all status check", CallerSession: captainSess,
	}); err != nil {
		t.Fatal(err)
	}
	if relay.countFor(builderSess) != beforeBuilder+1 || relay.countFor(pmSess) != beforePM+1 || relay.countFor(qaSess) != beforeQA {
		t.Fatalf("@all delivery mismatch: builder=%d pm=%d qa=%d", relay.countFor(builderSess), relay.countFor(pmSess), relay.countFor(qaSess))
	}
	updatedJob, err := svc.GetJob(ctx, crewtest.Project, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(updatedJob.PenQueue) != 1 || updatedJob.PenQueue[0].MemberID != "qa" {
		t.Fatalf("expected qa queued behind builder's pen, got %+v", updatedJob.PenQueue)
	}

	// Mentioning standby Reviewer spawns Reviewer once.
	spawnsBefore := len(spawns.spawned)
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "@Reviewer please review", CallerSession: captainSess,
	}); err != nil {
		t.Fatal(err)
	}
	if len(spawns.spawned) != spawnsBefore+1 || spawns.spawned[len(spawns.spawned)-1].CrewMemberID != "reviewer" {
		t.Fatalf("expected reviewer spawned on first mention: %+v", spawns.spawned)
	}

	// Rate limit triggers after burst (3 posts from captain in same second).
	_, err = svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "fourth rapid message", CallerSession: captainSess,
	})
	var apiErr *apierr.Error
	if !errors.As(err, &apiErr) || apiErr.Code != "CREW_RATE_LIMITED" {
		t.Fatalf("rate limit err = %v, want CREW_RATE_LIMITED", err)
	}

	// Advance clock and verify posting after job done returns CREW_JOB_CLOSED.
	*now = now.Add(2 * time.Minute)
	if _, err := svc.FinishJob(ctx, crewtest.Project, job.ID, captainSess, "Shipped."); err != nil {
		t.Fatal(err)
	}
	_, err = svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{Text: "Anything else?"})
	if !errors.As(err, &apiErr) || apiErr.Code != "CREW_JOB_CLOSED" {
		t.Fatalf("post on done job = %v, want CREW_JOB_CLOSED", err)
	}
}

func TestCrewRoomBudgetAndUserBump(t *testing.T) {
	svc, _, _, _, now := newJobHarness(t, "sec")
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "Budget check")
	if err != nil {
		t.Fatal(err)
	}
	captainSess := job.Seats[0].SessionID

	// Post 120 distinct agent messages spaced out past rate limit.
	for i := range domain.CrewDefaultAgentMsgBudget {
		*now = now.Add(15 * time.Second)
		if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
			Text: fmt.Sprintf("agent note %d", i), CallerSession: captainSess,
		}); err != nil {
			t.Fatalf("post %d failed: %v", i, err)
		}
	}
	// 121st agent message hits CREW_BUDGET_EXCEEDED.
	*now = now.Add(15 * time.Second)
	_, err = svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "over budget", CallerSession: captainSess,
	})
	var apiErr *apierr.Error
	if !errors.As(err, &apiErr) || apiErr.Code != "CREW_BUDGET_EXCEEDED" {
		t.Fatalf("over-budget err = %v, want CREW_BUDGET_EXCEEDED", err)
	}
	// User post is always allowed and bumps budget by +50.
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{Text: "Keep going"}); err != nil {
		t.Fatalf("user post failed: %v", err)
	}
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "resumed after user bump", CallerSession: captainSess,
	}); err != nil {
		t.Fatalf("agent post after user bump failed: %v", err)
	}
}
