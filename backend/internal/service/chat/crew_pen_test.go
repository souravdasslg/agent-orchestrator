package chat_test

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	chatsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/chat"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

func wantRefusal(t *testing.T, err error, code string) {
	t.Helper()
	var refusal *apierr.Error
	if !errors.As(err, &refusal) || refusal.Code != code {
		t.Fatalf("error = %v, want %s", err, code)
	}
}

// penGate stands in for the crew: free says whether this member may start a turn.
type penGate struct {
	free, held atomic.Bool
	asked      atomic.Int32
	err        atomic.Pointer[error]
}

func (g *penGate) WaitsForPen(_ context.Context, _ domain.SessionID, asked bool) (bool, error) {
	if err := g.err.Load(); err != nil {
		return false, *err
	}
	if asked && !g.free.Load() {
		g.asked.Add(1)
	}
	return !g.free.Load(), nil
}

func (g *penGate) TakePen(context.Context, domain.SessionID) (allowed, taken bool, err error) {
	if !g.free.Load() {
		return false, false, nil
	}
	return true, g.held.CompareAndSwap(false, true), nil
}

func (g *penGate) ReturnPen(domain.SessionID) { g.held.Store(false) }

func holdPen(t *testing.T, h *harness, holder string) {
	t.Helper()
	if err := h.st.UpdateCrewJobPen(context.Background(), pauseTestJob, holder, nil, h.now()); err != nil {
		t.Fatal(err)
	}
}

func waitForPen(t *testing.T, h *harness) *penGate {
	t.Helper()
	seatOnCrewJob(t, h)
	holdPen(t, h, "designer")
	gate := &penGate{}
	h.svc.SetCrewPen(gate)
	return gate
}

func human(text, id string) ports.ChatUserMessage {
	return ports.ChatUserMessage{Text: text, ClientMessageID: id, Origin: domain.MessageOriginHuman}
}

func TestMessagesWaitInTheChatUntilTheMemberGetsThePen(t *testing.T) {
	ctx := context.Background()
	recorder := newSteerRecorder()
	h := newHarnessWithConversation(t, recorder)
	h.conv = recorder.fakeConversation
	gate := waitForPen(t, h)
	withImage := human("match this image", "c1")
	withImage.Content = []ports.ChatContent{{Type: "image", MIMEType: "image/png", Data: "aW1n"}}
	for range 2 {
		if turn, err := h.svc.Send(ctx, testSession, withImage); err != nil || (turn.ID != "" && turn.State != domain.TurnStateQueued) {
			t.Fatalf("send = (%+v, %v), want it queued", turn, err)
		}
	}
	if result, err := h.svc.SteerOrSend(ctx, testSession, human("and the header", "c2"), false); err != nil || result.Steered || result.Duplicate || result.Turn.State != domain.TurnStateQueued {
		t.Fatalf("steer or send = (%+v, %v), want it queued", result, err)
	}
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "agent note")
	if err := h.svc.DrainQueued(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	want := []string{"match this image", "and the header", "agent note"}
	if got := queuedTexts(t, h); !slices.Equal(got, want) || len(h.conv.sentTexts()) != 0 {
		t.Fatalf("queued = %q, provider received %q", got, h.conv.sentTexts())
	}
	if gate.asked.Load() != 2 {
		t.Fatalf("the crew heard of %d waiting user messages, want one per message", gate.asked.Load())
	}

	gate.free.Store(true)
	if err := h.svc.ResumeSession(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	h.conv.mu.Lock()
	defer h.conv.mu.Unlock()
	if len(h.conv.sent) == 0 || !slices.ContainsFunc(h.conv.sent[0].Content, func(c ports.ChatContent) bool { return c.Data == "aW1n" }) {
		t.Fatalf("provider received %+v, want the image too", h.conv.sent)
	}
}

func TestQueuedWorkWaitsAfterTheMemberHandsOverThePen(t *testing.T) {
	recorder := newSteerRecorder()
	h := newHarnessWithConversation(t, recorder)
	h.conv = recorder.fakeConversation
	gate := waitForPen(t, h)
	gate.free.Store(true)
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "build it")
	recorder.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	awaitTurn(t, h, "build it", domain.TurnStateRunning)
	relayFromRoom(t, h, "m2", domain.CrewAuthorMember, "then polish")
	gate.free.Store(false)
	if result, err := h.svc.SteerOrSend(context.Background(), testSession, human("steer me", "c1"), false); err != nil || !result.Steered {
		t.Fatalf("steering the running turn = (%+v, %v)", result, err)
	}
	relayFromRoom(t, h, "m3", domain.CrewAuthorMember, "and ship")
	finishTurn(h, 1, domain.TurnStateCompleted)
	awaitTurn(t, h, "build it", domain.TurnStateCompleted)
	if err := h.svc.DrainQueued(context.Background(), testSession); err != nil {
		t.Fatal(err)
	}
	assertTurnStaysQueued(t, h, "and ship")
}

