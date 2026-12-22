package chat_test

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	chatsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/chat"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

const pauseTestJob = "job-pause"

func seatOnCrewJob(t *testing.T, h *harness) {
	t.Helper()
	ctx := context.Background()
	if err := h.st.CreateCrewJob(ctx, domain.CrewJob{
		ID: pauseTestJob, ProjectID: testProject, Title: "Pause", InputText: "Pause", Branch: "crew/pause",
		Phase: domain.CrewJobPhaseRunning, CreatedAt: h.now(), UpdatedAt: h.now(),
		Seats: []domain.CrewJobSeat{{MemberID: "builder", SessionID: testSession, CreatedAt: h.now()}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := h.st.RecordCrewJobSeat(ctx, testSession, "builder", pauseTestJob); err != nil {
		t.Fatal(err)
	}
}

func setCrewPaused(t *testing.T, h *harness, paused bool) {
	t.Helper()
	now := h.now()
	at := &now
	if !paused {
		at = nil
	}
	if err := h.st.UpdateCrewJobPausedAt(context.Background(), pauseTestJob, at, now); err != nil {
		t.Fatal(err)
	}
}

func relayFromRoom(t *testing.T, h *harness, id string, author domain.CrewAuthorKind, text string) {
	t.Helper()
	ctx := context.Background()
	authorID := ""
	if author == domain.CrewAuthorMember {
		authorID = "captain"
	}
	if _, err := h.st.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID: id, JobID: pauseTestJob, AuthorKind: author, AuthorID: authorID,
		Kind: domain.CrewMessagePost, Text: text, Mentions: []string{"builder"}, CreatedAt: h.now(),
	}, 0, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := h.svc.RelaySessionChatTurn(ctx, testSession, text, id+":builder", ports.MessageDeliveryOptions{
		SenderName: "room", AuthoredByUser: author == domain.CrewAuthorUser,
	}); err != nil {
		t.Fatal(err)
	}
}

func awaitTurn(t *testing.T, h *harness, text string, want domain.TurnState) {
	t.Helper()
	h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool { return turnStateByText(t, s)[text] == want })
}

func finishTurn(h *harness, n int, state domain.TurnState) {
	id := fmt.Sprintf("provider-turn-%d", n)
	h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnCompleted, ProviderTurnID: id, TurnState: state})
}

func TestCrewPauseHoldsAutomationUntilResumeAndLosesNothing(t *testing.T) {
	recorder := newInterruptRecorder()
	h := newHarnessWithConversation(t, recorder)
	ctx := context.Background()
	seatOnCrewJob(t, h)

	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "build it")
	h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	recorder.markActive("provider-turn-1")
	awaitTurn(t, h, "build it", domain.TurnStateRunning)
	relayFromRoom(t, h, "m2", domain.CrewAuthorMember, "queued before pause")

	h.advance(time.Second)
	setCrewPaused(t, h, true)
	if err := h.svc.PauseSession(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	if recorder.attemptCount() != 1 {
		t.Fatalf("interrupts = %d, want the running turn stopped once", recorder.attemptCount())
	}
	finishTurn(h, 1, domain.TurnStateInterrupted)
	awaitTurn(t, h, "build it", domain.TurnStateInterrupted)

	relayFromRoom(t, h, "m3", domain.CrewAuthorMember, "sent while paused")
	if _, err := h.svc.RelaySessionChatTurn(ctx, testSession, "spec changed", "", ports.MessageDeliveryOptions{SenderName: "Specs", AuthoredByUser: true}); err != nil {
		t.Fatal(err)
	}
	if err := h.svc.DrainQueued(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	for _, text := range []string{"queued before pause", "sent while paused", "spec changed"} {
		assertTurnStaysQueued(t, h, text)
	}
	if err := h.svc.PauseSession(ctx, testSession); err != nil {
		t.Fatalf("pausing an idle member = %v, want nil", err)
	}
	if got := h.conv.sentTexts(); len(got) != 1 {
		t.Fatalf("provider received %q while paused", got[1:])
	}

	setCrewPaused(t, h, false)
	if err := h.svc.ResumeSession(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	for _, text := range []string{"queued before pause", "sent while paused", "spec changed"} {
		h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool {
			return turnStateByText(t, s)[text] != domain.TurnStateQueued
		})
	}
}

func TestCrewPauseRunsOnlyWhatTheUserAsksTheMember(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	seatOnCrewJob(t, h)
	setCrewPaused(t, h, true)
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "agent note")

	relayFromRoom(t, h, "m2", domain.CrewAuthorUser, "room question")
	awaitTurn(t, h, "room question", domain.TurnStateRunning)
	finishTurn(h, 1, domain.TurnStateCompleted)
	awaitTurn(t, h, "room question", domain.TurnStateCompleted)

	if _, err := h.svc.Send(ctx, testSession, ports.ChatUserMessage{
		Text: "direct question", ClientMessageID: "c1", Origin: domain.MessageOriginHuman,
	}); err != nil {
		t.Fatal(err)
	}
	awaitTurn(t, h, "direct question", domain.TurnStateRunning)
	if _, err := h.svc.SteerOrSend(ctx, testSession, ports.ChatUserMessage{
		Text: "also this", ClientMessageID: "c2", Origin: domain.MessageOriginHuman,
	}, false); err != nil {
		t.Logf("steer = %v", err)
	}
	finishTurn(h, 2, domain.TurnStateCompleted)
	awaitTurn(t, h, "direct question", domain.TurnStateCompleted)

	assertTurnStaysQueued(t, h, "agent note")
	if got := h.conv.sentTexts(); !slices.Equal(got[:2], []string{"room question", "direct question"}) {
		t.Fatalf("provider received %q", got)
	}
}

