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
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	chatsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/chat"
)

func openGate(t *testing.T, h *harness) *penGate {
	t.Helper()
	gate := &penGate{}
	gate.free.Store(true)
	h.svc.SetCrewPen(gate)
	return gate
}

func sendFromCLI(t *testing.T, h *harness, text string) {
	t.Helper()
	if _, err := h.svc.RelaySessionChatTurn(context.Background(), testSession, text, "", ports.MessageDeliveryOptions{AuthoredByUser: true}); err != nil {
		t.Fatal(err)
	}
}

func startService(t *testing.T, h *harness, conv ports.ChatConversation, pen chatsvc.CrewPen) *chatsvc.Service {
	t.Helper()
	var nextID atomic.Int32
	svc := chatsvc.New(chatsvc.Options{
		Store: h.st, Reader: fullSnapshotReader(h.st), Sessions: h.st, Activity: h.activity, Now: h.now,
		Drivers: fakeRegistry{driver: fakeDriver{conv: conv}}, Log: slog.New(slog.DiscardHandler),
		NewID: func() string { return fmt.Sprintf("restart-%d", nextID.Add(1)) },
	})
	if pen != nil {
		svc.SetCrewPen(pen)
	}
	if _, err := svc.Start(context.Background(), chatsvc.StartConfig{
		SessionID: testSession, ProjectID: testProject, Harness: domain.HarnessCodex, WorkspacePath: t.TempDir(),
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = svc.Stop(context.Background(), testSession) })
	return svc
}

func awaitProviderGot(t *testing.T, conv *fakeConversation, want ...string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !slices.Equal(conv.sentTexts(), want) {
		if time.Now().After(deadline) {
			t.Fatalf("provider received %q, want %q", conv.sentTexts(), want)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// sleepingMember is a hibernated member of an open crew job; its wake fails unless wakes.
func sleepingMember(t *testing.T, wakes bool) (h *harness, woken *atomic.Int32) {
	t.Helper()
	woken = &atomic.Int32{}
	h, old := hibernationHarnessWith(t, domain.TurnStateCompleted, func(opts *chatsvc.Options) {
		opts.HibernationEnabled = func() bool { return true }
		driver := opts.Drivers.(fakeRegistry).driver.(fakeDriver)
		driver.resume = func(ports.ChatResumeConfig) (ports.ChatConversation, error) {
			resumed := newFakeConversation()
			resumed.turnSeq = 100
			return resumed, nil
		}
		opts.Drivers = fakeRegistry{driver: driver}
	})
	ctx := context.Background()
	seatOnCrewJob(t, h)
	h.advance(chatsvc.IdleBeforeHibernate + time.Minute)
	if slept, err := h.svc.HibernateChat(ctx, testSession); err != nil || !slept {
		t.Fatalf("hibernate = (%v, %v)", slept, err)
	}
	h.svc.SetWakeCallback(func(ctx context.Context, id domain.SessionID) error {
		woken.Add(1)
		if !wakes {
			return errors.New("no agent")
		}
		record, _, err := h.st.GetSession(ctx, id)
		if err != nil {
			return err
		}
		if _, err := h.st.SetSessionHibernated(ctx, id, record.Revision, nil); err != nil {
			return err
		}
		_, err = h.svc.Start(ctx, chatsvc.StartConfig{
			SessionID: id, ProjectID: testProject, Harness: domain.HarnessCodex, WorkspacePath: t.TempDir(), ProviderConversationID: old.ProviderConversationID(),
		})
		return err
	})
	return h, woken
}

func TestQueuedMessagesOutliveAHoldThatEndsWhileTheMemberIsDown(t *testing.T) {
	for name, tc := range map[string]struct {
		hold, end func(t *testing.T, h *harness)
	}{
		"paused": {
			hold: func(t *testing.T, h *harness) { seatOnCrewJob(t, h); setCrewPaused(t, h, true) },
			end:  func(t *testing.T, h *harness) { setCrewPaused(t, h, false) },
		},
		"behind the pen": {
			hold: func(t *testing.T, h *harness) { waitForPen(t, h) },
			end:  func(t *testing.T, h *harness) { holdPen(t, h, "") },
		},
	} {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t)
			tc.hold(t, h)
			relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "held note")
			if err := h.svc.Stop(context.Background(), testSession); err != nil {
				t.Fatal(err)
			}
			tc.end(t, h)
			restarted, gate := newFakeConversation(), &penGate{}
			gate.free.Store(true)
			startService(t, h, restarted, gate)
			awaitProviderGot(t, restarted, "held note")
		})
	}
}

