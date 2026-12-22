package crew_test

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

var errUnreachable = errors.New("unreachable")

// hookStore lets a test act right after a write, or fail a read.
type hookStore struct {
	*sqlite.Store
	afterAppend func(domain.CrewRoomMessage)
	beforePost  func()
	beforePlan  func()
	afterPaused func(*time.Time)
	unreadable  domain.SessionID
	inTerminal  domain.SessionID
}

func (s *hookStore) AppendCrewMessage(ctx context.Context, msg domain.CrewRoomMessage, agentDelta, budgetDelta int) (domain.CrewRoomMessage, error) {
	if hook := s.beforePost; hook != nil && msg.Kind == domain.CrewMessagePost {
		s.beforePost = nil
		hook()
	}
	saved, err := s.Store.AppendCrewMessage(ctx, msg, agentDelta, budgetDelta)
	if err == nil && s.afterAppend != nil {
		s.afterAppend(saved)
	}
	return saved, err
}

func (s *hookStore) UpdateCrewJobPlan(ctx context.Context, id string, phase domain.CrewJobPhase, plan domain.CrewPlan, splits []domain.CrewPlanSplit, seats []domain.CrewJobSeat, tasks []domain.CrewTask, now time.Time) error {
	if s.beforePlan != nil {
		s.beforePlan()
	}
	return s.Store.UpdateCrewJobPlan(ctx, id, phase, plan, splits, seats, tasks, now)
}

func (s *hookStore) UpdateCrewJobPausedAt(ctx context.Context, id string, pausedAt *time.Time, now time.Time) error {
	err := s.Store.UpdateCrewJobPausedAt(ctx, id, pausedAt, now)
	if err == nil && s.afterPaused != nil {
		s.afterPaused(pausedAt)
	}
	return err
}

func (s *hookStore) GetSession(ctx context.Context, id domain.SessionID) (domain.SessionRecord, bool, error) {
	if s.unreadable == id {
		return domain.SessionRecord{}, false, errors.New("database is locked")
	}
	rec, found, err := s.Store.GetSession(ctx, id)
	if s.inTerminal == id {
		rec.Mode = domain.SessionModeTUI
	}
	return rec, found, err
}

type hookSpawns struct {
	*jobSpawns
	before func(member string) error
}

func (s *hookSpawns) Spawn(ctx context.Context, cfg ports.SpawnConfig) (domain.Session, int, int, error) {
	if s.before != nil {
		if err := s.before(cfg.CrewMemberID); err != nil {
			return domain.Session{}, 0, 0, err
		}
	}
	return s.jobSpawns.Spawn(ctx, cfg)
}

type hookRelay struct {
	fakeRelay
	before func(id domain.SessionID, text string) error
}

func (r *hookRelay) RelaySessionChatTurn(ctx context.Context, id domain.SessionID, text, clientID string, options ports.MessageDeliveryOptions) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if r.before != nil {
		if err := r.before(id, text); err != nil {
			return "", err
		}
	}
	return r.fakeRelay.RelaySessionChatTurn(ctx, id, text, clientID, options)
}

type hookPauser struct {
	fakePauser
	onPause  func(id domain.SessionID) (bool, error)
	onResume func(id domain.SessionID) error
}

func (p *hookPauser) PauseSession(ctx context.Context, id domain.SessionID) (bool, error) {
	stopped, err := p.fakePauser.PauseSession(ctx, id)
	if p.onPause != nil {
		return p.onPause(id)
	}
	return stopped, err
}

func (p *hookPauser) ResumeSession(ctx context.Context, id domain.SessionID) error {
	err := p.fakePauser.ResumeSession(ctx, id)
	if p.onResume != nil {
		return p.onResume(id)
	}
	return err
}

type fakeTerminals struct {
	stopped []domain.SessionID
}

func (f *fakeTerminals) StopCrewTerminal(_ context.Context, id domain.SessionID) (bool, error) {
	f.stopped = append(f.stopped, id)
	return true, nil
}

type stubMergeRunner struct {
	stubPRRunner
	onDirtyCheck func()
	clean        bool
}

func (r *stubMergeRunner) IsWorktreeDirty(context.Context, string) (bool, error) {
	if r.onDirtyCheck != nil {
		r.onDirtyCheck()
	}
	return !r.clean, nil
}

// recoveryHarness is a planned job whose store, spawns, relay and chats a test can make fail.
type recoveryHarness struct {
	svc       *crewsvc.Service
	store     *hookStore
	spawns    *hookSpawns
	relay     *hookRelay
	pauser    *hookPauser
	resumer   *fakeResumer
	terminals *fakeTerminals
	merge     *stubMergeRunner
	job       domain.CrewJob
	now       time.Time
}

func newRecoveryHarness(t *testing.T, seats ...string) *recoveryHarness {
	t.Helper()
	st, _ := crewtest.NewStore(t)
	h := &recoveryHarness{
		store: &hookStore{Store: st}, spawns: &hookSpawns{jobSpawns: &jobSpawns{store: st}}, relay: &hookRelay{}, pauser: &hookPauser{},
		resumer: &fakeResumer{}, terminals: &fakeTerminals{}, merge: &stubMergeRunner{}, now: time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC),
	}
	h.svc = crewsvc.New(h.store, h.spawns,
		crewsvc.WithRelay(h.relay), crewsvc.WithSessionPauser(h.pauser), crewsvc.WithSessionResumer(h.resumer), crewsvc.WithTerminalStopper(h.terminals),
		crewsvc.WithPRRunner(h.merge), crewsvc.WithPenStopGrace(time.Millisecond), crewsvc.WithApprovalSecret("sec"),
		crewsvc.WithClock(func() time.Time { return h.now }),
	)
	job, err := h.svc.CreateJob(context.Background(), crewtest.Project, "Recover")
	if err != nil {
		t.Fatal(err)
	}
	h.job = job
	if _, err := h.svc.SubmitPlan(context.Background(), crewtest.Project, job.ID, crewsvc.PlanInput{Summary: "Plan", Steps: []string{"Build"}, Seats: seats}); err != nil {
		t.Fatal(err)
	}
	return h
}

