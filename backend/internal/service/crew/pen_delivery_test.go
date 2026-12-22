package crew_test

import (
	"context"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

type flakyRelay struct {
	fakeRelay
	failing  bool
	recorded string
}

func (r *flakyRelay) RelaySessionChatTurn(ctx context.Context, id domain.SessionID, text, clientID string, options ports.MessageDeliveryOptions) (string, error) {
	if r.failing {
		return r.recorded, errors.New("member unreachable")
	}
	return r.fakeRelay.RelaySessionChatTurn(ctx, id, text, clientID, options)
}

type penHarness struct {
	svc               *crewsvc.Service
	store             *sqlite.Store
	spawns            *jobSpawns
	relay             *flakyRelay
	pauser            *fakePauser
	notifier          *fakeBusyNotifier
	job               domain.CrewJob
	designer, builder domain.SessionID
}

// newPenHarness leaves Designer holding the pen with Builder live and waiting for it.
func newPenHarness(t *testing.T) *penHarness {
	t.Helper()
	ctx := context.Background()
	st, _ := crewtest.NewStore(t)
	h := &penHarness{store: st, spawns: &jobSpawns{store: st}, relay: &flakyRelay{}, pauser: &fakePauser{}, notifier: newFakeBusyNotifier()}
	h.svc = crewsvc.New(st, h.spawns,
		crewsvc.WithRelay(h.relay),
		crewsvc.WithBusyRoomNotifier(h.notifier),
		crewsvc.WithSessionPauser(h.pauser),
		crewsvc.WithApprovalSecret("sec"),
	)
	job, err := h.svc.CreateJob(ctx, crewtest.Project, "Pen delivery")
	if err != nil {
		t.Fatal(err)
	}
	captain, _ := job.SeatFor("captain")
	if _, err := h.svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary: "Plan", Steps: []string{"Design", "Build"}, Seats: []string{"designer", "builder"}, CallerSession: captain.SessionID,
	}); err != nil {
		t.Fatal(err)
	}
	if job, err = h.svc.ApprovePlan(ctx, crewtest.Project, job.ID, "sec"); err != nil {
		t.Fatal(err)
	}
	for _, next := range []string{"builder", "designer"} {
		if job, err = h.svc.Handoff(ctx, crewtest.Project, job.ID, crewsvc.HandoffInput{ToMemberID: next}); err != nil {
			t.Fatal(err)
		}
	}
	designer, _ := job.SeatFor("designer")
	builder, _ := job.SeatFor("builder")
	h.job, h.designer, h.builder = job, designer.SessionID, builder.SessionID
	h.relay.deliveries = nil
	return h
}

func (h *penHarness) post(t *testing.T, text string) {
	t.Helper()
	if _, err := h.svc.PostMessage(context.Background(), crewtest.Project, h.job.ID, crewsvc.PostInput{Text: text}); err != nil {
		t.Fatal(err)
	}
}

func (h *penHarness) mayStart(t *testing.T, session domain.SessionID, asked bool) bool {
	t.Helper()
	return mayStart(t, h.svc, session, asked)
}

// mayStart asks for the pen as a member's chat does before a turn.
func mayStart(t *testing.T, svc *crewsvc.Service, session domain.SessionID, asked bool) bool {
	t.Helper()
	waits, err := svc.WaitsForPen(context.Background(), session, asked)
	if err != nil {
		t.Fatal(err)
	}
	if waits {
		return false
	}
	allowed, _, err := svc.TakePen(context.Background(), session)
	if err != nil {
		t.Fatal(err)
	}
	return allowed
}

