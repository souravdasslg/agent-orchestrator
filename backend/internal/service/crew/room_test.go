package crew_test

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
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

type fakePauser struct {
	mu      sync.Mutex
	paused  []domain.SessionID
	resumed []domain.SessionID
	err     error
	stuck   domain.SessionID
	running map[domain.SessionID]bool
}

func (f *fakePauser) PauseSession(_ context.Context, id domain.SessionID) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.paused = append(f.paused, id)
	stopped := f.running[id] && f.err == nil
	delete(f.running, id)
	return stopped, f.err
}

func (f *fakePauser) ResumeSession(_ context.Context, id domain.SessionID) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.resumed = append(f.resumed, id)
	if id == f.stuck {
		return errors.New("agent is not running")
	}
	return nil
}

type fakeResumer struct {
	resumed []domain.SessionID
}

func (f *fakeResumer) ResumeCrewSession(_ context.Context, id domain.SessionID) error {
	f.resumed = append(f.resumed, id)
	return nil
}

type pauseHarness struct {
	svc     *crewsvc.Service
	store   *sqlite.Store
	spawns  *jobSpawns
	relay   *fakeRelay
	pauser  *fakePauser
	resumer *fakeResumer
	now     time.Time
	job     domain.CrewJob
}

func (h *pauseHarness) session(t *testing.T, member string) domain.SessionID {
	t.Helper()
	job, err := h.svc.GetJob(context.Background(), crewtest.Project, h.job.ID)
	if err != nil {
		t.Fatal(err)
	}
	seat, _ := job.SeatFor(member)
	return seat.SessionID
}

func newPauseHarness(t *testing.T) *pauseHarness {
	t.Helper()
	store, _ := crewtest.NewStore(t)
	h := &pauseHarness{
		store: store, spawns: &jobSpawns{store: store}, relay: &fakeRelay{}, pauser: &fakePauser{}, resumer: &fakeResumer{},
		now: time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC),
	}
	h.svc = crewsvc.New(store, h.spawns,
		crewsvc.WithRelay(h.relay), crewsvc.WithSessionPauser(h.pauser), crewsvc.WithSessionResumer(h.resumer),
		crewsvc.WithApprovalSecret("sec"), crewsvc.WithClock(func() time.Time { return h.now }),
	)
	ctx := context.Background()
	job, err := h.svc.CreateJob(ctx, crewtest.Project, "Pause and resume test")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary: "Plan", Steps: []string{"Build"}, Seats: []string{"builder", "reviewer"}, Standby: []string{"qa"}, CallerSession: job.Seats[0].SessionID,
	}); err != nil {
		t.Fatal(err)
	}
	if h.job, err = h.svc.ApprovePlan(ctx, crewtest.Project, job.ID, "sec"); err != nil {
		t.Fatal(err)
	}
	return h
}

func (h *pauseHarness) pause(t *testing.T) {
	t.Helper()
	h.now = h.now.Add(time.Minute)
	if _, err := h.svc.PauseJob(context.Background(), crewtest.Project, h.job.ID); err != nil {
		t.Fatal(err)
	}
}

func wantCode(t *testing.T, what string, err error, code string) {
	t.Helper()
	var apiErr *apierr.Error
	if !errors.As(err, &apiErr) || apiErr.Code != code {
		t.Fatalf("%s = %v, want %s", what, err, code)
	}
}

func TestCrewPauseRefusesAgentActionsAndCanBeRetried(t *testing.T) {
	h := newPauseHarness(t)
	ctx := context.Background()
	captain, builder := h.session(t, "captain"), h.session(t, "builder")
	h.pauser.err = errors.New("provider did not answer")
	_, err := h.svc.PauseJob(ctx, crewtest.Project, h.job.ID)
	wantCode(t, "pause that could not stop a member", err, "CREW_PAUSE_INCOMPLETE")
	first := len(h.pauser.paused)
	h.pauser.err = nil
	paused, err := h.svc.PauseJob(ctx, crewtest.Project, h.job.ID)
	if err != nil || paused.PausedAt == nil || len(h.pauser.paused) != 2*first {
		t.Fatalf("second pause = %+v, %v; stopped %d members then %d", paused.PausedAt, err, first, len(h.pauser.paused)-first)
	}
	room, err := h.svc.ListRoom(ctx, crewtest.Project, h.job.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	notices := 0
	for _, msg := range room {
		if msg.Text == "Crew paused." {
			notices++
		}
	}
	if notices != 1 {
		t.Fatalf("pause notices = %d, want 1", notices)
	}

	_, err = h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: "still here", CallerSession: captain})
	wantCode(t, "post", err, "CREW_JOB_PAUSED")
	_, err = h.svc.UpsertTask(ctx, crewtest.Project, h.job.ID, crewsvc.TaskInput{Title: "More", CallerSession: builder})
	wantCode(t, "task", err, "CREW_JOB_PAUSED")
	_, err = h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "designer", CallerSession: builder})
	wantCode(t, "handoff", err, "CREW_JOB_PAUSED")
	_, err = h.svc.FinishJob(ctx, crewtest.Project, h.job.ID, builder, "done")
	wantCode(t, "done", err, "CREW_JOB_PAUSED")
	_, err = h.svc.CallMember(ctx, crewtest.Project, h.job.ID, crewsvc.CallMemberInput{MemberID: "qa", CallerSession: captain})
	wantCode(t, "call", err, "CREW_JOB_PAUSED")
	_, err = h.svc.OpenJobPR(ctx, crewtest.Project, h.job.ID, crewsvc.OpenJobPRInput{CallerSession: captain})
	wantCode(t, "pr", err, "CREW_JOB_PAUSED")
	_, err = h.svc.MergeSplits(ctx, crewtest.Project, h.job.ID, captain)
	wantCode(t, "merge-splits", err, "CREW_JOB_PAUSED")
}

