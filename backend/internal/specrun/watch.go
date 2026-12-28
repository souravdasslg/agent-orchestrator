package specrun

import (
	"context"
	"encoding/json"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

const nanosPerDollar = 1e9

func dollars(c domain.EstimatedCost) float64 { return float64(c.TotalNanos) / nanosPerDollar }

// Watcher follows one run. Wake says that the log has grown; Live carries signs of life that are not in it.
type Watcher struct {
	Wake <-chan string
	Live <-chan LiveEvent
}

// LiveEvent is a sign of life of a run.
type LiveEvent struct {
	RunID string
	Event json.RawMessage
}

// Watch follows a run until the returned function is called.
func (s *Service) Watch(ctx context.Context, projectID, runID string) (*Watcher, func(), error) {
	if _, err := s.own(ctx, projectID, runID); err != nil {
		return nil, nil, err
	}
	wake, stopWake := s.wakes.Subscribe(func(id string) bool { return id == runID })
	live, stopLive := s.lives.Subscribe(func(e LiveEvent) bool { return e.RunID == runID })
	return &Watcher{Wake: wake, Live: live}, func() { stopWake(); stopLive() }, nil
}

// EventsAfter returns the log after an entry, and the state the run is in.
func (s *Service) EventsAfter(ctx context.Context, runID string, after int64) ([]store.SpecRunEvent, string, error) {
	rec, ok, err := s.store.GetSpecRun(ctx, runID)
	if err != nil {
		return nil, "", err
	}
	if !ok {
		return nil, StateDiscarded, nil
	}
	events, err := s.store.ListSpecRunEvents(ctx, runID, after)
	return events, rec.State, err
}

func (s *Service) listen(conversationID string, r *run, a *agent) {
	if conversationID == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.listeners[conversationID] = listener{r, a}
}

func (s *Service) unlisten(conversationID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.listeners, conversationID)
}