func newRunningHarness(t *testing.T, seats ...string) *recoveryHarness {
	t.Helper()
	h := newRecoveryHarness(t, seats...)
	h.approve(t)
	return h
}

// newWaitingBuilder leaves Designer with the pen and Builder live without it.
func newWaitingBuilder(t *testing.T) (h *recoveryHarness, designer, builder domain.SessionID) {
	t.Helper()
	h = newRunningHarness(t, "designer", "builder")
	h.handoff(t, "builder")
	h.handoff(t, "designer")
	return h, h.session(t, "designer"), h.session(t, "builder")
}

func (h *recoveryHarness) approve(t *testing.T) {
	t.Helper()
	if _, err := h.svc.ApprovePlan(context.Background(), crewtest.Project, h.job.ID, "sec"); err != nil {
		t.Fatal(err)
	}
}

func (h *recoveryHarness) current(t *testing.T) domain.CrewJob {
	t.Helper()
	job, err := h.svc.GetJob(context.Background(), crewtest.Project, h.job.ID)
	if err != nil {
		t.Fatal(err)
	}
	return job
}

func (h *recoveryHarness) seat(t *testing.T, member string) domain.CrewJobSeat {
	t.Helper()
	seat, _ := h.current(t).SeatFor(member)
	return seat
}

func (h *recoveryHarness) session(t *testing.T, member string) domain.SessionID {
	t.Helper()
	return h.seat(t, member).SessionID
}

func (h *recoveryHarness) received(id domain.SessionID) string {
	h.relay.mu.Lock()
	defer h.relay.mu.Unlock()
	var out strings.Builder
	for _, d := range h.relay.deliveries {
		if d.sessionID == id {
			out.WriteString(d.text + "\n")
		}
	}
	return out.String()
}

func (h *recoveryHarness) room(t *testing.T) string {
	t.Helper()
	room, err := h.svc.ListRoom(context.Background(), crewtest.Project, h.job.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	var out strings.Builder
	for _, msg := range room {
		out.WriteString(msg.Text + "\n")
	}
	return out.String()
}

func (h *recoveryHarness) say(t *testing.T, text string) {
	t.Helper()
	if _, err := h.svc.PostMessage(context.Background(), crewtest.Project, h.job.ID, crewsvc.PostInput{Text: text}); err != nil {
		t.Fatal(err)
	}
}

func (h *recoveryHarness) handoff(t *testing.T, to string) {
	t.Helper()
	if _, err := h.svc.Handoff(context.Background(), crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: to}); err != nil {
		t.Fatal(err)
	}
}

func (h *recoveryHarness) done(t *testing.T, member string) {
	t.Helper()
	if _, err := h.svc.FinishJob(context.Background(), crewtest.Project, h.job.ID, h.session(t, member), ""); err != nil {
		t.Fatal(err)
	}
}

func (h *recoveryHarness) pause(t *testing.T) {
	t.Helper()
	h.now = h.now.Add(time.Minute)
	if _, err := h.svc.PauseJob(context.Background(), crewtest.Project, h.job.ID); err != nil {
		t.Fatal(err)
	}
	h.now = h.now.Add(time.Minute)
}

func (h *recoveryHarness) resume(t *testing.T) {
	t.Helper()
	if _, err := h.svc.ResumeJob(context.Background(), crewtest.Project, h.job.ID); err != nil {
		t.Fatal(err)
	}
}

func (h *recoveryHarness) edit(t *testing.T, id domain.SessionID, change func(*domain.SessionRecord)) {
	t.Helper()
	rec, _, err := h.store.Store.GetSession(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	change(&rec)
	if err := h.store.UpdateSession(context.Background(), rec); err != nil {
		t.Fatal(err)
	}
}

func (h *recoveryHarness) setActivity(t *testing.T, id domain.SessionID, state domain.ActivityState) {
	t.Helper()
	h.edit(t, id, func(rec *domain.SessionRecord) { rec.Activity.State = state })
}

// queueTurn stores a message in a member's own chat that has not started.
func (h *recoveryHarness) queueTurn(t *testing.T, id domain.SessionID) string {
	t.Helper()
	ctx := context.Background()
	conversation, turn := "conv-"+string(id), "turn-"+string(id)
	if _, err := h.store.CreateConversation(ctx, conversation, domain.ConversationScopeSession, crewtest.Project, id, h.now); err != nil {
		t.Fatal(err)
	}
	if _, err := h.store.AppendUserMessage(ctx, conversation, id, "gen-1", domain.ConversationMessage{
		ID: "msg-" + string(id), Text: "later", Origin: domain.MessageOriginAutomation, ClientMessageID: "client-" + string(id),
	}, turn, h.now); err != nil {
		t.Fatal(err)
	}
	return turn
}

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); !ok(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("still not true after 5s: %s", what)
		}
	}
}

func TestKickoffPassesThePenWhenTheFirstWriterCannotStart(t *testing.T) {
	h := newRecoveryHarness(t, "designer", "builder")
	h.spawns.before = func(member string) error {
		if member == "designer" {
			return errors.New("no worktree")
		}
		return nil
	}
	h.approve(t)
	if job := h.current(t); h.session(t, "builder") == "" || job.Pen != "builder" {
		t.Fatalf("pen = %q queue = %+v, want Builder started\n%s", job.Pen, job.PenQueue, h.room(t))
	}
	if !strings.Contains(h.room(t), "Could not pass the pen to @Designer") {
		t.Fatalf("the room does not say Designer failed:\n%s", h.room(t))
	}
}

func TestKickoffPassesThePenOfAWriterThatFinishesWhileOthersStart(t *testing.T) {
	h := newRecoveryHarness(t, "designer", "reviewer", "builder")
	h.spawns.before = func(member string) error {
		if member == "reviewer" {
			h.done(t, "designer")
		}
		return nil
	}
	h.approve(t)
	if job := h.current(t); h.session(t, "builder") == "" {
		t.Fatalf("pen = %q queue = %+v, want Builder started", job.Pen, job.PenQueue)
	}
}