func (h *penHarness) lastPost(t *testing.T) string {
	t.Helper()
	room, err := h.svc.ListRoom(context.Background(), crewtest.Project, h.job.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	return room[len(room)-1].Text
}

func (h *penHarness) current(t *testing.T) domain.CrewJob {
	t.Helper()
	job, err := h.svc.GetJob(context.Background(), crewtest.Project, h.job.ID)
	if err != nil {
		t.Fatal(err)
	}
	return job
}

func (h *penHarness) stopDesigner(t *testing.T) {
	t.Helper()
	rec, _, err := h.store.GetSession(context.Background(), h.designer)
	if err != nil {
		t.Fatal(err)
	}
	rec.IsTerminated = true
	if err := h.store.UpdateSession(context.Background(), rec); err != nil {
		t.Fatal(err)
	}
}

func (h *penHarness) builderReceived() string {
	h.relay.mu.Lock()
	defer h.relay.mu.Unlock()
	var out []string
	for _, d := range h.relay.deliveries {
		if d.sessionID == h.builder {
			out = append(out, d.text)
		}
	}
	return strings.Join(out, "\n")
}

func TestBusyMemberTakingThePenReceivesItsQueuedMessages(t *testing.T) {
	h := newPenHarness(t)
	h.post(t, "@Builder use the blue token")
	h.stopDesigner(t)
	h.notifier.busy[h.builder] = true
	h.post(t, "@Builder start now")
	if got := h.builderReceived(); !strings.Contains(got, "use the blue token") || !strings.Contains(got, "start now") {
		t.Fatalf("builder received %q, want the queued message and the post", got)
	}
}

func TestQueuedPenMessagesSurviveAFailedDelivery(t *testing.T) {
	for _, name := range []string{"post", "handoff", "done"} {
		t.Run(name, func(t *testing.T) {
			ctx := context.Background()
			h := newPenHarness(t)
			h.post(t, "@Builder use the blue token")
			h.relay.failing = true
			switch name {
			case "post":
				h.stopDesigner(t)
				h.post(t, "@Builder start now")
			case "handoff":
				if _, err := h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "builder", CallerSession: h.designer}); err == nil {
					t.Fatal("handoff to an unreachable member succeeded")
				}
			case "done":
				if _, err := h.svc.FinishJob(ctx, crewtest.Project, h.job.ID, h.designer, "done"); err != nil {
					t.Fatal(err)
				}
			}
			job, err := h.svc.GetJob(ctx, crewtest.Project, h.job.ID)
			if err != nil {
				t.Fatal(err)
			}
			if len(job.PenQueue) == 0 || !strings.Contains(job.PenQueue[0].Message, "use the blue token") {
				t.Fatalf("pen queue = %+v, want the undelivered message kept", job.PenQueue)
			}
			h.relay.failing = false
			if name == "handoff" {
				if _, err := h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "builder", CallerSession: h.designer}); err != nil {
					t.Fatal(err)
				}
			} else {
				h.post(t, "@Builder try again")
			}
			if got := h.builderReceived(); !strings.Contains(got, "use the blue token") {
				t.Fatalf("builder received %q after recovery, want the queued message", got)
			}
		})
	}
}

func TestHandoffThatMayHaveStartedKeepsThePenAndSendsNothingTwice(t *testing.T) {
	ctx := context.Background()
	h := newPenHarness(t)
	h.post(t, "@Builder use the blue token")
	h.relay.failing, h.relay.recorded = true, "turn-9"
	if _, err := h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "builder", CallerSession: h.designer}); err == nil {
		t.Fatal("handoff with an uncertain delivery reported success")
	}
	if job := h.current(t); job.Pen != "builder" || len(job.PenQueue) != 0 {
		t.Fatalf("pen = %q queue = %+v, want builder and nothing to resend", job.Pen, job.PenQueue)
	}
}

func TestFailedHandoffLeavesThePenAndSaysSo(t *testing.T) {
	ctx := context.Background()
	h := newPenHarness(t)
	h.relay.failing = true
	if _, err := h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "builder", CallerSession: h.designer}); err == nil {
		t.Fatal("handoff to an unreachable member succeeded")
	}
	room, err := h.svc.ListRoom(ctx, crewtest.Project, h.job.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	if job := h.current(t); job.Pen != "designer" || !strings.Contains(room[len(room)-1].Text, "did not move") {
		t.Fatalf("pen = %q, last room message = %q", job.Pen, room[len(room)-1].Text)
	}
}

func TestAWriterStartsATurnOnlyWithThePen(t *testing.T) {
	h := newPenHarness(t)
	reviewer := h.seat(t, "reviewer")
	if !h.mayStart(t, h.designer, true) || !h.mayStart(t, reviewer, true) {
		t.Fatal("the pen holder or a reader was made to wait")
	}
	if h.mayStart(t, h.builder, false) {
		t.Fatal("a second writer started while Designer had the pen")
	}
	if got := h.lastPost(t); strings.Contains(got, "will answer once") {
		t.Fatalf("automation waiting for the pen told the room %q", got)
	}
	if h.mayStart(t, h.builder, true) || h.lastPost(t) != "@Builder will answer once @Designer hands over the pen." {
		t.Fatalf("last post = %q, want the user told what Builder waits for", h.lastPost(t))
	}
	if job := h.current(t); job.Pen != "designer" || len(job.PenQueue) != 0 {
		t.Fatalf("pen = %q queue = %+v, want both untouched", job.Pen, job.PenQueue)
	}
}