func TestCrewPausedUserPostAsksOnlyThatMember(t *testing.T) {
	h := newPauseHarness(t)
	ctx := context.Background()
	h.pause(t)
	reviewer, captain, builder := h.session(t, "reviewer"), h.session(t, "captain"), h.session(t, "builder")
	before := map[domain.SessionID]int{}
	for _, id := range []domain.SessionID{reviewer, captain, builder} {
		before[id] = h.relay.countFor(id)
	}
	h.now = h.now.Add(time.Second)
	if _, err := h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: "@Reviewer what did you find?"}); err != nil {
		t.Fatal(err)
	}
	after, err := h.svc.GetJob(ctx, crewtest.Project, h.job.ID)
	if err != nil || after.PausedAt == nil {
		t.Fatalf("a user post ended the pause: %+v, %v", after.PausedAt, err)
	}
	if h.relay.countFor(reviewer) != before[reviewer]+1 || h.relay.countFor(captain) != before[captain] || h.relay.countFor(builder) != before[builder] {
		t.Fatal("a user post while paused must reach only the member it names")
	}
	if _, err := h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: "Two issues.", CallerSession: reviewer}); err != nil {
		t.Fatalf("the asked member could not reply: %v", err)
	}
	_, err = h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: "me too", CallerSession: builder})
	wantCode(t, "post from a member nobody asked", err, "CREW_JOB_PAUSED")

	spawned := len(h.spawns.spawned)
	if _, err := h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: "@Reviewer noted", CallerSession: ""}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: "@QA please start", CallerSession: reviewer}); err != nil {
		t.Fatal(err)
	}
	if len(h.spawns.spawned) != spawned {
		t.Fatal("a member's mention started a teammate while paused")
	}
}

func TestCrewResumeWakesEveryoneThePauseInterrupted(t *testing.T) {
	h := newPauseHarness(t)
	ctx := context.Background()
	reviewer, builder, captain, pm := h.session(t, "reviewer"), h.session(t, "builder"), h.session(t, "captain"), h.session(t, "pm")
	h.pauser.running = map[domain.SessionID]bool{reviewer: true}
	h.pause(t)
	rec, ok, err := h.store.GetSession(ctx, builder)
	if err != nil || !ok {
		t.Fatal(err)
	}
	rec.Activity = domain.Activity{State: domain.ActivityExited, LastActivityAt: h.now}
	if err := h.store.UpdateSession(ctx, rec); err != nil {
		t.Fatal(err)
	}
	before := map[domain.SessionID]int{}
	for _, id := range []domain.SessionID{reviewer, builder, captain, pm} {
		before[id] = h.relay.countFor(id)
	}

	h.now = h.now.Add(time.Minute)
	resumed, err := h.svc.ResumeJob(ctx, crewtest.Project, h.job.ID)
	if err != nil || resumed.PausedAt != nil {
		t.Fatalf("ResumeJob = %+v, %v", resumed.PausedAt, err)
	}
	for name, id := range map[string]domain.SessionID{"reviewer": reviewer, "builder": builder, "captain": captain} {
		if h.relay.countFor(id) != before[id]+1 {
			t.Errorf("%s was woken %d times, want 1", name, h.relay.countFor(id)-before[id])
		}
	}
	if h.relay.countFor(pm) != before[pm] {
		t.Error("the pause did not stop the PM, so Resume must not wake it")
	}
	for _, id := range []domain.SessionID{reviewer, builder, captain, pm} {
		if !slices.Contains(h.pauser.resumed, id) {
			t.Errorf("held messages of %s were not sent", id)
		}
	}
	if len(h.resumer.resumed) == 0 || h.resumer.resumed[0] != builder {
		t.Errorf("restarted sessions = %v, want the exited builder", h.resumer.resumed)
	}
	header := false
	for _, d := range h.relay.deliveries {
		header = header || (d.sessionID == captain && strings.Contains(d.text, "[Live crew state:") && strings.Contains(d.text, "pen"))
	}
	if !header {
		t.Error("the Captain's wake-up must carry the live crew state")
	}
}

