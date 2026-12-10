// Fork addition (Plans): verifies ChatStoreHook inside real chat provider-event projections.
package chat_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	chatsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/chat"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

func TestPlanvizPlanUpdateThroughRealChatProjection(t *testing.T) {
	hub := planviz.NewHub(nil, nil)
	events, unsub := hub.Subscribe()
	defer unsub()

	var rec *planviz.Recorder
	h := newHarnessWithConversationAndStore(t, nil, func(st *store.Store) chatsvc.Store {
		rec = planviz.NewRecorder(st, hub)
		return planviz.WrapChatStore(st, rec, nil)
	})

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if _, err := h.svc.Send(ctx, testSession, ports.ChatUserMessage{
		Text:   "run the migration",
		Origin: domain.MessageOriginHuman,
	}); err != nil {
		t.Fatalf("Send: %v", err)
	}

	first := domain.ConversationPlan{Steps: []domain.ConversationPlanStep{
		{Text: "Inspect schema", Status: domain.PlanStepInProgress},
		{Text: "Run backfill", Status: domain.PlanStepPending},
	}}
	second := domain.ConversationPlan{Steps: []domain.ConversationPlanStep{
		{Text: "Inspect schema", Status: domain.PlanStepCompleted},
		{Text: "Run backfill", Status: domain.PlanStepInProgress},
	}}

	h.conv.emit(
		ports.ChatEvent{
			Kind:           ports.ChatEventPlanUpdated,
			ProviderTurnID: "provider-turn-1",
			Plan:           &first,
			Summary:        "Plan 0/2",
		},
		ports.ChatEvent{
			Kind:           ports.ChatEventPlanUpdated,
			ProviderTurnID: "provider-turn-1",
			Plan:           &second,
			Summary:        "Plan 1/2",
		},
	)

	snapshot := h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool {
		for _, turn := range s.Turns {
			if turn.Plan != nil && len(turn.Plan.Steps) == 2 &&
				turn.Plan.Steps[0].Status == domain.PlanStepCompleted {
				return true
			}
		}
		return false
	})

	revs, err := h.st.ListPlanvizRevisions(ctx, snapshot.Conversation.ID, "provider-turn-1")
	if err != nil {
		t.Fatalf("ListPlanvizRevisions: %v", err)
	}
	if len(revs) != 2 {
		t.Fatalf("revisions = %d, want 2", len(revs))
	}

	wantPlanID := planviz.SessionPlanID(testSession)
	select {
	case ev := <-events:
		if ev.PlanID != wantPlanID {
			t.Fatalf("event planId = %q, want %q", ev.PlanID, wantPlanID)
		}
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for plan change event for %s", wantPlanID)
	}
}

func TestPlanvizRolledBackProjectionLeavesNoRevision(t *testing.T) {
	hub := planviz.NewHub(nil, nil)
	events, unsub := hub.Subscribe()
	defer unsub()

	var hook *planviz.ChatStoreHook
	h := newHarnessWithConversationAndStore(t, nil, func(st *store.Store) chatsvc.Store {
		rec := planviz.NewRecorder(st, hub)
		hook = planviz.WrapChatStore(st, rec, nil)
		return hook
	})

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if _, err := h.svc.Send(ctx, testSession, ports.ChatUserMessage{
		Text:   "rollback test",
		Origin: domain.MessageOriginHuman,
	}); err != nil {
		t.Fatalf("Send: %v", err)
	}

	snapshot := h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool {
		for _, turn := range s.Turns {
			if turn.ProviderTurnID == "provider-turn-1" {
				return true
			}
		}
		return false
	})

	sess, found, err := h.st.GetSession(ctx, testSession)
	if err != nil || !found {
		t.Fatalf("GetSession: found=%v err=%v", found, err)
	}

	rollbackErr := errors.New("abort projection after SetTurnPlan")
	_, err = hook.ProjectProviderEvent(
		ctx,
		snapshot.Conversation.ID,
		testSession,
		sess.Metadata.ControllerGeneration,
		"ev-rollback-plan",
		"plan/updated",
		`{}`,
		time.Now().UTC(),
		func(txCtx context.Context) error {
			found, setErr := hook.SetTurnPlan(txCtx, snapshot.Conversation.ID, "provider-turn-1", domain.ConversationPlan{
				Steps: []domain.ConversationPlanStep{
					{Text: "Rolled back step", Status: domain.PlanStepInProgress},
				},
			})
			if setErr != nil {
				return setErr
			}
			if !found {
				return errors.New("expected turn to be found")
			}
			return rollbackErr
		},
	)
	if !errors.Is(err, rollbackErr) {
		t.Fatalf("ProjectProviderEvent err = %v, want %v", err, rollbackErr)
	}

	revs, err := h.st.ListPlanvizRevisions(ctx, snapshot.Conversation.ID, "provider-turn-1")
	if err != nil {
		t.Fatalf("ListPlanvizRevisions: %v", err)
	}
	if len(revs) != 0 {
		t.Fatalf("revisions after rollback = %d, want 0", len(revs))
	}

	select {
	case ev := <-events:
		t.Fatalf("unexpected event %+v after rolled-back projection", ev)
	case <-time.After(100 * time.Millisecond):
	}
}