func TestKickoffIncludesWhatTheRoomAskedBeforeTheMemberStarted(t *testing.T) {
	h := newRecoveryHarness(t, "designer", "reviewer")
	h.say(t, "@Designer use the blue token")
	h.say(t, "@Reviewer check contrast")
	h.approve(t)
	for member, want := range map[string]string{"designer": "use the blue token", "reviewer": "check contrast"} {
		index := slices.IndexFunc(h.spawns.spawned, func(cfg ports.SpawnConfig) bool { return cfg.CrewMemberID == member })
		if index < 0 || !strings.Contains(h.spawns.spawned[index].Prompt, want) {
			t.Errorf("%s started without %q", member, want)
		}
	}
}

func TestApprovalFinishesTheKickoffAfterTheClientLeaves(t *testing.T) {
	h := newRecoveryHarness(t, "designer")
	ctx, leave := context.WithCancel(context.Background())
	h.store.afterAppend = func(msg domain.CrewRoomMessage) {
		if msg.Kind == domain.CrewMessageApproval {
			leave()
		}
	}
	_, err := h.svc.ApprovePlan(ctx, crewtest.Project, h.job.ID, "sec")
	if h.session(t, "designer") == "" {
		t.Fatalf("Designer was never started, err = %v", err)
	}
}

func TestAPostIsDeliveredAfterTheClientLeaves(t *testing.T) {
	h := newRunningHarness(t, "designer")
	ctx, leave := context.WithCancel(context.Background())
	h.store.afterAppend = func(domain.CrewRoomMessage) { leave() }
	input := crewsvc.PostInput{Text: "@Captain ship it now", ClientMessageID: "c1"}
	if _, err := h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, input); err != nil {
		t.Fatal(err)
	}
	again, err := h.svc.PostMessage(context.Background(), crewtest.Project, h.job.ID, input)
	if err != nil || !again.Suppressed {
		t.Fatalf("resend = %+v, %v", again, err)
	}
	if got := strings.Count(h.received(h.session(t, "captain")), "ship it now"); got != 1 {
		t.Fatalf("the Captain got the post %d times, want 1", got)
	}
}

func TestResumeFinishesAfterTheClientLeaves(t *testing.T) {
	h := newRunningHarness(t, "designer", "reviewer")
	reviewer := h.session(t, "reviewer")
	h.pauser.running = map[domain.SessionID]bool{reviewer: true}
	h.pause(t)
	before := h.relay.countFor(reviewer)
	ctx, leave := context.WithCancel(context.Background())
	h.store.afterPaused = func(*time.Time) { leave() }
	if _, err := h.svc.ResumeJob(ctx, crewtest.Project, h.job.ID); err != nil && !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if got := h.relay.countFor(reviewer) - before; got != 1 {
		t.Fatalf("Reviewer was woken %d times, want 1", got)
	}
}

func TestAMemberStoppedByThePauseIsWokenByALaterResume(t *testing.T) {
	h := newRunningHarness(t, "designer", "reviewer")
	reviewer := h.session(t, "reviewer")
	h.pauser.running = map[domain.SessionID]bool{reviewer: true}
	h.pause(t)
	// A daemon that died between clearing the pause and waking anyone leaves exactly this.
	if err := h.store.UpdateCrewJobPausedAt(context.Background(), h.job.ID, nil, h.now); err != nil {
		t.Fatal(err)
	}
	before := h.relay.countFor(reviewer)
	h.resume(t)
	if got := h.relay.countFor(reviewer) - before; got != 1 {
		t.Fatalf("Reviewer was woken %d times, want 1", got)
	}
}

func TestASecondResumeWakesNobodyAgain(t *testing.T) {
	h := newRunningHarness(t, "designer")
	h.pause(t)
	captain := h.session(t, "captain")
	before := h.relay.countFor(captain)
	h.resume(t)
	h.resume(t)
	if got := h.relay.countFor(captain) - before; got != 1 {
		t.Fatalf("the Captain was woken %d times, want 1", got)
	}
}

func TestAResumeWaitsForARunningPause(t *testing.T) {
	h := newRunningHarness(t, "designer")
	designer := h.session(t, "designer")
	resumed := make(chan error, 1)
	h.store.afterPaused = func(pausedAt *time.Time) {
		if pausedAt == nil {
			return
		}
		go func() {
			_, err := h.svc.ResumeJob(context.Background(), crewtest.Project, h.job.ID)
			resumed <- err
		}()
		select {
		case <-resumed:
			t.Error("Resume finished in the middle of Pause")
		case <-time.After(100 * time.Millisecond):
		}
	}
	job, err := h.svc.PauseJob(context.Background(), crewtest.Project, h.job.ID)
	if err != nil || job.PausedAt == nil || !slices.Contains(h.pauser.paused, designer) {
		t.Fatalf("pausedAt = %v, stopped = %v, err = %v", job.PausedAt, h.pauser.paused, err)
	}
	if err := <-resumed; err != nil {
		t.Fatal(err)
	}
	if h.current(t).PausedAt != nil {
		t.Fatal("the job is still paused after Resume")
	}
}

func TestAMemberStoppedWhileStartingIsWokenIfTheCrewResumedMeanwhile(t *testing.T) {
	h := newRunningHarness(t, "designer")
	setPaused := func(at *time.Time) {
		if err := h.store.UpdateCrewJobPausedAt(context.Background(), h.job.ID, at, h.now); err != nil {
			t.Error(err)
		}
	}
	h.spawns.onSpawn = func() { setPaused(&h.now) }
	h.pauser.onPause = func(domain.SessionID) (bool, error) {
		setPaused(nil)
		return true, nil
	}
	if _, err := h.svc.CallMember(context.Background(), crewtest.Project, h.job.ID, crewsvc.CallMemberInput{MemberID: "reviewer"}); err != nil {
		t.Fatal(err)
	}
	if got := h.received(h.session(t, "reviewer")); !strings.Contains(got, "resumed the crew job") {
		t.Fatalf("Reviewer was stopped and never woken, received %q", got)
	}
}