func TestCrewMemberStartedDuringPauseIsStopped(t *testing.T) {
	h := newPauseHarness(t)
	ctx := context.Background()
	h.spawns.onSpawn = func() {
		now := h.now
		if err := h.store.UpdateCrewJobPausedAt(ctx, h.job.ID, &now, now); err != nil {
			t.Error(err)
		}
	}
	if _, err := h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "qa", Note: "ready", CallerSession: h.session(t, "builder")}); err != nil {
		t.Fatal(err)
	}
	if qa := h.session(t, "qa"); qa == "" || !slices.Contains(h.pauser.paused, qa) {
		t.Fatalf("qa session %q was not stopped; stopped = %v", qa, h.pauser.paused)
	}
}

func TestCrewPausedUserPostToAWriter(t *testing.T) {
	h := newPauseHarness(t)
	ctx := context.Background()
	h.pause(t)
	spawned := len(h.spawns.spawned)
	ask := func(text string) {
		t.Helper()
		h.now = h.now.Add(time.Second)
		if _, err := h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: text}); err != nil {
			t.Fatal(err)
		}
	}
	ask("@QA is it tested?")
	room, err := h.svc.ListRoom(ctx, crewtest.Project, h.job.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	if last := room[len(room)-1].Text; len(h.spawns.spawned) != spawned || !strings.Contains(last, "after the crew resumes") {
		t.Fatalf("a writer without the pen must wait and say so; last message = %q", last)
	}

	rec, ok, err := h.store.GetSession(ctx, h.session(t, "builder"))
	if err != nil || !ok {
		t.Fatal(err)
	}
	rec.IsTerminated = true
	if err := h.store.UpdateSession(ctx, rec); err != nil {
		t.Fatal(err)
	}
	ask("@QA please start")
	qa := h.session(t, "qa")
	if qa == "" || h.spawns.spawned[len(h.spawns.spawned)-1].Prompt != "" || h.relay.countFor(qa) != 1 {
		t.Fatalf("the user's message must reach a newly started member as the user's; qa = %q", qa)
	}
}

type fakeBusyNotifier struct {
	mu       sync.Mutex
	busy     map[domain.SessionID]bool
	notified map[domain.SessionID][]int64
	err      error
}

func newFakeBusyNotifier() *fakeBusyNotifier {
	return &fakeBusyNotifier{busy: map[domain.SessionID]bool{}, notified: map[domain.SessionID][]int64{}}
}

func (f *fakeBusyNotifier) NotifyBusyCrewMember(_ context.Context, id domain.SessionID, seq int64) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.busy[id] {
		f.notified[id] = append(f.notified[id], seq)
	}
	return f.busy[id], f.err
}

func TestBusyMemberGetsNoticesAndIdleMemberGetsTheMessage(t *testing.T) {
	st, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: st}
	relay := &fakeRelay{}
	notifier := newFakeBusyNotifier()
	now := time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)
	svc := crewsvc.New(
		st, spawns,
		crewsvc.WithRelay(relay),
		crewsvc.WithBusyRoomNotifier(notifier),
		crewsvc.WithApprovalSecret("sec"),
		crewsvc.WithClock(func() time.Time { return now }),
	)
	ctx := context.Background()
	job, err := svc.CreateJob(ctx, crewtest.Project, "Busy room test")
	if err != nil {
		t.Fatal(err)
	}
	capSeat, _ := job.SeatFor("captain")
	if _, err := svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary: "Plan", Steps: []string{"Build"}, Seats: []string{"builder"}, CallerSession: capSeat.SessionID,
	}); err != nil {
		t.Fatal(err)
	}
	job, err = svc.ApprovePlan(ctx, crewtest.Project, job.ID, "sec")
	if err != nil {
		t.Fatal(err)
	}
	builderSeat, _ := job.SeatFor("builder")
	builder := builderSeat.SessionID

	post := func(input crewsvc.PostInput) int64 {
		t.Helper()
		now = now.Add(15 * time.Second)
		res, err := svc.PostMessage(ctx, crewtest.Project, job.ID, input)
		if err != nil {
			t.Fatal(err)
		}
		return res.Message.Sequence
	}
	relays := relay.countFor(builder)
	notifier.busy[builder] = true
	want := []int64{
		post(crewsvc.PostInput{Text: "@Builder one", CallerSession: capSeat.SessionID}),
		post(crewsvc.PostInput{Text: "@Builder two"}),
	}
	if got := notifier.notified[builder]; !slices.Equal(got, want) || relay.countFor(builder) != relays {
		t.Fatalf("busy member notices = %v with %d relays, want %v and none", got, relay.countFor(builder)-relays, want)
	}

	notifier.busy[builder] = false
	post(crewsvc.PostInput{Text: "@Builder now idle", CallerSession: capSeat.SessionID})
	if relay.countFor(builder) != relays+1 {
		t.Fatalf("idle member relays = %d, want 1", relay.countFor(builder)-relays)
	}
}