func TestRetryAndEditNeedThePen(t *testing.T) {
	ctx := context.Background()
	h := newHarness(t)
	gate := waitForPen(t, h)
	gate.free.Store(true)
	turn, err := h.svc.Send(ctx, testSession, human("build it", "c1"))
	if err != nil {
		t.Fatal(err)
	}
	h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	finishTurn(h, 1, domain.TurnStateFailed)
	awaitTurn(t, h, "build it", domain.TurnStateFailed)
	gate.free.Store(false)
	_, err = h.svc.RetryTurn(ctx, testSession, turn.ID)
	wantRefusal(t, err, "CREW_PEN_HELD")
	_, err = h.svc.EditMessage(ctx, testSession, turn.ID, human("build it well", "c2"))
	wantRefusal(t, err, "CREW_PEN_HELD")
	gate.free.Store(true)
	if _, err = h.svc.RetryTurn(ctx, testSession, turn.ID); err != nil {
		t.Fatalf("retry with the pen = %v", err)
	}
}

func TestUsageLimitRetryWaitsForThePen(t *testing.T) {
	ctx := context.Background()
	h := newHarness(t)
	gate := waitForPen(t, h)
	gate.free.Store(true)
	source := failUsageLimitedTurnBehindQueue(t, h, "queued note")
	if err := h.svc.SetTurnAutoResume(ctx, testSession, source.ID, true); err != nil {
		t.Fatal(err)
	}
	gate.free.Store(false)
	h.advance(time.Hour)
	if err := h.svc.ResumeUsageLimitedTurns(ctx); err != nil {
		t.Fatalf("waiting for the pen was reported as a failure: %v", err)
	}
	if got := h.conv.sentTexts(); len(got) != 1 {
		t.Fatalf("provider received %v without the pen", got)
	}
	gate.free.Store(true)
	h.advance(time.Hour)
	if err := h.svc.ResumeUsageLimitedTurns(ctx); err != nil {
		t.Fatal(err)
	}
	if got := h.conv.sentTexts(); len(got) != 2 || got[1] != "finish this task" {
		t.Fatalf("provider received %v, want the retry", got)
	}
}

func TestMessagesWaitingForThePenSurviveARestart(t *testing.T) {
	for name, stop := range map[string]func(*chatsvc.Service, context.Context) error{
		"stop": func(svc *chatsvc.Service, ctx context.Context) error { return svc.Stop(ctx, testSession) },
		"quit": func(svc *chatsvc.Service, ctx context.Context) error { return svc.TerminateAll(ctx) },
	} {
		t.Run(name, func(t *testing.T) {
			ctx := context.Background()
			h := newHarness(t)
			waitForPen(t, h)
			if _, err := h.svc.Send(ctx, testSession, human("use the blue token", "c1")); err != nil {
				t.Fatal(err)
			}
			if err := stop(h.svc, ctx); err != nil {
				t.Fatal(err)
			}
			assertTurnStaysQueued(t, h, "use the blue token")

			restarted := newFakeConversation()
			var nextID atomic.Int32
			svc := chatsvc.New(chatsvc.Options{
				Store: h.st, Reader: fullSnapshotReader(h.st), Sessions: h.st, Activity: h.activity, Now: h.now,
				Drivers: fakeRegistry{driver: fakeDriver{conv: restarted}}, Log: slog.New(slog.DiscardHandler),
				NewID: func() string { return fmt.Sprintf("restart-%d", nextID.Add(1)) },
			})
			gate := &penGate{}
			gate.free.Store(true)
			svc.SetCrewPen(gate)
			if _, err := svc.Start(ctx, chatsvc.StartConfig{
				SessionID: testSession, ProjectID: testProject, Harness: domain.HarnessCodex, WorkspacePath: t.TempDir(),
			}); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = svc.Stop(context.Background(), testSession) })
			deadline := time.Now().Add(5 * time.Second)
			for !slices.Equal(restarted.sentTexts(), []string{"use the blue token"}) {
				if time.Now().After(deadline) {
					t.Fatalf("restarted provider received %q, want the waiting message", restarted.sentTexts())
				}
				time.Sleep(5 * time.Millisecond)
			}
		})
	}
}