func TestResumeRestartsAnExitedMemberWhoseChatHoldsMessages(t *testing.T) {
	h := newRunningHarness(t, "designer", "reviewer")
	reviewer := h.session(t, "reviewer")
	h.pause(t)
	h.queueTurn(t, reviewer)
	h.setActivity(t, reviewer, domain.ActivityExited)
	h.resume(t)
	if !slices.Contains(h.resumer.resumed, reviewer) {
		t.Fatalf("restarted = %v, want Reviewer, whose chat holds a message", h.resumer.resumed)
	}
}

func TestPauseStopsAMemberWhoseChatMovedToATerminal(t *testing.T) {
	h := newRunningHarness(t, "designer", "reviewer")
	reviewer := h.session(t, "reviewer")
	h.store.inTerminal = reviewer
	h.pause(t)
	if !slices.Contains(h.terminals.stopped, reviewer) || slices.Contains(h.pauser.paused, reviewer) {
		t.Fatalf("terminals stopped = %v, chats stopped = %v", h.terminals.stopped, h.pauser.paused)
	}
	h.resume(t)
	if slices.Contains(h.pauser.resumed, reviewer) || strings.Contains(h.room(t), "held for @Reviewer") {
		t.Fatalf("Resume asked a terminal member's chat for held messages: %v", h.pauser.resumed)
	}
}

func TestAReaderIsNeverShownWaitingForThePen(t *testing.T) {
	h := newRunningHarness(t, "designer", "reviewer")
	h.pause(t)
	h.queueTurn(t, h.session(t, "reviewer"))
	if seat := h.seat(t, "reviewer"); seat.Waiting != nil && seat.Waiting.Kind == domain.CrewWaitPen {
		t.Fatalf("reader = %s %+v", seat.State, *seat.Waiting)
	}
}

func TestAMemberThatNeedsTheUserIsShownSoBehindThePen(t *testing.T) {
	h, _, builder := newWaitingBuilder(t)
	h.say(t, "@Builder fix the footer")
	if seat := h.seat(t, "builder"); seat.State != domain.CrewSeatWaiting || seat.Waiting == nil || seat.Waiting.AfterMemberID != "designer" {
		t.Fatalf("idle Builder = %s %+v, want waiting for Designer", seat.State, seat.Waiting)
	}
	h.setActivity(t, builder, domain.ActivityWaitingInput)
	if seat := h.seat(t, "builder"); seat.State != domain.CrewSeatNeedsYou {
		t.Fatalf("Builder = %s %+v, want needs_you", seat.State, seat.Waiting)
	}
}

func TestAWriterThatFinishedStillGetsItsQueuedMessage(t *testing.T) {
	h, _, builder := newWaitingBuilder(t)
	h.say(t, "@Builder fix the footer")
	h.done(t, "builder")
	h.done(t, "designer")
	if !strings.Contains(h.received(builder), "fix the footer") {
		job := h.current(t)
		t.Fatalf("pen = %q queue = %+v", job.Pen, job.PenQueue)
	}
}

func TestAFinishedReaderAskedAgainCountsAsWorking(t *testing.T) {
	h := newRunningHarness(t, "designer", "reviewer")
	reviewer := h.session(t, "reviewer")
	h.done(t, "reviewer")
	h.say(t, "@Reviewer look again")
	h.setActivity(t, reviewer, domain.ActivityActive)
	if seat := h.seat(t, "reviewer"); seat.State != domain.CrewSeatWorking {
		t.Fatalf("Reviewer = %s, want working", seat.State)
	}
	h.pauser.running = map[domain.SessionID]bool{reviewer: true}
	h.pause(t)
	before := h.relay.countFor(reviewer)
	h.resume(t)
	if got := h.relay.countFor(reviewer) - before; got != 1 {
		t.Fatalf("Reviewer was woken %d times, want 1", got)
	}
}

func TestAFailedDeliveryPassesThePenToWhoQueuedMeanwhile(t *testing.T) {
	h := newRunningHarness(t, "designer", "builder")
	h.handoff(t, "builder")
	h.done(t, "builder")
	designer, builder := h.session(t, "designer"), h.session(t, "builder")
	h.relay.before = func(id domain.SessionID, _ string) error {
		if id != designer {
			return nil
		}
		h.relay.before = nil
		h.say(t, "@Builder fix the footer")
		return errUnreachable
	}
	h.say(t, "@Designer polish it")
	if job := h.current(t); !strings.Contains(h.received(builder), "fix the footer") {
		t.Fatalf("pen = %q queue = %+v", job.Pen, job.PenQueue)
	}
}

func TestAQueuedMessageStaysStoredUntilItIsDelivered(t *testing.T) {
	h, _, builder := newWaitingBuilder(t)
	h.say(t, "@Builder fix the footer")
	stored := -1
	h.relay.before = func(id domain.SessionID, text string) error {
		if id == builder && strings.Contains(text, "fix the footer") {
			job, _, err := h.store.GetCrewJob(context.Background(), h.job.ID)
			if err != nil {
				t.Error(err)
			}
			stored = len(job.PenQueue)
		}
		return nil
	}
	h.done(t, "designer")
	if left := len(h.current(t).PenQueue); stored != 1 || left != 0 {
		t.Fatalf("stored = %d during the delivery and %d after it, want 1 and 0", stored, left)
	}
}

func TestAFailedDeliveryAfterAGrantedTurnIsPostedInTheRoom(t *testing.T) {
	h, designer, builder := newWaitingBuilder(t)
	h.say(t, "@Builder fix the footer")
	h.edit(t, designer, func(rec *domain.SessionRecord) { rec.IsTerminated = true })
	h.relay.before = func(domain.SessionID, string) error { return errUnreachable }
	if !mayStart(t, h.svc, builder, true) {
		t.Fatal("Builder must start: Designer ended")
	}
	eventually(t, "the room says Builder's message is kept", func() bool { return strings.Contains(h.room(t), "Could not pass the pen to @Builder") })
	if queue := h.current(t).PenQueue; len(queue) != 1 {
		t.Fatalf("queue = %+v, want the message kept", queue)
	}
}

