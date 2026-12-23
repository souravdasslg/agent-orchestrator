package specrun

import (
	"context"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
)

// ChatStore passes everything on to the chat store and lets a run see what its agents write and read.
// Embedding keeps every optional interface the chat service asks for.
type ChatStore struct {
	*planviz.ChatStoreHook
	runs *Service
}

// WrapChatStore lets runs follow the conversations of their agents.
func WrapChatStore(inner *planviz.ChatStoreHook, runs *Service) *ChatStore {
	return &ChatStore{ChatStoreHook: inner, runs: runs}
}

// AppendAssistantDelta implements the chat service's Store.
func (c *ChatStore) AppendAssistantDelta(ctx context.Context, conversationID, providerItemID, providerTurnID, delta, messageID string, now time.Time) error {
	err := c.ChatStoreHook.AppendAssistantDelta(ctx, conversationID, providerItemID, providerTurnID, delta, messageID, now)
	if err == nil {
		c.runs.heard(conversationID, func(r *run, a *agent) { r.sawText(a, providerItemID, delta, false) })
	}
	return err
}

// SettleAssistantMessage implements the chat service's Store.
func (c *ChatStore) SettleAssistantMessage(ctx context.Context, conversationID, providerItemID, providerTurnID, text, messageID string, now time.Time) error {
	err := c.ChatStoreHook.SettleAssistantMessage(ctx, conversationID, providerItemID, providerTurnID, text, messageID, now)
	if err == nil {
		c.runs.heard(conversationID, func(r *run, a *agent) { r.sawText(a, providerItemID, text, true) })
	}
	return err
}

// UpsertActivity implements the chat service's Store.
func (c *ChatStore) UpsertActivity(ctx context.Context, conversationID, providerTurnID string, activity domain.ConversationActivity, now time.Time) error {
	err := c.ChatStoreHook.UpsertActivity(ctx, conversationID, providerTurnID, activity, now)
	if err == nil {
		c.runs.heard(conversationID, func(r *run, a *agent) { r.sawActivity(a, activity) })
	}
	return err
}

// AppendActivityStreamedText implements the chat service's Store.
func (c *ChatStore) AppendActivityStreamedText(ctx context.Context, conversationID, providerItemID, delta string, now time.Time) (bool, error) {
	ok, err := c.ChatStoreHook.AppendActivityStreamedText(ctx, conversationID, providerItemID, delta, now)
	c.runs.heard(conversationID, func(r *run, a *agent) { a.signAt = r.svc.now() })
	return ok, err
}

// heard hands something an agent did to its run, without making the chat wait for it.
func (s *Service) heard(conversationID string, fn func(*run, *agent)) {
	s.mu.Lock()
	l, ok := s.listeners[conversationID]
	s.mu.Unlock()
	if ok {
		l.run.later(func() { fn(l.run, l.agent) })
	}
}

func (r *run) sawActivity(a *agent, activity domain.ConversationActivity) {
	a.signAt = r.svc.now()
	for _, read := range readsOf(activity, a.root) {
		key := activity.ProviderItemID + " " + read.path
		switch {
		case activity.Status == domain.ActivityStatusRunning || activity.Status == domain.ActivityStatusPending:
			if a.opened[key] || read.failed {
				continue
			}
			a.opened[key] = true
			r.sawRead(a, read)
		case a.finished[key]:
		default:
			a.finished[key] = true
			r.sawRead(a, read)
		}
	}
}