func TestAPausedMemberAnswersEveryKindOfUserMessage(t *testing.T) {
	keyless := func(t *testing.T, h *harness) {
		if _, err := h.svc.Send(context.Background(), testSession, ports.ChatUserMessage{Text: "ask", Origin: domain.MessageOriginHuman}); err != nil {
			t.Fatal(err)
		}
	}
	cli := func(t *testing.T, h *harness) { sendFromCLI(t, h, "ask") }
	for name, send := range map[string]func(*testing.T, *harness){"without a client ID": keyless, "from the CLI": cli} {
		t.Run(name+" while asleep", func(t *testing.T) {
			h, _ := sleepingMember(t, true)
			setCrewPaused(t, h, true)
			h.advance(time.Second)
			send(t, h)
			awaitTurn(t, h, "ask", domain.TurnStateRunning)
		})
		t.Run(name+" while busy", func(t *testing.T) {
			h := newHarness(t)
			seatOnCrewJob(t, h)
			setCrewPaused(t, h, true)
			h.advance(time.Second)
			if _, err := h.svc.Send(context.Background(), testSession, human("first", "c1")); err != nil {
				t.Fatal(err)
			}
			h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
			awaitTurn(t, h, "first", domain.TurnStateRunning)
			h.advance(time.Second)
			send(t, h)
			finishTurn(h, 1, domain.TurnStateCompleted)
			awaitTurn(t, h, "ask", domain.TurnStateRunning)
		})
	}
}

