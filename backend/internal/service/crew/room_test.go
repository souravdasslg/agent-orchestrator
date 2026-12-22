package crew_test

import (
	"context"
	"fmt"
	"strings"
	"sync"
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
	pmSeat, _ := job.SeatFor("pm")
	pmSess := pmSeat.SessionID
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
	if len(updatedJob.PenQueue) != 2 || updatedJob.PenQueue[0].MemberID != "qa" || updatedJob.PenQueue[1].MemberID != "qa" {
		t.Fatalf("expected qa queued behind builder's pen (kickoff + @all), got %+v", updatedJob.PenQueue)
	}

	// Unmentioned user post defaults to waking Captain so plain room messages are never dropped.
	beforeCaptain := relay.countFor(captainSess)
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "whats the progress?",
	}); err != nil {
		t.Fatal(err)
	}
	if relay.countFor(captainSess) != beforeCaptain+1 {
		t.Fatalf("unmentioned user post should wake Captain: captain=%d want %d", relay.countFor(captainSess), beforeCaptain+1)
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
	// 121st agent message hits CREW_BUDGET_EXCEEDED, records BudgetBlocked, and posts one system notice.
	*now = now.Add(15 * time.Second)
	_, err = svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "over budget", CallerSession: captainSess,
	})
	var apiErr *apierr.Error
	if !errors.As(err, &apiErr) || apiErr.Code != "CREW_BUDGET_EXCEEDED" {
		t.Fatalf("over-budget err = %v, want CREW_BUDGET_EXCEEDED", err)
	}
	blockedJob, err := svc.GetJob(ctx, crewtest.Project, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(blockedJob.BudgetBlocked) != 1 || blockedJob.BudgetBlocked[0] != domain.CrewCaptainID {
		t.Fatalf("BudgetBlocked = %v, want [captain]", blockedJob.BudgetBlocked)
	}
	msgsAfterBudget, err := svc.ListRoom(ctx, crewtest.Project, job.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	if msgsAfterBudget[len(msgsAfterBudget)-1].AuthorKind != domain.CrewAuthorSystem {
		t.Fatalf("expected system budget notice at end of room, got %+v", msgsAfterBudget[len(msgsAfterBudget)-1])
	}
	// User post is always allowed, clears BudgetBlocked, and bumps budget by +50.
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{Text: "Keep going"}); err != nil {
		t.Fatalf("user post failed: %v", err)
	}
	unblockedJob, err := svc.GetJob(ctx, crewtest.Project, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(unblockedJob.BudgetBlocked) != 0 {
		t.Fatalf("BudgetBlocked after user post = %v, want empty", unblockedJob.BudgetBlocked)
	}
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "resumed after user bump", CallerSession: captainSess,
	}); err != nil {
		t.Fatalf("agent post after user bump failed: %v", err)
	}
}

type fakeInterrupter struct {
	mu          sync.Mutex
	interrupted []domain.SessionID
}

func (f *fakeInterrupter) Interrupt(_ context.Context, id domain.SessionID) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.interrupted = append(f.interrupted, id)
	return nil
}

type fakeResumer struct {
	resumed []domain.SessionID
}

func (f *fakeResumer) ResumeCrewSession(_ context.Context, id domain.SessionID) error {
	f.resumed = append(f.resumed, id)
	return nil
}

