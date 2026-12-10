// Fork addition (Map): in-memory pub/sub hub for codemap progress and update SSE streams.
// Mirrors internal/notify/hub.go without touching ao.db or change_log.
package codemap

import (
	"sync"
)

const hubSubscriberBuffer = 64

// Event is pushed over GET /api/v1/projects/{id}/codemap/events.
type Event struct {
	Kind          string   `json:"kind"` // "progress", "refreshing", "updated", "error"
	ProjectID     string   `json:"projectId"`
	Checkout      string   `json:"checkout,omitempty"`
	Phase         string   `json:"phase,omitempty"`
	Done          int      `json:"done,omitempty"`
	Total         int      `json:"total,omitempty"`
	ChangedFiles  int      `json:"changedFiles,omitempty"`
	ChangedGroups []string `json:"changedGroups,omitempty"`
	BuiltAt       string   `json:"builtAt,omitempty"`
	Error         string   `json:"error,omitempty"`
}

type hubSub struct {
	projectID string
	ch        chan Event
}

// Hub fans out live codemap build/refresh events to SSE subscribers.
type Hub struct {
	mu     sync.Mutex
	nextID int
	subs   map[int]*hubSub
}

// NewHub constructs an empty codemap event Hub.
func NewHub() *Hub {
	return &Hub{subs: map[int]*hubSub{}}
}

// Subscribe registers a listener for projectID (or all projects when empty).
func (h *Hub) Subscribe(projectID string) (<-chan Event, func()) {
	if h == nil {
		ch := make(chan Event)
		close(ch)
		return ch, func() {}
	}
	ch := make(chan Event, hubSubscriberBuffer)
	h.mu.Lock()
	id := h.nextID
	h.nextID++
	h.subs[id] = &hubSub{projectID: projectID, ch: ch}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		if sub, ok := h.subs[id]; ok {
			delete(h.subs, id)
			close(sub.ch)
		}
		h.mu.Unlock()
	}
}

// Publish sends event to all matching subscribers without blocking.
func (h *Hub) Publish(event Event) {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, sub := range h.subs {
		if sub.projectID != "" && event.ProjectID != "" && sub.projectID != event.ProjectID {
			continue
		}
		select {
		case sub.ch <- event:
		default:
			// Drop oldest queued event so the subscriber observes fresh state.
			select {
			case <-sub.ch:
			default:
			}
			select {
			case sub.ch <- event:
			default:
			}
		}
	}
}
