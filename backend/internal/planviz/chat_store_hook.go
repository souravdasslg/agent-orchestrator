package planviz

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

type deferredNoticesKey struct{}

type deferredNotices struct {
	mu      sync.Mutex
	seen    map[string]struct{}
	planIDs []string
}

func (d *deferredNotices) add(planID string) {
	if d == nil || planID == "" {
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.seen == nil {
		d.seen = make(map[string]struct{})
	}
	if _, exists := d.seen[planID]; exists {
		return
	}
	d.seen[planID] = struct{}{}
	d.planIDs = append(d.planIDs, planID)
}

func (d *deferredNotices) drain() []string {
	if d == nil {
		return nil
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	out := d.planIDs
	d.planIDs = nil
	d.seen = nil
	return out
}

func deferredNoticesFromContext(ctx context.Context) *deferredNotices {
	d, _ := ctx.Value(deferredNoticesKey{}).(*deferredNotices)
	return d
}

// ChatStoreHook wraps the SQLite store passed to service/chat. Embedding *store.Store
// preserves every optional interface that service/chat type-asserts while intercepting
// SetTurnPlan and projection boundaries so plan revisions join the projection transaction
// and change notices emit only after the transaction commits.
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

// ProjectProviderEvent runs the underlying provider-event projection and flushes any
// plan-change notices recorded during project only after the SQLite transaction commits.
func (h *ChatStoreHook) ProjectProviderEvent(
	ctx context.Context,
	conversationID string,
	session domain.SessionID,
	generation, providerEventID, method, payloadJSON string,
	now time.Time,
	project func(context.Context) error,
) (bool, error) {
	return h.withPostCommitNotices(ctx, func(wrappedCtx context.Context) (bool, error) {
		return h.Store.ProjectProviderEvent(
			wrappedCtx, conversationID, session, generation,
			providerEventID, method, payloadJSON, now, project,
		)
	})
}

// ProjectReviewProviderEvent runs the underlying review provider-event projection and
// flushes any plan-change notices recorded during project only after commit.
func (h *ChatStoreHook) ProjectReviewProviderEvent(
	ctx context.Context,
	conversationID string,
	session domain.SessionID,
	reviewID, generation, providerEventID, method, payloadJSON string,
	now time.Time,
	project func(context.Context) error,
) (bool, error) {
	return h.withPostCommitNotices(ctx, func(wrappedCtx context.Context) (bool, error) {
		return h.Store.ProjectReviewProviderEvent(
			wrappedCtx, conversationID, session, reviewID, generation,
			providerEventID, method, payloadJSON, now, project,
		)
	})
}

func (h *ChatStoreHook) withPostCommitNotices(
	ctx context.Context,
	run func(context.Context) (bool, error),
) (bool, error) {
	if deferredNoticesFromContext(ctx) != nil {
		return run(ctx)
	}
	nestedInOuterTx := store.InProjectionTx(ctx)
	collector := &deferredNotices{}
	projected, err := run(context.WithValue(ctx, deferredNoticesKey{}, collector))
	if err != nil || !projected || h.recorder == nil {
		return projected, err
	}
	for _, planID := range collector.drain() {
		if nestedInOuterTx {
			h.recorder.NotifyDeferred(planID)
		} else {
			h.recorder.Notify(planID)
		}
	}
	return projected, nil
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
		planID, recorded, recErr := h.recorder.RecordSessionPlanPending(ctx, conversationID, providerTurnID, plan)
		if recErr != nil {
			h.log.Warn("planviz: record session plan revision failed",
				"conversationId", conversationID,
				"providerTurnId", providerTurnID,
				"err", recErr,
			)
		} else if recorded && planID != "" {
			if collector := deferredNoticesFromContext(ctx); collector != nil {
				collector.add(planID)
			} else if store.InProjectionTx(ctx) {
				h.recorder.NotifyDeferred(planID)
			} else {
				h.recorder.Notify(planID)
			}
		}
	}
	return found, nil
}