func TestCrewPauseHoldsQueueAcrossRestart(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	seatOnCrewJob(t, h)
	setCrewPaused(t, h, true)
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "agent note")
	if err := h.svc.Stop(ctx, testSession); err != nil {
		t.Fatal(err)
	}

	restarted := newFakeConversation()
	var nextID atomic.Int32
	svc := chatsvc.New(chatsvc.Options{
		Store: h.st, Reader: fullSnapshotReader(h.st), Sessions: h.st, Activity: h.activity, Now: h.now,
		Drivers: fakeRegistry{driver: fakeDriver{conv: restarted}}, Log: slog.New(slog.DiscardHandler),
		NewID: func() string { return fmt.Sprintf("restart-%d", nextID.Add(1)) },
	})
	if _, err := svc.Start(ctx, chatsvc.StartConfig{
		SessionID: testSession, ProjectID: testProject, Harness: domain.HarnessCodex, WorkspacePath: t.TempDir(),
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = svc.Stop(context.Background(), testSession) })
	if err := svc.DrainQueued(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	if got := restarted.sentTexts(); len(got) != 0 {
		t.Fatalf("restarted provider received %q while paused", got)
	}
	assertTurnStaysQueued(t, h, "agent note")
	setCrewPaused(t, h, false)
	if err := svc.ResumeSession(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	if got := restarted.sentTexts(); !slices.Equal(got, []string{"agent note"}) {
		t.Fatalf("after resume the provider received %q", got)
	}
}

func TestCrewPauseStopsARelayThatRacesIt(t *testing.T) {
	for i := range 8 {
		t.Run(fmt.Sprint(i), func(t *testing.T) {
			t.Parallel()
			recorder := newInterruptRecorder()
			h := newHarnessWithConversation(t, recorder)
			ctx := context.Background()
			seatOnCrewJob(t, h)
			recorder.markActive("provider-turn-1")

			var wg sync.WaitGroup
			wg.Go(func() {
				_, _ = h.svc.RelaySessionChatTurn(ctx, testSession, "racing", fmt.Sprintf("race-%d:builder", i), ports.MessageDeliveryOptions{})
			})
			wg.Go(func() {
				setCrewPaused(t, h, true)
				go h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
				if err := h.svc.PauseSession(ctx, testSession); err != nil {
					t.Error(err)
				}
			})
			wg.Wait()
			if sent, stopped := len(h.conv.sentTexts()), recorder.attemptCount(); sent != 0 && stopped == 0 {
				t.Fatalf("a relay started and the pause never stopped it")
			}
		})
	}
}

func TestCrewPauseUserMessageToHibernatedMemberRunsAlone(t *testing.T) {
	resumed := newFakeConversation()
	resumed.turnSeq = 100
	h, old := hibernationHarnessWith(t, domain.TurnStateCompleted, func(opts *chatsvc.Options) {
		opts.HibernationEnabled = func() bool { return true }
		driver := opts.Drivers.(fakeRegistry).driver.(fakeDriver)
		driver.resume = func(ports.ChatResumeConfig) (ports.ChatConversation, error) { return resumed, nil }
		opts.Drivers = fakeRegistry{driver: driver}
	})
	ctx := context.Background()
	seatOnCrewJob(t, h)

	// Hibernate the idle member first, then pause the crew job.
	h.advance(chatsvc.IdleBeforeHibernate + time.Minute)
	if slept, err := h.svc.HibernateChat(ctx, testSession); err != nil || !slept {
		t.Fatalf("hibernate = %v, %v", slept, err)
	}
	setCrewPaused(t, h, true)

	// Record a held automated message in the sleeping member's queue before the user wakes it.
	if _, err := h.svc.QueueUserMessage(ctx, testSession, ports.ChatUserMessage{
		Text: "held before wake", ClientMessageID: "m-held:builder", Origin: domain.MessageOriginAutomation,
	}); err != nil {
		t.Fatal(err)
	}

	woke := make(chan struct{}, 1)
	h.svc.SetWakeCallback(func(ctx context.Context, id domain.SessionID) error {
		record, _, err := h.st.GetSession(ctx, id)
		if err != nil {
			return err
		}
		if applied, err := h.st.SetSessionHibernated(ctx, id, record.Revision, nil); err != nil || !applied {
			return fmt.Errorf("clear hibernation: applied=%v err=%w", applied, err)
		}
		if _, err := h.svc.Start(ctx, chatsvc.StartConfig{
			SessionID: id, ProjectID: testProject, Harness: domain.HarnessCodex,
			WorkspacePath: t.TempDir(), ProviderConversationID: old.ProviderConversationID(),
		}); err != nil {
			return err
		}
		select {
		case woke <- struct{}{}:
		default:
		}
		return nil
	})

	h.advance(time.Second)
	relayFromRoom(t, h, "m-user", domain.CrewAuthorUser, "wake only for me")
	select {
	case <-woke:
	case <-time.After(5 * time.Second):
		t.Fatal("hibernated member did not wake for user message")
	}

	h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool {
		return turnStateByText(t, s)["wake only for me"] == domain.TurnStateRunning
	})
	resumed.emit(ports.ChatEvent{Kind: ports.ChatEventTurnCompleted, ProviderTurnID: "provider-turn-101", TurnState: domain.TurnStateCompleted})
	h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool {
		return turnStateByText(t, s)["wake only for me"] == domain.TurnStateCompleted
	})

	assertTurnStaysQueued(t, h, "held before wake")
	if got := resumed.sentTexts(); !slices.Equal(got, []string{"wake only for me"}) {
		t.Fatalf("woken paused member received %q, want only the user message", got)
	}
}

