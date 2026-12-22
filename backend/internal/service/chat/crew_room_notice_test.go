package chat_test

import (
	"context"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

func queuedTexts(t *testing.T, h *harness) []string {
	t.Helper()
	conv, err := h.st.ConversationForSession(context.Background(), testSession)
	if err != nil {
		t.Fatal(err)
	}
	batch, err := h.st.ListQueuedBatch(context.Background(), conv.ID, 0)
	if err != nil && !strings.Contains(err.Error(), domain.ErrNoQueuedTurn.Error()) {
		t.Fatal(err)
	}
	var texts []string
	for _, turn := range batch {
		texts = append(texts, turn.Text)
	}
	return texts
}

func notify(t *testing.T, h *harness, seqs ...int64) {
	t.Helper()
	for _, seq := range seqs {
		if handled, err := h.svc.NotifyBusyCrewMember(context.Background(), testSession, seq); err != nil || !handled {
			t.Fatalf("notice for #%d = (%v, %v), want handled", seq, handled, err)
		}
	}
}

func startBusyMember(t *testing.T, h *harness, emit func(...ports.ChatEvent)) {
	t.Helper()
	seatOnCrewJob(t, h)
	relayFromRoom(t, h, "m0", domain.CrewAuthorMember, "long running turn")
	emit(ports.ChatEvent{Kind: ports.ChatEventTurnStarted, ProviderTurnID: "provider-turn-1"})
	awaitTurn(t, h, "long running turn", domain.TurnStateRunning)
}

func TestBusyMemberGetsOneQueuedNoticeCoveringEveryMessage(t *testing.T) {
	h := newHarness(t)
	startBusyMember(t, h, h.conv.emit)
	notify(t, h, 2, 3, 5, 4)
	want := []string{"4 new room messages (#2–#5). Run `ao crew room --after 1` to read them."}
	if got := queuedTexts(t, h); !slices.Equal(got, want) {
		t.Fatalf("queued = %q, want %q", got, want)
	}
}

func TestConcurrentMessagesToABusyMemberShareOneExactNotice(t *testing.T) {
	h := newHarness(t)
	startBusyMember(t, h, h.conv.emit)
	var wg sync.WaitGroup
	for seq := int64(2); seq < 14; seq++ {
		wg.Go(func() {
			if handled, err := h.svc.NotifyBusyCrewMember(context.Background(), testSession, seq); err != nil || !handled {
				t.Errorf("notice for #%d = (%v, %v), want handled", seq, handled, err)
			}
		})
	}
	wg.Wait()
	want := []string{"12 new room messages (#2–#13). Run `ao crew room --after 1` to read them."}
	if got := queuedTexts(t, h); !slices.Equal(got, want) {
		t.Fatalf("queued = %q, want %q", got, want)
	}
}

func TestSteerableBusyMemberIsSteeredOnceThenQueuesTheRest(t *testing.T) {
	recorder := newSteerRecorder()
	h := newHarnessWithConversation(t, recorder)
	startBusyMember(t, h, recorder.emit)
	notify(t, h, 2)
	if got := queuedTexts(t, h); len(got) != 0 {
		t.Fatalf("queued %q after a steer, want nothing", got)
	}
	notify(t, h, 3, 4)
	want := []string{"2 new room messages (#3–#4). Run `ao crew room --after 2` to read them."}
	if got := queuedTexts(t, h); !slices.Equal(got, want) {
		t.Fatalf("queued = %q, want %q", got, want)
	}
}

func TestRefusedSteerQueuesTheNotice(t *testing.T) {
	recorder := newSteerRecorder()
	recorder.err = ports.ErrChatTurnNotSteerable
	h := newHarnessWithConversation(t, recorder)
	startBusyMember(t, h, recorder.emit)
	notify(t, h, 2)
	if got := queuedTexts(t, h); len(got) != 1 || !strings.Contains(got[0], "#2") {
		t.Fatalf("queued = %q, want the refused notice", got)
	}
}

func TestIdleOrPausedMemberIsNotSentANotice(t *testing.T) {
	ctx := context.Background()
	h := newHarness(t)
	if handled, err := h.svc.NotifyBusyCrewMember(ctx, testSession, 2); err != nil || handled {
		t.Fatalf("idle member = (%v, %v), want unhandled", handled, err)
	}
	startBusyMember(t, h, h.conv.emit)
	setCrewPaused(t, h, true)
	if handled, err := h.svc.NotifyBusyCrewMember(ctx, testSession, 2); err != nil || handled {
		t.Fatalf("paused member = (%v, %v), want unhandled", handled, err)
	}
}