func TestResumingABusyMemberKeepsItsStop(t *testing.T) {
	rec := newInterruptRecorder()
	h := newHarnessWithConversation(t, rec)
	ctx := context.Background()
	startMemberTurn(t, h, rec)
	relayFromRoom(t, h, "m2", domain.CrewAuthorMember, "queued")
	h.advance(time.Second)
	if err := h.svc.Interrupt(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	if err := h.svc.ResumeSession(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	finishTurn(h, 1, domain.TurnStateInterrupted)
	awaitTurn(t, h, "queued", domain.TurnStateInterrupted)
}

func askDuringPause(t *testing.T) *harness {
	t.Helper()
	rec := newInterruptRecorder()
	h := newHarnessWithConversation(t, rec)
	h.conv = rec.fakeConversation
	seatOnCrewJob(t, h)
	setCrewPaused(t, h, true)
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "held note")
	h.advance(time.Second)
	if _, err := h.svc.Send(context.Background(), testSession, human("question", "q1")); err != nil {
		t.Fatal(err)
	}
	h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	rec.markActive("provider-turn-1")
	awaitTurn(t, h, "question", domain.TurnStateRunning)
	h.advance(time.Second)
	return h
}

func TestAStopDuringThePauseSparesHeldMessagesAfterTheResume(t *testing.T) {
	ctx := context.Background()
	h := askDuringPause(t)
	if err := h.svc.Interrupt(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	setCrewPaused(t, h, false)
	finishTurn(h, 1, domain.TurnStateInterrupted)
	awaitTurn(t, h, "question", domain.TurnStateInterrupted)
	if err := h.svc.ResumeSession(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	awaitTurn(t, h, "held note", domain.TurnStateRunning)
}

func TestAStopDuringThePauseKeepsWhatTheUserQueuedBeforeIt(t *testing.T) {
	rec := newInterruptRecorder()
	h := newHarnessWithConversation(t, rec)
	ctx := context.Background()
	startMemberTurn(t, h, rec)
	if _, err := h.svc.Send(ctx, testSession, human("before the pause", "c1")); err != nil {
		t.Fatal(err)
	}
	h.advance(time.Second)
	pauseMember(t, h)
	h.advance(time.Second)
	if err := h.svc.Interrupt(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	finishTurn(h, 1, domain.TurnStateInterrupted)
	awaitTurn(t, h, "build it", domain.TurnStateInterrupted)
	assertTurnStaysQueued(t, h, "before the pause")
}

func TestAFailedWakeFailsOnlyWhatTheUserAskedSinceThePause(t *testing.T) {
	ctx := context.Background()
	h, _ := sleepingMember(t, false)
	if _, err := h.svc.QueueUserMessage(ctx, testSession, human("before the pause", "c0")); err != nil {
		t.Fatal(err)
	}
	h.advance(time.Second)
	setCrewPaused(t, h, true)
	h.advance(time.Second)
	if _, err := h.svc.Send(ctx, testSession, human("after the pause", "c1")); err != nil {
		t.Fatal(err)
	}
	awaitTurn(t, h, "after the pause", domain.TurnStateFailed)
	assertTurnStaysQueued(t, h, "before the pause")
}

func TestASleepingMemberIsNotWokenForAMessageThatMustWait(t *testing.T) {
	ctx := context.Background()
	h, woken := sleepingMember(t, true)
	holdPen(t, h, "designer")
	gate := &penGate{}
	h.svc.SetCrewPen(gate)
	if _, err := h.svc.Send(ctx, testSession, human("fix the header", "c1")); err != nil {
		t.Fatal(err)
	}
	assertTurnStaysQueued(t, h, "fix the header")
	if woken.Load() != 0 || gate.asked.Load() != 1 {
		t.Fatalf("woken %d times, told the room %d times; want 0 and 1", woken.Load(), gate.asked.Load())
	}
	holdPen(t, h, "")
	gate.free.Store(true)
	if err := h.svc.ResumeSession(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	awaitTurn(t, h, "fix the header", domain.TurnStateRunning)
}

func TestAFailedWakeKeepsMessagesThatWaitForThePen(t *testing.T) {
	ctx := context.Background()
	h, woken := sleepingMember(t, false)
	holdPen(t, h, "designer")
	h.svc.SetCrewPen(&penGate{})
	if _, err := h.svc.QueueUserMessage(ctx, testSession, human("wait for it", "c0")); err != nil {
		t.Fatal(err)
	}
	if err := h.svc.ResumeSession(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	for woken.Load() == 0 {
		time.Sleep(time.Millisecond)
	}
	assertTurnStaysQueued(t, h, "wait for it")
}

func TestAnUnreadablePenKeepsTheQueue(t *testing.T) {
	ctx := context.Background()
	h, woken := sleepingMember(t, true)
	gate := openGate(t, h)
	if _, err := h.svc.QueueUserMessage(ctx, testSession, human("keep me", "c0")); err != nil {
		t.Fatal(err)
	}
	unreadable := errors.New("disk busy")
	gate.err.Store(&unreadable)
	if err := h.svc.ResumeSession(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	for woken.Load() == 0 {
		time.Sleep(time.Millisecond)
	}
	assertTurnStaysQueued(t, h, "keep me")
}

func TestAPauseThatLandsDuringAMoveStopsTheMoveNotTheQueue(t *testing.T) {
	for _, policy := range []domain.SessionInterfaceTransitionPolicy{domain.SessionInterfaceTransitionInterrupt, domain.SessionInterfaceTransitionDrain} {
		t.Run(string(policy), func(t *testing.T) {
			rec := newInterruptRecorder()
			h := newHarnessWithConversation(t, rec)
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			startMemberTurn(t, h, rec)
			relayFromRoom(t, h, "m2", domain.CrewAuthorMember, "held note")
			if err := h.svc.ArmChatHandoff(ctx, testSession, policy); err != nil {
				t.Fatal(err)
			}
			pauseMember(t, h)
			if policy == domain.SessionInterfaceTransitionDrain {
				finishTurn(h, 1, domain.TurnStateInterrupted)
			}
			wantRefusal(t, h.svc.PrepareChatHandoff(ctx, testSession, policy), "CREW_JOB_PAUSED")
			assertTurnStaysQueued(t, h, "held note")
		})
	}
}

func TestABusyMemberWithoutThePenCannotMoveWithMessagesWaiting(t *testing.T) {
	rec := newInterruptRecorder()
	h := newHarnessWithConversation(t, rec)
	startMemberTurn(t, h, rec)
	relayFromRoom(t, h, "m2", domain.CrewAuthorMember, "next")
	h.svc.SetCrewPen(&penGate{})
	wantRefusal(t, h.svc.ArmChatHandoff(context.Background(), testSession, domain.SessionInterfaceTransitionDrain), "CREW_PEN_HELD")
}

func TestAForcedAgentSwitchCannotDropHeldMessages(t *testing.T) {
	for name, tc := range map[string]struct {
		hold func(t *testing.T, h *harness)
		code string
	}{
		"paused":         {func(t *testing.T, h *harness) { seatOnCrewJob(t, h); setCrewPaused(t, h, true) }, "CREW_JOB_PAUSED"},
		"behind the pen": {func(t *testing.T, h *harness) { waitForPen(t, h) }, "CREW_PEN_HELD"},
	} {
		t.Run(name, func(t *testing.T) {
			h, _, _ := newEditHarness(t, false)
			tc.hold(t, h)
			relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "held note")
			_, err := h.svc.SwitchProviderReport(context.Background(), testSession, domain.ProviderSwitchRequest{
				TargetHarness: domain.HarnessClaudeCode, IdempotencyKey: "forced", Force: true,
			})
			wantRefusal(t, err, tc.code)
			assertTurnStaysQueued(t, h, "held note")
		})
	}
}

type withdrawCounter struct {
	*fakeConversation
	withdrawn atomic.Int32
}

func (w *withdrawCounter) WithdrawPendingSteers() func() {
	w.withdrawn.Add(1)
	return func() {}
}

func TestARefusedForcedSwitchLeavesTheRunningTurnAlone(t *testing.T) {
	conv := &withdrawCounter{fakeConversation: newFakeConversation()}
	h := newHarnessWithConversation(t, conv)
	h.conv = conv.fakeConversation
	seatOnCrewJob(t, h)
	setCrewPaused(t, h, true)
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "held note")
	_, err := h.ctrl.BeginForcedBranchHandoff(context.Background())
	wantRefusal(t, err, "CREW_JOB_PAUSED")
	if got := conv.withdrawn.Load(); got != 0 {
		t.Fatalf("a refused switch took back %d messages from the running turn", got)
	}
}

func TestAUsageLimitRetryDoesNotWakeAPausedMember(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	seatOnCrewJob(t, h)
	source := failUsageLimitedTurnBehindQueue(t, h, "queued note")
	if err := h.svc.SetTurnAutoResume(ctx, testSession, source.ID, true); err != nil {
		t.Fatal(err)
	}
	record, _, err := h.st.GetSession(ctx, testSession)
	if err != nil {
		t.Fatal(err)
	}
	asleep := h.now()
	if _, err := h.st.SetSessionHibernated(ctx, testSession, record.Revision, &asleep); err != nil {
		t.Fatal(err)
	}
	var woken atomic.Int32
	h.svc.SetWakeCallback(func(context.Context, domain.SessionID) error {
		woken.Add(1)
		return errors.New("no agent")
	})
	setCrewPaused(t, h, true)
	h.advance(time.Hour)
	_ = h.svc.ResumeUsageLimitedTurns(ctx)
	if woken.Load() != 0 {
		t.Fatal("the retry woke a paused member")
	}
	setCrewPaused(t, h, false)
	h.advance(time.Hour)
	_ = h.svc.ResumeUsageLimitedTurns(ctx)
	if woken.Load() == 0 {
		t.Fatal("the retry must wake the member once the crew resumed")
	}
}

func TestThePenGoesBackWhenNoTurnStarts(t *testing.T) {
	ctx := context.Background()
	h := newHarness(t)
	seatOnCrewJob(t, h)
	gate := openGate(t, h)
	if _, err := h.svc.EditMessage(ctx, testSession, "no-such-turn", human("x", "c1")); err == nil {
		t.Fatal("editing a missing turn succeeded")
	}
	if gate.held.Load() {
		t.Fatal("a refused edit kept the pen")
	}
	h.conv.mu.Lock()
	h.conv.sendErr = errors.New("provider refused")
	h.conv.mu.Unlock()
	if _, err := h.svc.Send(ctx, testSession, human("build it", "c2")); err == nil {
		t.Fatal("send succeeded")
	}
	if gate.held.Load() {
		t.Fatal("a failed send kept the pen")
	}
	h.conv.mu.Lock()
	h.conv.sendErr = nil
	h.conv.mu.Unlock()
	if _, err := h.svc.Send(ctx, testSession, human("build it now", "c3")); err != nil {
		t.Fatal(err)
	}
	if !gate.held.Load() {
		t.Fatal("a running turn does not hold the pen")
	}
}

func TestSteeringAPausedMemberLeavesHeldMessagesWaiting(t *testing.T) {
	recorder := newSteerRecorder()
	h := newHarnessWithConversation(t, recorder)
	seatOnCrewJob(t, h)
	setCrewPaused(t, h, true)
	relayFromRoom(t, h, "held", domain.CrewAuthorMember, "held work")
	if _, err := h.svc.Send(context.Background(), testSession, human("what is left?", "c1")); err != nil {
		t.Fatal(err)
	}
	recorder.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	awaitTurn(t, h, "what is left?", domain.TurnStateRunning)
	if _, err := h.svc.Steer(context.Background(), testSession, human("and the footer?", "c2")); err != nil {
		t.Fatal(err)
	}
	awaitTurn(t, h, "held work", domain.TurnStateQueued)
}

func TestARoomNoticeLeavesTheUsersQueueAlone(t *testing.T) {
	recorder := newSteerRecorder()
	h := newHarnessWithConversation(t, recorder)
	h.conv = recorder.fakeConversation
	seatOnCrewJob(t, h)
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "build it")
	recorder.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	awaitTurn(t, h, "build it", domain.TurnStateRunning)
	if _, err := h.svc.Send(context.Background(), testSession, human("only after you finish", "c1")); err != nil {
		t.Fatal(err)
	}
	notify(t, h, 5)
	assertTurnStaysQueued(t, h, "only after you finish")
}

func TestAMemberBeingStoppedIsNotSentANotice(t *testing.T) {
	for name, stop := range map[string]func(t *testing.T, h *harness){
		"by a pause that already ended": func(t *testing.T, h *harness) { pauseMember(t, h); resumeMember(t, h) },
		"by the user": func(t *testing.T, h *harness) {
			if err := h.svc.Interrupt(context.Background(), testSession); err != nil {
				t.Fatal(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			recorder := newSteerRecorder()
			h := newHarnessWithConversation(t, recorder)
			h.conv = recorder.fakeConversation
			seatOnCrewJob(t, h)
			relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "build it")
			recorder.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
			awaitTurn(t, h, "build it", domain.TurnStateRunning)
			stop(t, h)
			handled, err := h.svc.NotifyBusyCrewMember(context.Background(), testSession, 5)
			if err != nil || handled || len(recorder.steers()) != 0 {
				t.Fatalf("handled = %v, %v with %d steers; the turn that ends would lose the notice", handled, err, len(recorder.steers()))
			}
		})
	}
}

func TestAWaitingCLIMessageTellsTheRoom(t *testing.T) {
	h := newHarness(t)
	gate := waitForPen(t, h)
	sendFromCLI(t, h, "fix the header")
	if gate.asked.Load() != 1 {
		t.Fatalf("the room was told %d times, want once", gate.asked.Load())
	}
}

func TestResumeOfAProvisioningMemberIsNotAFailure(t *testing.T) {
	st, id := openProvisioningStore(t, domain.SessionProvisionProvisioning)
	svc := provisioningService(t, st)
	if _, err := svc.Send(context.Background(), id, human("start here", "c0")); err != nil {
		t.Fatal(err)
	}
	if err := svc.ResumeSession(context.Background(), id); err != nil {
		t.Fatalf("resume = %v", err)
	}
}

func TestASessionOutsideACrewKeepsItsOwnRecords(t *testing.T) {
	ctx := context.Background()
	h := newHarness(t)
	if _, err := h.svc.Send(ctx, testSession, ports.ChatUserMessage{Text: "hi", Origin: domain.MessageOriginHuman}); err != nil {
		t.Fatal(err)
	}
	snapshot, err := h.svc.Snapshot(ctx, testSession)
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Conversation.ObservedModel != nil {
		t.Fatalf("observed model = %+v, want none", snapshot.Conversation.ObservedModel)
	}
	if id := snapshot.Messages[0].ClientMessageID; id != "" {
		t.Fatalf("client message ID = %q, want it left empty", id)
	}
}

func TestTheSameRoomMessageIsAnnouncedOnce(t *testing.T) {
	recorder := newSteerRecorder()
	h := newHarnessWithConversation(t, recorder)
	h.conv = recorder.fakeConversation
	seatOnCrewJob(t, h)
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "build it")
	recorder.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	awaitTurn(t, h, "build it", domain.TurnStateRunning)
	for _, seq := range []int64{5, 5, 6, 6} {
		notify(t, h, seq)
	}
	want := []string{"1 new room message (#6). Run `ao crew room --after 5` to read it."}
	if got := queuedTexts(t, h); !slices.Equal(got, want) || len(recorder.calls) != 1 {
		t.Fatalf("queued = %q after %d steers, want %q after one", got, len(recorder.calls), want)
	}
}

func TestARerouteOutlivesTheControllerThatSawIt(t *testing.T) {
	ctx := context.Background()
	options := func() *claudeDefaultsConversation {
		return &claudeDefaultsConversation{fakeConversation: newFakeConversation(), model: "opus-5-6", effort: "high"}
	}
	conv := options()
	h := newHarnessWithConversation(t, conv)
	h.conv = conv.fakeConversation
	m := reroutingMember{t, h}
	m.turn(1, "one", "opus-5-6", "opus-5-5")
	if err := h.svc.Stop(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	h.advance(time.Second)
	if _, err := startService(t, h, options(), nil).ConfigOptions(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	if got := m.observed().Model; got != "opus-5-5" {
		t.Fatalf("model after a restart = %q, want the reroute", got)
	}
}

type optionsConversation struct {
	*fakeConversation
	options []ports.ChatConfigOption
}

func (c *optionsConversation) ListConfigOptions(context.Context) ([]ports.ChatConfigOption, error) {
	return c.options, nil
}

func (c *optionsConversation) SetConfigOption(context.Context, string, ports.ChatConfigOptionValue) ([]ports.ChatConfigOption, error) {
	return c.options, nil
}

func TestEffortOnlyOptionsKeepTheReportedModel(t *testing.T) {
	conv := &optionsConversation{fakeConversation: newFakeConversation(), options: []ports.ChatConfigOption{
		{ID: "effort", Category: "thought_level", Current: ports.ChatConfigOptionValue{Select: "high"}},
	}}
	h := newHarnessWithConversation(t, conv)
	h.conv = conv.fakeConversation
	m := reroutingMember{t, h}
	m.turn(1, "one", "big", "small")
	m.turn(2, "two", "", "")
	if got := m.observed(); got.Model != "small" || got.Effort != "high" {
		t.Fatalf("observed = %+v, want small at high", got)
	}
}
