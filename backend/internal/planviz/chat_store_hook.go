package planviz

import (
	"context"
	"log/slog"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// ChatStoreHook wraps the SQLite store passed to service/chat. Embedding *store.Store
// preserves every optional interface that service/chat type-asserts while intercepting
// SetTurnPlan after it succeeds.
type ChatStoreHook struct {
	*store.Store
	recorder *Recorder
	log      *slog.Logger
}

// WrapChatStore returns a store decorator that records plan revisions whenever
// SetTurnPlan persists a plan for a known turn.
func WrapChatStore(inner *store.Store, recorder *Recorder, log *slog.Logger) *ChatStoreHook {
	if log == nil {
		log = slog.Default()
	}
	return &ChatStoreHook{
		Store:    inner,
		recorder: recorder,
		log:      log,
	}
}

// SetTurnPlan forwards to the underlying store and records a plan revision on success.
// A recorder failure is logged and never fails the chat write path.
func (h *ChatStoreHook) SetTurnPlan(
	ctx context.Context,
	conversationID, providerTurnID string,
	plan domain.ConversationPlan,
) (bool, error) {
	found, err := h.Store.SetTurnPlan(ctx, conversationID, providerTurnID, plan)
	if err != nil || !found {
		return found, err
	}
	if h.recorder != nil {
		if _, recErr := h.recorder.RecordSessionPlan(ctx, conversationID, providerTurnID, plan); recErr != nil {
			h.log.Warn("planviz: record session plan revision failed",
				"conversationId", conversationID,
				"providerTurnId", providerTurnID,
				"err", recErr,
			)
		}
	}
	return found, nil
}