func TestAPenTakenForATurnThatNeverStartedGoesToTheNextWriter(t *testing.T) {
	h := newRunningHarness(t, "designer", "builder", "qa")
	h.handoff(t, "builder")
	h.handoff(t, "qa")
	h.handoff(t, "designer")
	builder, qa := h.session(t, "builder"), h.session(t, "qa")
	h.pauser.onResume = func(id domain.SessionID) error {
		if id != builder && id != qa {
			return nil
		}
		allowed, taken, err := h.svc.TakePen(context.Background(), id)
		if allowed && taken && id == builder {
			h.svc.ReturnPen(id)
		}
		return err
	}
	h.done(t, "designer")
	eventually(t, "QA has the pen", func() bool { return h.current(t).Pen == "qa" })
}

func TestAMemberThatStartsAnotherTurnKeepsAReturnedPen(t *testing.T) {
	h, _, builder := newWaitingBuilder(t)
	h.done(t, "designer")
	for range 20 {
		if _, _, err := h.svc.TakePen(context.Background(), builder); err != nil {
			t.Fatal(err)
		}
		h.svc.ReturnPen(builder)
		allowed, _, err := h.svc.TakePen(context.Background(), builder)
		if err != nil || !allowed {
			t.Fatalf("allowed = %v, err = %v", allowed, err)
		}
	}
	time.Sleep(50 * time.Millisecond)
	if pen := h.current(t).Pen; pen != "builder" {
		t.Fatalf("pen = %q, want Builder, whose last turn did start", pen)
	}
}

func TestAnUnreadableHolderKeepsThePen(t *testing.T) {
	h, designer, builder := newWaitingBuilder(t)
	h.store.unreadable = designer
	allowed, _, err := h.svc.TakePen(context.Background(), builder)
	h.say(t, "@Builder fix the footer")
	h.store.unreadable = ""
	if job := h.current(t); allowed || err == nil || job.Pen != "designer" || len(job.PenQueue) != 1 {
		t.Fatalf("allowed = %v err = %v pen = %q queue = %+v", allowed, err, job.Pen, job.PenQueue)
	}
}

func TestAHolderThatLostOnlyItsConnectionKeepsThePen(t *testing.T) {
	h, designer, builder := newWaitingBuilder(t)
	h.setActivity(t, designer, domain.ActivityExited)
	turn := h.queueTurn(t, designer)
	if err := h.store.MarkTurnDispatching(context.Background(), turn); err != nil {
		t.Fatal(err)
	}
	if mayStart(t, h.svc, builder, false) {
		t.Fatal("Builder started while Designer's turn still runs")
	}
	if err := h.store.SettleTurnByID(context.Background(), turn, domain.TurnStateCompleted, "", h.now); err != nil {
		t.Fatal(err)
	}
	if !mayStart(t, h.svc, builder, false) {
		t.Fatal("Builder must start once Designer's agent and turn have ended")
	}
}

func TestADeadHolderThatComesBackDoesNotShareThePen(t *testing.T) {
	h, designer, builder := newWaitingBuilder(t)
	h.say(t, "@Builder fix the footer")
	h.setActivity(t, designer, domain.ActivityExited)
	designerStarted := false
	h.store.afterAppend = func(msg domain.CrewRoomMessage) {
		if strings.Contains(msg.Text, "stopped while it had the pen") {
			h.setActivity(t, designer, domain.ActivityActive)
			designerStarted, _, _ = h.svc.TakePen(context.Background(), designer)
		}
	}
	h.say(t, "@Captain status?")
	if designerStarted || !strings.Contains(h.received(builder), "fix the footer") {
		t.Fatalf("Designer started = %v, Builder received %q", designerStarted, h.received(builder))
	}
}

func TestAMemberThatEndsPassesThePenOnByItself(t *testing.T) {
	h, designer, builder := newWaitingBuilder(t)
	h.say(t, "@Builder fix the footer")
	h.svc.MemberStopped(designer)
	time.Sleep(50 * time.Millisecond)
	if pen := h.current(t).Pen; pen != "designer" {
		t.Fatalf("pen = %q, want Designer, which is back", pen)
	}
	h.setActivity(t, designer, domain.ActivityExited)
	h.svc.MemberStopped(designer)
	eventually(t, "Builder gets its message", func() bool { return strings.Contains(h.received(builder), "fix the footer") })
}

func TestAMemberFinishingWithoutThePenSendsNoHeldMessages(t *testing.T) {
	h := newRunningHarness(t, "designer", "reviewer")
	h.pauser.resumed = nil
	h.done(t, "reviewer")
	if len(h.pauser.resumed) > 0 {
		t.Fatalf("Designer still has the pen, but %v were told to send", h.pauser.resumed)
	}
}

func TestAFailedCallLeavesTheMemberFinishedAndTellsTheRoom(t *testing.T) {
	h := newRunningHarness(t, "designer", "reviewer")
	h.done(t, "reviewer")
	h.relay.before = func(domain.SessionID, string) error { return errUnreachable }
	if _, err := h.svc.CallMember(context.Background(), crewtest.Project, h.job.ID, crewsvc.CallMemberInput{MemberID: "reviewer"}); !errors.Is(err, errUnreachable) {
		t.Fatalf("err = %v", err)
	}
	if seat := h.seat(t, "reviewer"); seat.CompletedAt == nil || !strings.Contains(h.room(t), "@Reviewer was called in but could not start") {
		t.Fatalf("finished at %v\n%s", seat.CompletedAt, h.room(t))
	}
}

func TestAFailedHandoffLeavesANewMemberOffTheJob(t *testing.T) {
	h := newRunningHarness(t, "designer")
	h.spawns.before = func(string) error { return errors.New("no worktree") }
	if _, err := h.svc.Handoff(context.Background(), crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "builder"}); err == nil {
		t.Fatal("the handoff must fail")
	}
	job := h.current(t)
	if _, seated := job.SeatFor("builder"); seated || job.Pen != "designer" {
		t.Fatalf("Builder seated = %v, pen = %q", seated, job.Pen)
	}
}