func TestAMemberWhoseOwnChatHoldsAMessageIsShownWaitingForThePen(t *testing.T) {
	ctx := context.Background()
	h := newPenHarness(t)
	conv, err := h.store.CreateConversation(ctx, "conv-builder", domain.ConversationScopeSession, crewtest.Project, h.builder, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.store.AppendUserMessage(ctx, conv.ID, h.builder, "gen-1", domain.ConversationMessage{
		ID: "m1", Text: "use the blue token", Origin: domain.MessageOriginHuman, ClientMessageID: "c1",
	}, "t1", time.Now()); err != nil {
		t.Fatal(err)
	}
	jobs, err := h.svc.ListJobs(ctx, crewtest.Project)
	if err != nil {
		t.Fatal(err)
	}
	for _, job := range []domain.CrewJob{jobs[0], h.current(t)} {
		if seat, _ := job.SeatFor("builder"); seat.Waiting == nil || *seat.Waiting != (domain.CrewSeatWait{Kind: domain.CrewWaitPen, AfterMemberID: "designer"}) {
			t.Fatalf("builder = %s %+v, want waiting for Designer's pen", seat.State, seat.Waiting)
		}
	}
}

func (h *penHarness) seat(t *testing.T, memberID string) domain.SessionID {
	t.Helper()
	job, err := h.svc.CallMember(context.Background(), crewtest.Project, h.job.ID, crewsvc.CallMemberInput{MemberID: memberID})
	if err != nil {
		t.Fatal(err)
	}
	seat, _ := job.SeatFor(memberID)
	if seat.SessionID == "" {
		t.Fatalf("%s has no session", memberID)
	}
	return seat.SessionID
}

func TestATurnTakesADeadHoldersPenWithItsQueuedMessages(t *testing.T) {
	h := newPenHarness(t)
	h.post(t, "@Builder use the blue token")
	h.stopDesigner(t)
	if !h.mayStart(t, h.builder, true) {
		t.Fatal("Builder waited for a holder that stopped")
	}
	deadline := time.Now().Add(5 * time.Second)
	for job := h.current(t); job.Pen != "builder" || len(job.PenQueue) != 0 || !strings.Contains(h.builderReceived(), "use the blue token"); job = h.current(t) {
		if time.Now().After(deadline) {
			t.Fatalf("pen = %q queue = %+v, builder received %q", job.Pen, job.PenQueue, h.builderReceived())
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestAPostFreesTheWritersBehindADeadHolder(t *testing.T) {
	h := newPenHarness(t)
	h.post(t, "@Builder use the blue token")
	h.stopDesigner(t)
	h.post(t, "@Captain how far are we?")
	if job := h.current(t); job.Pen != "builder" || !strings.Contains(h.builderReceived(), "use the blue token") {
		t.Fatalf("pen = %q, builder received %q", job.Pen, h.builderReceived())
	}
}

func TestReleasingThePenSendsWhatWaitedInOtherChats(t *testing.T) {
	ctx := context.Background()
	h := newPenHarness(t)
	h.pauser.stuck = h.builder
	if _, err := h.svc.FinishJob(ctx, crewtest.Project, h.job.ID, h.designer, ""); err != nil {
		t.Fatal(err)
	}
	if job := h.current(t); job.Pen != "" || !slices.Contains(h.pauser.resumed, h.builder) {
		t.Fatalf("pen = %q, sent waiting messages of %v, want Builder's", job.Pen, h.pauser.resumed)
	}
	if got := h.lastPost(t); !strings.Contains(got, "waiting in @Builder's chat") {
		t.Fatalf("last post = %q, want the failure named", got)
	}
}

func TestAHolderThatIsStillStartingKeepsThePen(t *testing.T) {
	ctx := context.Background()
	h := newPenHarness(t)
	checked := false
	h.spawns.onSpawn = func() {
		checked = true
		if h.mayStart(t, h.designer, false) {
			t.Error("Designer took the pen back while QA was starting")
		}
		h.post(t, "@Captain almost there?")
	}
	job, err := h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "qa", CallerSession: h.designer})
	if err != nil {
		t.Fatal(err)
	}
	if !checked || job.Pen != "qa" {
		t.Fatalf("spawned = %v, pen = %q, want qa", checked, job.Pen)
	}
}

func TestAFinishedMemberStaysFinishedWhenItsDeliveryFails(t *testing.T) {
	ctx := context.Background()
	for _, name := range []string{"handoff", "post"} {
		t.Run(name, func(t *testing.T) {
			h := newPenHarness(t)
			if _, err := h.svc.FinishJob(ctx, crewtest.Project, h.job.ID, h.builder, "built"); err != nil {
				t.Fatal(err)
			}
			h.relay.failing = true
			if name == "handoff" {
				_, _ = h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "builder", CallerSession: h.designer})
			} else {
				h.stopDesigner(t)
				h.post(t, "@Builder one more")
			}
			job := h.current(t)
			if seat, _ := job.SeatFor("builder"); seat.CompletedAt == nil || seat.DoneNote != "built" {
				t.Fatalf("builder's seat = %+v, want it still finished", seat)
			}
		})
	}
}