func TestCrewPauseResumeAutoResumeAndCaptainStateHeader(t *testing.T) {
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	relay := &fakeRelay{}
	interrupter := &fakeInterrupter{}
	resumer := &fakeResumer{}
	current := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	svc := crewsvc.New(
		store,
		spawns,
		crewsvc.WithRelay(relay),
		crewsvc.WithTurnInterrupter(interrupter),
		crewsvc.WithSessionResumer(resumer),
		crewsvc.WithApprovalSecret("sec"),
		crewsvc.WithClock(func() time.Time { return current }),
	)
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "Pause and resume test")
	if err != nil {
		t.Fatal(err)
	}
	captainSess := job.Seats[0].SessionID
	if _, err := svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary: "Plan", Steps: []string{"Build"}, Seats: []string{"builder"}, CallerSession: captainSess,
	}); err != nil {
		t.Fatal(err)
	}
	job, err = svc.ApprovePlan(ctx, crewtest.Project, job.ID, "sec")
	if err != nil {
		t.Fatal(err)
	}
	builderSeat, _ := job.SeatFor("builder")
	builderSess := builderSeat.SessionID

	// Pause sets PausedAt, interrupts live seats, and blocks agent room posts.
	paused, err := svc.PauseJob(ctx, crewtest.Project, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if paused.PausedAt == nil {
		t.Fatal("PausedAt = nil after PauseJob")
	}
	if len(interrupter.interrupted) < 2 {
		t.Fatalf("expected live seats interrupted, got %v", interrupter.interrupted)
	}
	var apiErr *apierr.Error
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "agent while paused", CallerSession: captainSess,
	}); !errors.As(err, &apiErr) || apiErr.Code != "CREW_JOB_PAUSED" {
		t.Fatalf("agent post while paused = %v, want CREW_JOB_PAUSED", err)
	}

	// User post auto-unpauses, wakes both Captain (with live state header) and pen holder (Builder).
	beforeCap := relay.countFor(captainSess)
	beforeBld := relay.countFor(builderSess)
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "Continue with F-5 please",
	}); err != nil {
		t.Fatal(err)
	}
	afterUser, err := svc.GetJob(ctx, crewtest.Project, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if afterUser.PausedAt != nil {
		t.Fatalf("PausedAt should clear on user message, got %v", afterUser.PausedAt)
	}
	if relay.countFor(captainSess) != beforeCap+1 || relay.countFor(builderSess) != beforeBld+1 {
		t.Fatalf("auto-resume wake counts: captain=%d (want %d), builder=%d (want %d)",
			relay.countFor(captainSess), beforeCap+1, relay.countFor(builderSess), beforeBld+1)
	}
	foundLiveHeader := false
	for _, d := range relay.deliveries {
		if d.sessionID == captainSess && strings.Contains(d.text, "[Live crew state:") && strings.Contains(d.text, "pen") {
			foundLiveHeader = true
		}
	}
	if !foundLiveHeader {
		t.Fatalf("expected Captain delivery to include [Live crew state: ...] with pen, got %+v", relay.deliveries)
	}

	// Pause + mark Builder exited + explicit ResumeJob auto-resumes exited Builder, clears PausedAt, and wakes pen holder + Captain.
	if _, err := svc.PauseJob(ctx, crewtest.Project, job.ID); err != nil {
		t.Fatal(err)
	}
	if rec, ok, err := store.GetSession(ctx, builderSess); err != nil || !ok {
		t.Fatalf("GetSession builder: ok=%v err=%v", ok, err)
	} else {
		rec.Activity = domain.Activity{State: domain.ActivityExited, LastActivityAt: current}
		if err := store.UpdateSession(ctx, rec); err != nil {
			t.Fatal(err)
		}
	}
	beforeCap = relay.countFor(captainSess)
	beforeBld = relay.countFor(builderSess)
	resumed, err := svc.ResumeJob(ctx, crewtest.Project, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if resumed.PausedAt != nil {
		t.Fatalf("PausedAt after ResumeJob = %v, want nil", resumed.PausedAt)
	}
	if len(resumer.resumed) == 0 || resumer.resumed[0] != builderSess {
		t.Fatalf("expected exited builder %q auto-resumed, got %v", builderSess, resumer.resumed)
	}
	if relay.countFor(captainSess) != beforeCap+1 || relay.countFor(builderSess) != beforeBld+1 {
		t.Fatalf("ResumeJob wake counts: captain=%d (want %d), builder=%d (want %d)",
			relay.countFor(captainSess), beforeCap+1, relay.countFor(builderSess), beforeBld+1)
	}
}
