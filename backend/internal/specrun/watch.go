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
	Wake chan struct{}
	Live chan json.RawMessage
}

// Watch follows a run until the returned function is called.
func (s *Service) Watch(ctx context.Context, projectID, runID string) (*Watcher, func(), error) {
	if _, err := s.own(ctx, projectID, runID); err != nil {
		return nil, nil, err
	}
	w := &Watcher{Wake: make(chan struct{}, 1), Live: make(chan json.RawMessage, 8)}
	s.mu.Lock()
	if s.watchers[runID] == nil {
		s.watchers[runID] = map[*Watcher]struct{}{}
	}
	s.watchers[runID][w] = struct{}{}
	s.mu.Unlock()
	return w, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		delete(s.watchers[runID], w)
		if len(s.watchers[runID]) == 0 {
			delete(s.watchers, runID)
		}
	}, nil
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

func (s *Service) wake(runID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for w := range s.watchers[runID] {
		select {
		case w.Wake <- struct{}{}:
		default:
		}
	}
}

func (s *Service) tell(runID string, event json.RawMessage) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for w := range s.watchers[runID] {
		select {
		case w.Live <- event:
		default:
		}
	}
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