func TestMovingThePenOffAWorkingMemberStopsItFirst(t *testing.T) {
	h := newRunningHarness(t, "designer", "builder")
	designer := h.session(t, "designer")
	h.setActivity(t, designer, domain.ActivityActive)
	h.pauser.err = errors.New("provider did not answer")
	input := crewsvc.HandoffInput{ToMemberID: "builder", CallerSession: h.session(t, "captain")}
	_, err := h.svc.Handoff(context.Background(), crewtest.Project, h.job.ID, input)
	wantCode(t, "moving the pen off a member that can't be stopped", err, "CREW_PEN_ACTIVE")
	if job := h.current(t); job.Pen != "designer" || h.session(t, "builder") != "" {
		t.Fatalf("pen = %q, Builder = %q", job.Pen, h.session(t, "builder"))
	}

	h.pauser.err, h.pauser.running = nil, map[domain.SessionID]bool{designer: true}
	h.spawns.before = func(string) error {
		if h.pauser.running[designer] {
			t.Error("Builder started before Designer was stopped")
		}
		return nil
	}
	job, err := h.svc.Handoff(context.Background(), crewtest.Project, h.job.ID, input)
	if err != nil || job.Pen != "builder" || !strings.Contains(h.room(t), "Stopped @Designer to move the pen.") {
		t.Fatalf("pen = %q, err = %v\n%s", job.Pen, err, h.room(t))
	}
}

func TestOnlyTheCaptainOrUserAssignsAFreePen(t *testing.T) {
	h := newRunningHarness(t, "designer", "reviewer", "builder")
	h.handoff(t, "builder")
	h.done(t, "builder")
	h.done(t, "designer")
	ctx := context.Background()
	_, err := h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "designer", CallerSession: h.session(t, "reviewer")})
	wantCode(t, "a reader assigning the free pen", err, "CREW_PEN_NOT_HELD")
	job, err := h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "designer", CallerSession: h.session(t, "designer")})
	if err != nil || job.Pen != "designer" {
		t.Fatalf("a writer taking the free pen: pen = %q, err = %v", job.Pen, err)
	}
}

func TestNobodyStartsToEditDuringASplitMerge(t *testing.T) {
	h := newRunningHarness(t, "designer")
	designer := h.session(t, "designer")
	h.edit(t, h.session(t, "captain"), func(rec *domain.SessionRecord) { rec.Metadata.WorkspacePath = t.TempDir() })
	checked := false
	h.merge.onDirtyCheck = func() {
		checked = true
		if mayStart(t, h.svc, designer, false) {
			t.Error("Designer started to edit during the merge")
		}
	}
	h.pauser.resumed = nil
	if _, err := h.svc.MergeSplits(context.Background(), crewtest.Project, h.job.ID, ""); err == nil {
		t.Fatal("a dirty checkout must refuse the merge")
	}
	if !checked || !mayStart(t, h.svc, designer, false) || !slices.Contains(h.pauser.resumed, designer) {
		t.Fatalf("checked = %v, chats told to send after the merge = %v", checked, h.pauser.resumed)
	}
}

func TestClosingAJobEndsAMemberThatIsJustStarting(t *testing.T) {
	h := newRunningHarness(t, "designer")
	h.spawns.onSpawn = func() {
		h.spawns.onSpawn = nil
		if _, err := h.svc.CancelJob(context.Background(), crewtest.Project, h.job.ID, ""); err != nil {
			t.Error(err)
		}
	}
	_, err := h.svc.CallMember(context.Background(), crewtest.Project, h.job.ID, crewsvc.CallMemberInput{MemberID: "reviewer"})
	wantCode(t, "calling into a job that closed", err, "CREW_JOB_CLOSED")
	if last := h.spawns.spawned[len(h.spawns.spawned)-1]; last.CrewMemberID != "reviewer" || len(h.spawns.killed) != len(h.spawns.spawned) {
		t.Fatalf("%d sessions started, %d ended", len(h.spawns.spawned), len(h.spawns.killed))
	}
}

func TestClosingAJobCancelsItsWaitingMessages(t *testing.T) {
	h := newRunningHarness(t, "designer", "reviewer")
	h.pause(t)
	reviewer := h.session(t, "reviewer")
	h.queueTurn(t, reviewer)
	if _, err := h.svc.CancelJob(context.Background(), crewtest.Project, h.job.ID, ""); err != nil {
		t.Fatal(err)
	}
	turns, err := h.store.ListQueuedBatch(context.Background(), "conv-"+string(reviewer), 0)
	if !errors.Is(err, domain.ErrNoQueuedTurn) {
		t.Fatalf("still queued = %+v, err = %v", turns, err)
	}
}

func TestAMessageTheChatAlreadyHasIsNotCalledUndelivered(t *testing.T) {
	h := newPenHarness(t)
	h.relay.failing, h.relay.recorded = true, "turn-9"
	h.post(t, "@Designer polish it")
	if got := h.lastPost(t); strings.Contains(got, "Could not deliver") || !strings.Contains(got, "@Designer has the message") {
		t.Fatalf("last post = %q", got)
	}
}

func TestAResentPostIsMatchedToTheFirst(t *testing.T) {
	h := newRunningHarness(t, "designer", "reviewer")
	ctx := context.Background()
	post := func(input crewsvc.PostInput) (crewsvc.PostResult, error) {
		return h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, input)
	}
	first := crewsvc.PostInput{Text: "look at this", Mentions: []string{"reviewer"}, ClientMessageID: "c1"}
	saved, err := post(first)
	if err != nil {
		t.Fatal(err)
	}
	_, err = post(crewsvc.PostInput{Text: "look at this", Mentions: []string{"designer"}, ClientMessageID: "c1"})
	wantCode(t, "the same ID for other members", err, "CHAT_MESSAGE_IDEMPOTENCY_CONFLICT")
	_, err = post(crewsvc.PostInput{Text: "hi", ClientMessageID: strings.Repeat("x", 129)})
	wantCode(t, "an ID that is too long", err, "CREW_CLIENT_MESSAGE_ID_TOO_LONG")
	if _, err := h.svc.CancelJob(ctx, crewtest.Project, h.job.ID, ""); err != nil {
		t.Fatal(err)
	}
	again, err := post(first)
	if err != nil || !again.Suppressed || again.Message.ID != saved.Message.ID {
		t.Fatalf("resend on a closed job = %+v, %v, want the first post", again, err)
	}
	_, err = post(crewsvc.PostInput{Text: "new", ClientMessageID: "c2"})
	wantCode(t, "a new post on a closed job", err, "CREW_JOB_CLOSED")
}