func TestBusyCrewRoomNoticeSteersOrCoalescesSingleQueuedTurn(t *testing.T) {
	ctx := context.Background()

	t.Run("non-steerable busy controller updates one queued turn in place", func(t *testing.T) {
		h := newHarness(t)
		seatOnCrewJob(t, h)
		relayFromRoom(t, h, "m0", domain.CrewAuthorMember, "long running turn")
		h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
		awaitTurn(t, h, "long running turn", domain.TurnStateRunning)

		turnID, canSteer, paused := h.svc.BusyCrewTurnState(ctx, testSession)
		if turnID == "" || canSteer || paused {
			t.Fatalf("BusyCrewTurnState = (%q, %v, %v), want busy non-steerable unpaused", turnID, canSteer, paused)
		}

		steered, qid1, busy, err := h.svc.DeliverBusyCrewNotice(ctx, testSession, "1 new room message (#2). Run `ao crew room --after 1` to read it.", "notice-1", "", true, ports.MessageDeliveryOptions{SenderName: "Crew"})
		if err != nil || steered || !busy || qid1 == "" {
			t.Fatalf("first notice = (%v, %q, %v, %v)", steered, qid1, busy, err)
		}
		steered, qid2, busy, err := h.svc.DeliverBusyCrewNotice(ctx, testSession, "4 new room messages (#2–#5). Run `ao crew room --after 1` to read them.", "notice-2", qid1, false, ports.MessageDeliveryOptions{SenderName: "Crew"})
		if err != nil || steered || !busy || qid2 != qid1 {
			t.Fatalf("second notice = (%v, %q, %v, %v), want same qid %q", steered, qid2, busy, err, qid1)
		}
		conv, err := h.st.ConversationForSession(ctx, testSession)
		if err != nil {
			t.Fatal(err)
		}
		batch, err := h.st.ListQueuedBatch(ctx, conv.ID, 0)
		if err != nil || len(batch) != 1 || !strings.Contains(batch[0].Text, "4 new room messages") {
			t.Fatalf("queued batch = %+v (%v), want 1 updated notice", batch, err)
		}
	})

	t.Run("steerable busy controller steers mid-turn and skips while paused", func(t *testing.T) {
		recorder := newSteerRecorder()
		h := newHarnessWithConversation(t, recorder)
		seatOnCrewJob(t, h)
		relayFromRoom(t, h, "m0", domain.CrewAuthorMember, "long running turn")
		recorder.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
		awaitTurn(t, h, "long running turn", domain.TurnStateRunning)

		turnID, canSteer, paused := h.svc.BusyCrewTurnState(ctx, testSession)
		if turnID == "" || !canSteer || paused {
			t.Fatalf("BusyCrewTurnState = (%q, %v, %v), want busy steerable unpaused", turnID, canSteer, paused)
		}
		steered, _, busy, err := h.svc.DeliverBusyCrewNotice(ctx, testSession, "1 new room message (#2). Run `ao crew room --after 1` to read it.", "notice-steer-1", "", true, ports.MessageDeliveryOptions{SenderName: "Crew"})
		if err != nil || !steered || !busy {
			t.Fatalf("steered notice = (%v, %v, %v), want steered+busy", steered, busy, err)
		}

		setCrewPaused(t, h, true)
		_, _, paused = h.svc.BusyCrewTurnState(ctx, testSession)
		if !paused {
			t.Fatal("expected paused=true after pausing job")
		}
		steered, _, busy, err = h.svc.DeliverBusyCrewNotice(ctx, testSession, "should not steer", "notice-steer-paused", "", true, ports.MessageDeliveryOptions{SenderName: "Crew"})
		if err != nil || steered || busy {
			t.Fatalf("paused notice = (%v, %v, %v), want false/false/nil", steered, busy, err)
		}
	})
}
