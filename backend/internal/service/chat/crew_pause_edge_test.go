package chat_test

import (
	"context"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	chatsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/chat"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

func startMemberTurn(t *testing.T, h *harness, recorder *interruptRecorder) {
	t.Helper()
	seatOnCrewJob(t, h)
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "build it")
	h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	recorder.markActive("provider-turn-1")
	awaitTurn(t, h, "build it", domain.TurnStateRunning)
}

func pauseMember(t *testing.T, h *harness) {
	t.Helper()
	h.advance(time.Second)
	setCrewPaused(t, h, true)
	if _, err := h.svc.PauseSession(context.Background(), testSession); err != nil {
		t.Fatal(err)
	}
}

func resumeMember(t *testing.T, h *harness) {
	t.Helper()
	setCrewPaused(t, h, false)
	if err := h.svc.ResumeSession(context.Background(), testSession); err != nil {
		t.Fatal(err)
	}
}

func TestCrewResumeBeforeTheStoppedTurnSettlesStillSendsHeldMessages(t *testing.T) {
	recorder := newInterruptRecorder()
	h := newHarnessWithConversation(t, recorder)
	startMemberTurn(t, h, recorder)
	relayFromRoom(t, h, "m2", domain.CrewAuthorMember, "held note")
	pauseMember(t, h)
	resumeMember(t, h)
	finishTurn(h, 1, domain.TurnStateInterrupted)
	awaitTurn(t, h, "held note", domain.TurnStateRunning)
}

func TestQuittingTheAppKeepsAPausedCrewsHeldMessages(t *testing.T) {
	recorder := newInterruptRecorder()
	h := newHarnessWithConversation(t, recorder)
	startMemberTurn(t, h, recorder)
	relayFromRoom(t, h, "m2", domain.CrewAuthorMember, "held note")
	pauseMember(t, h)
	if err := h.svc.TerminateAll(context.Background()); err != nil {
		t.Fatal(err)
	}
	assertTurnStaysQueued(t, h, "held note")
}

func TestPausingAfterStopStillCancelsWhatStopCancelled(t *testing.T) {
	recorder := newInterruptRecorder()
	h := newHarnessWithConversation(t, recorder)
	startMemberTurn(t, h, recorder)
	relayFromRoom(t, h, "m2", domain.CrewAuthorMember, "cancelled by stop")
	h.advance(time.Second)
	if err := h.svc.Interrupt(context.Background(), testSession); err != nil {
		t.Fatal(err)
	}
	pauseMember(t, h)
	finishTurn(h, 1, domain.TurnStateInterrupted)
	awaitTurn(t, h, "cancelled by stop", domain.TurnStateInterrupted)
}