func TestATaskCanBeUnassigned(t *testing.T) {
	h := newRunningHarness(t, "designer")
	ctx := context.Background()
	task, err := h.svc.UpsertTask(ctx, crewtest.Project, h.job.ID, crewsvc.TaskInput{Title: "Ship", AssigneeID: new("Designer")})
	if err != nil || task.AssigneeID != "designer" {
		t.Fatalf("created = %+v, %v", task, err)
	}
	task, err = h.svc.UpsertTask(ctx, crewtest.Project, h.job.ID, crewsvc.TaskInput{ID: task.ID, AssigneeID: new("")})
	if err != nil || task.AssigneeID != "" || task.Title != "Ship" {
		t.Fatalf("unassigned = %+v, %v", task, err)
	}
}

func TestAMemberThatFinishesDuringItsHandoffPassesThePenOn(t *testing.T) {
	h, _, builder := newWaitingBuilder(t)
	h.handoff(t, "qa")
	h.handoff(t, "designer")
	qa := h.session(t, "qa")
	h.say(t, "@QA test the footer")
	h.relay.before = func(id domain.SessionID, _ string) error {
		if id == builder {
			h.relay.before = nil
			h.done(t, "builder")
		}
		return nil
	}
	h.handoff(t, "builder")
	if job := h.current(t); job.Pen != "qa" || !strings.Contains(h.received(qa), "test the footer") {
		t.Fatalf("pen = %q queue = %+v", job.Pen, job.PenQueue)
	}
}

func TestAnExitedHolderKeepsThePenWhileAPostRestartsIt(t *testing.T) {
	h, designer, builder := newWaitingBuilder(t)
	h.say(t, "@Builder fix the footer")
	h.setActivity(t, designer, domain.ActivityExited)
	h.say(t, "@Designer carry on")
	if pen := h.current(t).Pen; pen != "designer" || !slices.Contains(h.resumer.resumed, designer) || strings.Contains(h.received(builder), "fix the footer") {
		t.Fatalf("pen = %q, restarted = %v, Builder received %q", pen, h.resumer.resumed, h.received(builder))
	}
}

func TestTheRoomSaysOncePerWaitWhoseMessageWaitsForThePen(t *testing.T) {
	h, _, builder := newWaitingBuilder(t)
	const note = "@Builder will answer once @Designer hands over the pen."
	for range 2 {
		mayStart(t, h.svc, builder, true)
	}
	if got := strings.Count(h.room(t), note); got != 1 {
		t.Fatalf("the note was posted %d times, want 1", got)
	}
	h.handoff(t, "builder")
	h.handoff(t, "designer")
	mayStart(t, h.svc, builder, true)
	if got := strings.Count(h.room(t), note); got != 2 {
		t.Fatalf("the note was posted %d times over two waits, want 2", got)
	}
}

func TestANoticeThatMayHaveArrivedIsNotCalledUndelivered(t *testing.T) {
	h := newPenHarness(t)
	h.notifier.busy[h.designer], h.notifier.err = true, errUnreachable
	h.post(t, "@Designer polish it")
	if got := h.lastPost(t); !strings.Contains(got, "@Designer has the message") {
		t.Fatalf("last post = %q", got)
	}
}

func TestResumeStoresWhomToWakeBeforeThePauseEnds(t *testing.T) {
	h := newRunningHarness(t, "designer")
	h.pause(t)
	var stored []string
	h.store.afterPaused = func(*time.Time) {
		job, _, err := h.store.GetCrewJob(context.Background(), h.job.ID)
		if err != nil {
			t.Error(err)
		}
		for _, seat := range job.Seats {
			if seat.StoppedByPause {
				stored = append(stored, seat.MemberID)
			}
		}
	}
	h.resume(t)
	slices.Sort(stored)
	if want := []string{"captain", "designer"}; !slices.Equal(stored, want) {
		t.Fatalf("stored = %v, want %v", stored, want)
	}
}

func (h *recoveryHarness) prompts(member string) string {
	h.spawns.mu.Lock()
	defer h.spawns.mu.Unlock()
	var out strings.Builder
	for _, spawn := range h.spawns.spawned {
		if spawn.CrewMemberID == member {
			out.WriteString(spawn.Prompt + "\n")
		}
	}
	return out.String()
}

func TestTheSharedCheckoutChangesHandsOnceAtATime(t *testing.T) {
	ctx := context.Background()
	h := newRunningHarness(t, "designer", "builder")
	h.edit(t, h.session(t, "captain"), func(rec *domain.SessionRecord) { rec.Metadata.WorkspacePath = t.TempDir() })
	h.merge.clean = true
	h.merge.onDirtyCheck = func() {
		h.merge.onDirtyCheck = nil
		for _, member := range []string{"builder", "designer"} {
			_, err := h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: member})
			wantCode(t, "a handoff to "+member+" during a merge", err, "CREW_PEN_ACTIVE")
		}
		_, err := h.svc.MergeSplits(ctx, crewtest.Project, h.job.ID, "")
		wantCode(t, "a second change of the pen during a merge", err, "CREW_PEN_ACTIVE")
	}
	if _, err := h.svc.MergeSplits(ctx, crewtest.Project, h.job.ID, ""); err != nil {
		t.Fatal(err)
	}
	if id := h.session(t, "builder"); id != "" {
		t.Fatalf("Builder started as %s during the merge", id)
	}
	h.handoff(t, "builder")
}

