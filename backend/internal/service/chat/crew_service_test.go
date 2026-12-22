package chat_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// withRealCrew seats the harness's session as Builder behind Designer, who has the pen.
func withRealCrew(t *testing.T, h *harness) (crew *crewsvc.Service, designer domain.SessionID) {
	t.Helper()
	ctx := context.Background()
	seatOnCrewJob(t, h)
	rec, err := h.st.CreateSession(ctx, domain.SessionRecord{
		ProjectID: testProject, Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode, Mode: domain.SessionModeChat,
		Activity: domain.Activity{State: domain.ActivityIdle, LastActivityAt: h.now()}, CreatedAt: h.now(), UpdatedAt: h.now(),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := h.st.UpsertCrewJobSeat(ctx, domain.CrewJobSeat{JobID: pauseTestJob, MemberID: "designer", SessionID: rec.ID, Position: 1, CreatedAt: h.now()}); err != nil {
		t.Fatal(err)
	}
	if err := h.st.RecordCrewJobSeat(ctx, rec.ID, "designer", pauseTestJob); err != nil {
		t.Fatal(err)
	}
	holdPen(t, h, "designer")
	crew = crewsvc.New(h.st, nil, crewsvc.WithRelay(h.svc), crewsvc.WithSessionPauser(h.svc), crewsvc.WithBusyRoomNotifier(h.svc), crewsvc.WithClock(h.now))
	h.svc.SetCrewPen(crew)
	return crew, rec.ID
}

// inTime fails instead of hanging when the crew and the chat wait for each other.
func inTime(t *testing.T, what string, step func() error) {
	t.Helper()
	done := make(chan error, 1)
	go func() { done <- step() }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("%s: %v", what, err)
		}
	case <-time.After(10 * time.Second):
		t.Fatalf("%s hangs", what)
	}
}

func crewPen(t *testing.T, h *harness) string {
	t.Helper()
	job, _, err := h.st.GetCrewJob(context.Background(), pauseTestJob)
	if err != nil {
		t.Fatal(err)
	}
	return job.Pen
}

func awaitSentText(t *testing.T, h *harness, text string) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); !strings.Contains(strings.Join(h.conv.sentTexts(), "\n"), text); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("provider received %q, want %q", h.conv.sentTexts(), text)
		}
	}
}

func TestTheRealCrewPassesThePenToAChatThatWaitsForIt(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	crew, designer := withRealCrew(t, h)
	inTime(t, "sending without the pen", func() error {
		_, err := h.svc.Send(ctx, testSession, human("fix the footer", "c1"))
		return err
	})
	assertTurnStaysQueued(t, h, "fix the footer")
	room, err := h.st.ListCrewMessagesAfter(ctx, pauseTestJob, 0)
	if err != nil || len(room) != 1 || room[0].Text != "@Builder will answer once @Designer hands over the pen." {
		t.Fatalf("room = %+v, %v", room, err)
	}

	inTime(t, "Designer finishing", func() error {
		_, err := crew.FinishJob(ctx, testProject, pauseTestJob, designer, "")
		return err
	})
	awaitSentText(t, h, "fix the footer")
	if pen := crewPen(t, h); pen != "builder" {
		t.Fatalf("pen = %q, want builder", pen)
	}
}

func TestTheRealCrewPausesAndResumesAChatWithThePen(t *testing.T) {
	t.Run("after the turn settled", func(t *testing.T) { pauseAndResume(t, false) })
	t.Run("before the turn settled", func(t *testing.T) { pauseAndResume(t, true) })
}