func TestForkOfACrewMemberIsNotHeldByTheCrewsPause(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	original, err := h.st.CreateSession(ctx, domain.SessionRecord{ProjectID: testProject, Kind: domain.KindWorker, Harness: domain.HarnessCodex, CreatedAt: h.now(), UpdatedAt: h.now()})
	if err != nil {
		t.Fatal(err)
	}
	if err := h.st.CreateCrewJob(ctx, domain.CrewJob{
		ID: pauseTestJob, ProjectID: testProject, Title: "Pause", InputText: "Pause", Branch: "crew/pause",
		Phase: domain.CrewJobPhaseRunning, CreatedAt: h.now(), UpdatedAt: h.now(),
		Seats: []domain.CrewJobSeat{{MemberID: "builder", SessionID: original.ID, CreatedAt: h.now()}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := h.st.RecordCrewJobSeat(ctx, testSession, "builder", pauseTestJob); err != nil {
		t.Fatal(err)
	}
	setCrewPaused(t, h, true)
	if _, err := h.svc.RelaySessionChatTurn(ctx, testSession, "fork work", "", ports.MessageDeliveryOptions{}); err != nil {
		t.Fatal(err)
	}
	awaitTurn(t, h, "fork work", domain.TurnStateRunning)
}

func TestResumeReportsAMemberItCannotDeliverTo(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	seatOnCrewJob(t, h)
	setCrewPaused(t, h, true)
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "held note")
	if err := h.svc.Stop(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	setCrewPaused(t, h, false)
	if err := h.svc.ResumeSession(ctx, testSession); err == nil {
		t.Fatal("resuming a stopped member with held messages reported success")
	}
}

func TestFailedWakeDuringAPauseFailsOnlyTheUsersMessage(t *testing.T) {
	h, _ := hibernationHarnessWith(t, domain.TurnStateCompleted, func(opts *chatsvc.Options) {
		opts.HibernationEnabled = func() bool { return true }
	})
	ctx := context.Background()
	seatOnCrewJob(t, h)
	h.advance(chatsvc.IdleBeforeHibernate + time.Minute)
	if slept, err := h.svc.HibernateChat(ctx, testSession); err != nil || !slept {
		t.Fatalf("hibernate = %v, %v", slept, err)
	}
	setCrewPaused(t, h, true)
	h.svc.SetWakeCallback(func(context.Context, domain.SessionID) error { return fmt.Errorf("no agent") })
	if _, err := h.svc.QueueUserMessage(ctx, testSession, ports.ChatUserMessage{
		Text: "held note", ClientMessageID: "m0:builder", Origin: domain.MessageOriginAutomation,
	}); err != nil {
		t.Fatal(err)
	}
	h.advance(time.Second)
	relayFromRoom(t, h, "m-user", domain.CrewAuthorUser, "wake up")
	awaitTurn(t, h, "wake up", domain.TurnStateFailed)
	assertTurnStaysQueued(t, h, "held note")
}

func TestObservedModelIgnoresTheDefaultAliasAndFollowsEachReport(t *testing.T) {
	conv := &claudeDefaultsConversation{fakeConversation: newFakeConversation(), model: "default", effort: "high"}
	h := newHarnessWithConversation(t, conv)
	ctx := context.Background()
	observed := func() domain.ObservedModelReport {
		t.Helper()
		c, err := h.st.ConversationForSession(ctx, testSession)
		if err != nil {
			t.Fatal(err)
		}
		report, err := h.st.ConversationObservedModel(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		if report == nil {
			return domain.ObservedModelReport{}
		}
		return *report
	}
	read := func(model, effort string) domain.ObservedModelReport {
		t.Helper()
		conv.model, conv.effort = model, effort
		h.advance(time.Second)
		if _, err := h.svc.ConfigOptions(ctx, testSession); err != nil {
			t.Fatal(err)
		}
		return observed()
	}
	if got := read("default", "high"); got.Model != "" || got.Effort != "high" {
		t.Fatalf("default alias recorded %+v, want only the effort", got)
	}
	if got := read("opus-4.7", "high"); got.Model != "opus-4.7" {
		t.Fatalf("observed = %+v, want opus-4.7", got)
	}
	if got := read("opus-4.7", "default"); got.Effort != "" {
		t.Fatalf("effort = %q after the model stopped reporting one, want none", got.Effort)
	}
}

func TestSendingATurnRecordsTheModelTheProviderReports(t *testing.T) {
	conv := &claudeDefaultsConversation{fakeConversation: newFakeConversation(), model: "opus-4.7", effort: "high"}
	h := newHarnessWithConversation(t, conv)
	ctx := context.Background()
	if _, err := h.svc.Send(ctx, testSession, ports.ChatUserMessage{Text: "go", ClientMessageID: "c1"}); err != nil {
		t.Fatal(err)
	}
	h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool { return slices.Contains(conv.sentTexts(), "go") })
	c, err := h.st.ConversationForSession(ctx, testSession)
	if err != nil {
		t.Fatal(err)
	}
	report, err := h.st.ConversationObservedModel(ctx, c.ID)
	if err != nil || report == nil || report.Model != "opus-4.7" || report.Effort != "high" {
		t.Fatalf("observed = %+v (%v), want opus-4.7 at high", report, err)
	}
}

type reroutingMember struct {
	t *testing.T
	h *harness
}

func (m reroutingMember) observed() domain.ObservedModelReport {
	m.t.Helper()
	ctx := context.Background()
	c, err := m.h.st.ConversationForSession(ctx, testSession)
	if err != nil {
		m.t.Fatal(err)
	}
	report, err := m.h.st.ConversationObservedModel(ctx, c.ID)
	if err != nil {
		m.t.Fatal(err)
	}
	if report == nil {
		return domain.ObservedModelReport{}
	}
	return *report
}

func (m reroutingMember) awaitModel(want string) {
	m.t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for m.observed().Model != want {
		if time.Now().After(deadline) {
			m.t.Fatalf("observed = %q, want %q", m.observed().Model, want)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func (m reroutingMember) turn(n int, text, rerouteFrom, rerouteTo string) {
	m.t.Helper()
	m.h.advance(time.Second)
	if _, err := m.h.svc.Send(context.Background(), testSession, ports.ChatUserMessage{Text: text, ClientMessageID: text}); err != nil {
		m.t.Fatal(err)
	}
	m.h.advance(time.Second)
	if rerouteTo != "" {
		m.h.conv.emit(ports.ChatEvent{
			Kind: ports.ChatEventModelRerouted, ProviderTurnID: fmt.Sprintf("provider-turn-%d", n),
			Reroute: &ports.ChatModelReroute{FromModel: rerouteFrom, ToModel: rerouteTo},
		})
		m.awaitModel(rerouteTo)
	}
	finishTurn(m.h, n, domain.TurnStateCompleted)
	awaitTurn(m.t, m.h, text, domain.TurnStateCompleted)
	m.h.advance(time.Second)
}

func TestReroutedModelLastsUntilTheSelectionChanges(t *testing.T) {
	for _, selected := range []string{"opus-5-6", "default"} {
		t.Run(selected, func(t *testing.T) {
			conv := &claudeDefaultsConversation{fakeConversation: newFakeConversation(), model: selected, effort: "high"}
			h := newHarnessWithConversation(t, conv)
			h.conv = conv.fakeConversation
			m := reroutingMember{t, h}
			m.turn(1, "one", selected, "opus-5-5")
			// The provider names the substitute once, so later turns report only the selection.
			m.turn(2, "two", "", "")
			if got := m.observed(); got.Model != "opus-5-5" || got.Effort != "high" {
				t.Fatalf("observed = %+v on the next turn, want opus-5-5 at high still", got)
			}
			conv.model = "opus-4.7"
			if _, err := h.svc.ConfigOptions(context.Background(), testSession); err != nil {
				t.Fatal(err)
			}
			m.awaitModel("opus-4.7")
		})
	}
}

func TestReroutedModelLastsOneTurnWhenTheProviderReportsEachTurn(t *testing.T) {
	h := newHarness(t)
	m := reroutingMember{t, h}
	m.turn(1, "one", "gpt-big", "gpt-small")
	m.awaitModel("gpt-small")
	m.turn(2, "two", "", "")
	m.awaitModel("")
}

func TestStopDuringAPauseCancelsOnlyWhatTheUserAsked(t *testing.T) {
	recorder := newInterruptRecorder()
	h := newHarnessWithConversation(t, recorder)
	ctx := context.Background()
	seatOnCrewJob(t, h)
	setCrewPaused(t, h, true)
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "held note")
	h.advance(time.Second)
	ask := func(text string) {
		t.Helper()
		if _, err := h.svc.Send(ctx, testSession, ports.ChatUserMessage{Text: text, Origin: domain.MessageOriginHuman}); err != nil {
			t.Fatal(err)
		}
	}
	ask("question")
	h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	recorder.markActive("provider-turn-1")
	awaitTurn(t, h, "question", domain.TurnStateRunning)
	ask("follow-up")
	h.advance(time.Second)
	if err := h.svc.Interrupt(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	finishTurn(h, 1, domain.TurnStateInterrupted)
	h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool { return !slices.Contains(queuedTexts(t, h), "follow-up") })
	if got := queuedTexts(t, h); !slices.Equal(got, []string{"held note"}) {
		t.Fatalf("queued = %q, want the held note kept", got)
	}
	if got := h.conv.sentTexts(); !slices.Equal(got, []string{"question"}) {
		t.Fatalf("provider received %q", got)
	}
}

func TestAMessageSentAfterStopDuringAPauseIsAnswered(t *testing.T) {
	recorder := newInterruptRecorder()
	h := newHarnessWithConversation(t, recorder)
	ctx := context.Background()
	seatOnCrewJob(t, h)
	setCrewPaused(t, h, true)
	ask := func(text string) {
		t.Helper()
		h.advance(time.Second)
		if _, err := h.svc.Send(ctx, testSession, ports.ChatUserMessage{Text: text, Origin: domain.MessageOriginHuman}); err != nil {
			t.Fatal(err)
		}
	}
	ask("question")
	h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	recorder.markActive("provider-turn-1")
	awaitTurn(t, h, "question", domain.TurnStateRunning)
	h.advance(time.Second)
	if err := h.svc.Interrupt(ctx, testSession); err != nil {
		t.Fatal(err)
	}
	ask("do this instead")
	finishTurn(h, 1, domain.TurnStateInterrupted)
	awaitProviderGot(t, h.conv, "question", "do this instead")
}

func TestPausedMemberAnswersTheUsersCommandLineMessage(t *testing.T) {
	h := newHarness(t)
	seatOnCrewJob(t, h)
	setCrewPaused(t, h, true)
	if _, err := h.svc.RelaySessionChatTurn(context.Background(), testSession, "status?", "", ports.MessageDeliveryOptions{AuthoredByUser: true}); err != nil {
		t.Fatal(err)
	}
	awaitTurn(t, h, "status?", domain.TurnStateRunning)
}

func TestPausedMemberWithHeldMessagesMayHibernate(t *testing.T) {
	h, _ := hibernationHarnessWith(t, domain.TurnStateCompleted, func(opts *chatsvc.Options) {
		opts.HibernationEnabled = func() bool { return true }
	})
	seatOnCrewJob(t, h)
	setCrewPaused(t, h, true)
	relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "held note")
	h.advance(chatsvc.IdleBeforeHibernate + time.Minute)
	if slept, err := h.svc.HibernateChat(context.Background(), testSession); err != nil || !slept {
		t.Fatalf("hibernate = %v, %v", slept, err)
	}
	assertTurnStaysQueued(t, h, "held note")
}

func TestMovingAPausedMembersChatIsRefusedWhileMessagesWait(t *testing.T) {
	ctx := context.Background()
	for _, policy := range []domain.SessionInterfaceTransitionPolicy{domain.SessionInterfaceTransitionDrain, domain.SessionInterfaceTransitionInterrupt} {
		t.Run(string(policy), func(t *testing.T) {
			h := newHarness(t)
			seatOnCrewJob(t, h)
			setCrewPaused(t, h, true)
			relayFromRoom(t, h, "m1", domain.CrewAuthorMember, "held note")
			wantRefusal(t, h.svc.ArmChatHandoff(ctx, testSession, policy), "CREW_JOB_PAUSED")
			assertTurnStaysQueued(t, h, "held note")
			setCrewPaused(t, h, false)
			if err := h.svc.ArmChatHandoff(ctx, testSession, policy); err != nil {
				t.Fatalf("moving after the resume = %v", err)
			}
		})
	}
}

func TestUsageLimitRetryWaitsForTheCrewToResume(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	seatOnCrewJob(t, h)
	source := failUsageLimitedTurnBehindQueue(t, h, "queued note")
	if err := h.svc.SetTurnAutoResume(ctx, testSession, source.ID, true); err != nil {
		t.Fatal(err)
	}
	setCrewPaused(t, h, true)
	h.advance(time.Minute)
	if err := h.svc.ResumeUsageLimitedTurns(ctx); err != nil {
		t.Fatal(err)
	}
	if got := h.conv.sentTexts(); len(got) != 1 {
		t.Fatalf("provider received %v while the crew was paused", got)
	}
	setCrewPaused(t, h, false)
	h.advance(time.Hour)
	if err := h.svc.ResumeUsageLimitedTurns(ctx); err != nil {
		t.Fatal(err)
	}
	if got := h.conv.sentTexts(); len(got) != 2 || got[1] != "finish this task" {
		t.Fatalf("provider received %v after the resume, want the retry", got)
	}
}