func TestMessageToAFinishedWriterIsDeliveredWhenThePenPasses(t *testing.T) {
	ctx := context.Background()
	h := newPenHarness(t)
	if _, err := h.svc.FinishJob(ctx, crewtest.Project, h.job.ID, h.builder, ""); err != nil {
		t.Fatal(err)
	}
	h.post(t, "@Builder one more fix")
	if _, err := h.svc.FinishJob(ctx, crewtest.Project, h.job.ID, h.designer, ""); err != nil {
		t.Fatal(err)
	}
	if got := h.builderReceived(); !strings.Contains(got, "one more fix") {
		t.Fatalf("builder received %q, want the waiting message", got)
	}
}

func TestAForkRunsFreelyButCannotActAsTheMember(t *testing.T) {
	ctx := context.Background()
	h := newPenHarness(t)
	forkOf := func(memberID string) domain.SessionID {
		fork, err := h.store.CreateSession(ctx, domain.SessionRecord{ProjectID: crewtest.Project, Kind: domain.KindWorker, Harness: domain.HarnessCodex, CreatedAt: time.Now(), UpdatedAt: time.Now()})
		if err != nil {
			t.Fatal(err)
		}
		if err := h.store.RecordCrewJobSeat(ctx, fork.ID, memberID, h.job.ID); err != nil {
			t.Fatal(err)
		}
		return fork.ID
	}
	builder, captain := forkOf("builder"), forkOf("captain")
	if !h.mayStart(t, builder, true) {
		t.Fatal("a fork waited for the original's pen")
	}
	_, err := h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: "hi", CallerSession: builder})
	wantCode(t, "a fork's post", err, "CREW_NOT_ON_JOB")
	_, err = h.svc.FinishJob(ctx, crewtest.Project, h.job.ID, captain, "")
	wantCode(t, "a fork finishing the job", err, "CREW_NOT_ON_JOB")
	_, err = h.svc.CallMember(ctx, crewtest.Project, h.job.ID, crewsvc.CallMemberInput{MemberID: "qa", CallerSession: captain})
	wantCode(t, "a fork calling a member", err, "CREW_CAPTAIN_ONLY")
	if job := h.current(t); job.Pen != "designer" || job.Phase != domain.CrewJobPhaseRunning {
		t.Fatalf("pen = %q phase = %s after the fork's calls", job.Pen, job.Phase)
	}
}

func TestResendingARoomPostStoresAndDeliversItOnce(t *testing.T) {
	ctx := context.Background()
	h := newPenHarness(t)
	send := func(text string) (crewsvc.PostResult, error) {
		return h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: text, ClientMessageID: "c1"})
	}
	var wg sync.WaitGroup
	ids := make([]string, 4)
	for i := range ids {
		wg.Go(func() {
			result, err := send("@Captain ship it")
			if err != nil {
				t.Error(err)
			}
			ids[i] = result.Message.ID
		})
	}
	wg.Wait()
	captain, _ := h.job.SeatFor("captain")
	if len(slices.Compact(ids)) != 1 || h.relay.countFor(captain.SessionID) != 1 {
		t.Fatalf("message IDs = %v, delivered %d times, want one of each", ids, h.relay.countFor(captain.SessionID))
	}
	_, err := send("@Captain hold it")
	wantCode(t, "reusing the ID for other text", err, "CHAT_MESSAGE_IDEMPOTENCY_CONFLICT")
}
