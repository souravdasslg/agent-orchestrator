// Fork addition (Map): in-memory pub/sub hub for codemap progress and update SSE streams,
// built on internal/livehub without touching ao.db or change_log.
package codemap

import "github.com/aoagents/agent-orchestrator/backend/internal/livehub"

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

// Hub fans out live codemap build/refresh events to SSE subscribers.
type Hub struct {
	core *livehub.Hub[Event]
}

// NewHub constructs an empty codemap event Hub.
func NewHub() *Hub {
	return &Hub{core: livehub.New[Event](hubSubscriberBuffer)}
}

// Subscribe registers a listener for projectID (or all projects when empty).
func (h *Hub) Subscribe(projectID string) (<-chan Event, func()) {
	if h == nil {
		ch := make(chan Event)
		close(ch)
		return ch, func() {}
	}
	var match func(Event) bool
	if projectID != "" {
		match = func(ev Event) bool {
			return ev.ProjectID == "" || ev.ProjectID == projectID
		}
	}
	return h.core.Subscribe(match)
}

// Publish sends event to all matching subscribers without blocking.
func (h *Hub) Publish(event Event) {
	if h == nil {
		return
	}
	h.core.Publish(event)
}