func TestMovingAChatThatWaitsForThePenIsRefused(t *testing.T) {
	ctx := context.Background()
	h := newHarness(t)
	gate := waitForPen(t, h)
	if _, err := h.svc.Send(ctx, testSession, human("use the blue token", "c1")); err != nil {
		t.Fatal(err)
	}
	wantRefusal(t, h.svc.ArmChatHandoff(ctx, testSession, domain.SessionInterfaceTransitionDrain), "CREW_PEN_HELD")
	gate.free.Store(true)
	if err := h.svc.ArmChatHandoff(ctx, testSession, domain.SessionInterfaceTransitionDrain); err != nil {
		t.Fatal(err)
	}
}

func TestAnEditedChatStillWaitsForThePen(t *testing.T) {
	ctx := context.Background()
	h, _, driver := newEditHarness(t, true)
	gate := waitForPen(t, h)
	gate.free.Store(true)
	first := completeTurn(t, h, "build it", "provider-turn-1")
	h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool { return len(s.Messages) == 2 })
	edited, err := h.svc.EditMessage(ctx, testSession, first, human("build it well", "c1"))
	if err != nil {
		t.Fatal(err)
	}
	h.conv = driver.fresh
	settleContinuationTestTurn(t, h, edited.Turn, "", domain.TurnStateCompleted)
	gate.free.Store(false)
	if turn, err := h.svc.Send(ctx, testSession, human("and the footer", "c2")); err != nil || turn.State != domain.TurnStateQueued {
		t.Fatalf("send after an edit = (%+v, %v), want it queued", turn, err)
	}
}

func TestAChatBackOnAnEarlierBranchStillWaitsForThePen(t *testing.T) {
	ctx := context.Background()
	h, _, driver := newEditHarness(t, true)
	gate := waitForPen(t, h)
	gate.free.Store(true)
	first := completeTurn(t, h, "build it", "provider-turn-1")
	h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool { return len(s.Messages) == 2 })
	edited, err := h.svc.EditMessage(ctx, testSession, first, human("build it well", "c1"))
	if err != nil {
		t.Fatal(err)
	}
	h.conv = driver.fresh
	settleContinuationTestTurn(t, h, edited.Turn, "", domain.TurnStateCompleted)
	if _, err := h.svc.ActivateBranch(ctx, testSession, edited.SourceBranchID); err != nil {
		t.Fatal(err)
	}
	gate.free.Store(false)
	if turn, err := h.svc.Send(ctx, testSession, human("and the footer", "c2")); err != nil || turn.State != domain.TurnStateQueued {
		t.Fatalf("send on the earlier branch = (%+v, %v), want it queued", turn, err)
	}
}

func TestAPausedMemberAnswersTheUserOnlyWithThePen(t *testing.T) {
	ctx := context.Background()
	h := newHarness(t)
	gate := waitForPen(t, h)
	setCrewPaused(t, h, true)
	h.advance(time.Second)
	if _, err := h.svc.Send(ctx, testSession, human("fix the header", "c1")); err != nil {
		t.Fatal(err)
	}
	if err := h.svc.DrainQueued(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	assertTurnStaysQueued(t, h, "fix the header")
	gate.free.Store(true)
	if err := h.svc.DrainQueued(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	awaitTurn(t, h, "fix the header", domain.TurnStateRunning)
}

func TestResendingAnAnsweredMessageDoesNotAskForThePen(t *testing.T) {
	ctx := context.Background()
	h := newHarness(t)
	gate := waitForPen(t, h)
	gate.free.Store(true)
	if _, err := h.svc.Send(ctx, testSession, human("build it", "c1")); err != nil {
		t.Fatal(err)
	}
	finishTurn(h, 1, domain.TurnStateCompleted)
	awaitTurn(t, h, "build it", domain.TurnStateCompleted)
	gate.free.Store(false)
	asked := gate.asked.Load()
	if _, err := h.svc.Send(ctx, testSession, human("build it", "c1")); err != nil {
		t.Fatal(err)
	}
	if gate.asked.Load() != asked {
		t.Fatal("a resend told the room that the member waits")
	}
}