func TestAStandbyMemberHearsWhatTheRoomToldItBeforeTheApproval(t *testing.T) {
	ctx := context.Background()
	for name, start := range map[string]func(*recoveryHarness) error{
		"when called in": func(h *recoveryHarness) error {
			_, err := h.svc.CallMember(ctx, crewtest.Project, h.job.ID, crewsvc.CallMemberInput{MemberID: "reviewer"})
			return err
		},
		"when a message starts it": func(h *recoveryHarness) error {
			_, err := h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: "@Reviewer please start"})
			return err
		},
		"when a message starts it during a pause": func(h *recoveryHarness) error {
			if _, err := h.svc.PauseJob(ctx, crewtest.Project, h.job.ID); err != nil {
				return err
			}
			_, err := h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: "@Reviewer please start"})
			return err
		},
	} {
		t.Run(name, func(t *testing.T) {
			h := newRecoveryHarness(t, "designer")
			if _, err := h.svc.SubmitPlan(ctx, crewtest.Project, h.job.ID, crewsvc.PlanInput{Summary: "Plan", Steps: []string{"Build"}, Seats: []string{"designer"}, Standby: []string{"reviewer"}}); err != nil {
				t.Fatal(err)
			}
			h.say(t, "@Reviewer check the tokens for contrast")
			h.say(t, "@Designer keep the footer")
			h.approve(t)
			if err := start(h); err != nil {
				t.Fatal(err)
			}
			if got := h.prompts("reviewer") + h.received(h.session(t, "reviewer")); strings.Count(got, "contrast") != 1 || strings.Contains(got, "footer") {
				t.Errorf("Reviewer started with %q", got)
			}
			if got := h.prompts("designer"); strings.Count(got, "footer") != 1 {
				t.Errorf("Designer started with %q", got)
			}
		})
	}
}

func TestAPlanResubmittedDuringTheApprovalIsRefused(t *testing.T) {
	h := newRecoveryHarness(t, "designer", "builder")
	h.store.beforePlan = func() { h.approve(t) }
	_, err := h.svc.SubmitPlan(context.Background(), crewtest.Project, h.job.ID, crewsvc.PlanInput{Summary: "Plan 2", Steps: []string{"Other"}, Seats: []string{"builder"}})
	wantCode(t, "a plan for an approved job", err, "CREW_JOB_PHASE_INVALID")
	if job := h.current(t); job.Phase != domain.CrewJobPhaseRunning || job.Plan.Summary != "Plan" {
		t.Fatalf("job = %s with plan %q, want the approved one running", job.Phase, job.Plan.Summary)
	}
}

func TestAPostDuringTheApprovalReachesItsMember(t *testing.T) {
	h := newRecoveryHarness(t, "designer", "builder")
	approved := make(chan error, 1)
	h.store.beforePost = func() {
		go func() {
			_, err := h.svc.ApprovePlan(context.Background(), crewtest.Project, h.job.ID, "sec")
			approved <- err
		}()
		time.Sleep(50 * time.Millisecond)
	}
	h.say(t, "@Designer use the blue token")
	if err := <-approved; err != nil {
		t.Fatal(err)
	}
	if got := h.prompts("designer") + h.received(h.session(t, "designer")); strings.Count(got, "blue token") != 1 {
		t.Fatalf("Designer got %q", got)
	}
}

func TestCommitsAfterAMergeAreMergedToo(t *testing.T) {
	ctx := context.Background()
	h := newRecoveryHarness(t)
	h.merge.clean = true
	repo := t.TempDir()
	commit := func(name string) {
		if err := os.WriteFile(filepath.Join(repo, name), []byte("x\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		runGit(t, repo, "add", ".")
		runGit(t, repo, "commit", "-q", "-m", name)
	}
	runGit(t, repo, "init", "-q", "-b", h.job.Branch)
	runGit(t, repo, "config", "user.name", "Dev")
	runGit(t, repo, "config", "user.email", "dev@example.com")
	runGit(t, repo, "config", "commit.gpgsign", "false")
	commit("base")
	if _, err := h.svc.SubmitPlan(ctx, crewtest.Project, h.job.ID, crewsvc.PlanInput{Summary: "P", Steps: []string{"S"}, Splits: []domain.CrewPlanSplit{{MemberID: "qa", BranchSuffix: "tests"}}}); err != nil {
		t.Fatal(err)
	}
	h.approve(t)
	h.edit(t, h.session(t, "captain"), func(rec *domain.SessionRecord) { rec.Metadata.WorkspacePath = repo })
	branch := h.job.Branch + "-tests"
	runGit(t, repo, "branch", branch)
	merge := func() []string {
		res, err := h.svc.MergeSplits(ctx, crewtest.Project, h.job.ID, "")
		if err != nil || len(res.Conflicts) > 0 {
			t.Fatalf("merge = %+v, %v", res, err)
		}
		return res.Merged
	}
	for _, name := range []string{"first", "second"} {
		runGit(t, repo, "checkout", "-q", branch)
		commit(name)
		runGit(t, repo, "checkout", "-q", h.job.Branch)
		_, err := h.svc.OpenJobPR(ctx, crewtest.Project, h.job.ID, crewsvc.OpenJobPRInput{PRURL: "https://github.com/a/b/pull/1"})
		wantCode(t, "a PR without "+name, err, "CREW_SPLITS_UNMERGED")
		if merged := merge(); len(merged) != 1 {
			t.Fatalf("merged = %v, want the split branch", merged)
		}
		if _, err := os.Stat(filepath.Join(repo, name)); err != nil {
			t.Fatal(err)
		}
	}
	if merged := merge(); len(merged) != 0 {
		t.Fatalf("merged = %v, want nothing new", merged)
	}
}

func TestARestartPassesOnThePenOfAnAgentThatDidNotComeBack(t *testing.T) {
	h, designer, builder := newWaitingBuilder(t)
	h.setActivity(t, designer, domain.ActivityIdle)
	h.say(t, "@Builder fix the header")
	h.setActivity(t, designer, domain.ActivityExited)
	h.svc.SettleAfterStart()
	eventually(t, "Builder gets the message", func() bool { return strings.Contains(h.received(builder), "fix the header") })
	if pen := h.current(t).Pen; pen != "builder" {
		t.Fatalf("pen = %q, want builder", pen)
	}
}

func TestARestartLeavesThePenWhenNobodyWaits(t *testing.T) {
	h, designer, _ := newWaitingBuilder(t)
	h.setActivity(t, designer, domain.ActivityExited)
	h.svc.SettleAfterStart()
	time.Sleep(50 * time.Millisecond)
	if pen := h.current(t).Pen; pen != "designer" {
		t.Fatalf("pen = %q, want designer", pen)
	}
}