func pauseAndResume(t *testing.T, resumeFirst bool) {
	t.Helper()
	recorder := newInterruptRecorder()
	h := newHarnessWithConversation(t, recorder)
	h.conv = recorder.fakeConversation
	ctx := context.Background()
	crew, _ := withRealCrew(t, h)
	holdPen(t, h, "builder")
	post := func(text string) {
		t.Helper()
		inTime(t, "posting "+text, func() error {
			_, err := crew.PostMessage(ctx, testProject, pauseTestJob, crewsvc.PostInput{Text: text})
			return err
		})
	}
	post("@Builder build it")
	awaitSentText(t, h, "build it")
	h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	recorder.markActive("provider-turn-1")

	h.advance(time.Second)
	inTime(t, "pausing", func() error {
		_, err := crew.PauseJob(ctx, testProject, pauseTestJob)
		return err
	})
	settle := func() {
		finishTurn(h, 1, domain.TurnStateInterrupted)
		awaitTurn(t, h, h.conv.sentTexts()[0], domain.TurnStateInterrupted)
	}
	if !resumeFirst {
		settle()
	}
	if recorder.attemptCount() != 1 {
		t.Fatalf("interrupts = %d, want 1", recorder.attemptCount())
	}
	sent := len(h.conv.sentTexts())
	h.advance(time.Second)
	inTime(t, "resuming", func() error {
		_, err := crew.ResumeJob(ctx, testProject, pauseTestJob)
		return err
	})
	if resumeFirst {
		settle()
	}
	awaitSentText(t, h, "resumed the crew job")
	if got := len(h.conv.sentTexts()) - sent; got != 1 {
		t.Fatalf("Builder was woken %d times, want 1: %q", got, h.conv.sentTexts()[sent:])
	}
}

func TestAHandoffReachesALiveChat(t *testing.T) {
	for name, byHolder := range map[string]bool{"by the user": false, "by the holder": true} {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t)
			crew, designer := withRealCrew(t, h)
			input := crewsvc.HandoffInput{ToMemberID: "builder", Note: "your turn"}
			if byHolder {
				input.CallerSession = designer
			}
			inTime(t, "handing over", func() error {
				_, err := crew.Handoff(context.Background(), testProject, pauseTestJob, input)
				return err
			})
			awaitSentText(t, h, "your turn")
			if pen := crewPen(t, h); pen != "builder" {
				t.Fatalf("pen = %q, want builder", pen)
			}
		})
	}
}

func TestAnEditedMessageTakesThePen(t *testing.T) {
	ctx := context.Background()
	h, _, _ := newEditHarness(t, true)
	crew, designer := withRealCrew(t, h)
	holdPen(t, h, "builder")
	first := completeTurn(t, h, "build it", "provider-turn-1")
	h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool { return len(s.Messages) == 2 })
	inTime(t, "finishing", func() error {
		_, err := crew.FinishJob(ctx, testProject, pauseTestJob, testSession, "")
		return err
	})
	if _, err := h.svc.EditMessage(ctx, testSession, first, human("build it well", "c1")); err != nil {
		t.Fatal(err)
	}
	if pen := crewPen(t, h); pen != "builder" {
		t.Fatalf("pen = %q while Builder runs the edited turn", pen)
	}
	if allowed, _, err := crew.TakePen(ctx, designer); err != nil || allowed {
		t.Fatalf("Designer may start = %v, %v; two writers would edit at once", allowed, err)
	}
}

func TestAPostToAMemberWhoseChatIsMovingIsReportedAsUndelivered(t *testing.T) {
	recorder := newSteerRecorder()
	h := newHarnessWithConversation(t, recorder)
	h.conv = recorder.fakeConversation
	ctx := context.Background()
	crew, _ := withRealCrew(t, h)
	holdPen(t, h, "builder")
	post := func(text string) {
		t.Helper()
		inTime(t, "posting", func() error {
			_, err := crew.PostMessage(ctx, testProject, pauseTestJob, crewsvc.PostInput{Text: text})
			return err
		})
	}
	post("@Builder build it")
	recorder.emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	awaitTurn(t, h, h.conv.sentTexts()[0], domain.TurnStateRunning)
	if err := h.svc.ArmChatHandoff(ctx, testSession, domain.SessionInterfaceTransitionDrain); err != nil {
		t.Fatal(err)
	}
	post("@Builder also fix the footer")
	room, err := h.st.ListCrewMessagesAfter(ctx, pauseTestJob, 0)
	if err != nil {
		t.Fatal(err)
	}
	if last := room[len(room)-1].Text; !strings.Contains(last, "Could not deliver") {
		t.Fatalf("the room says %q about a message the chat does not have", last)
	}
}
