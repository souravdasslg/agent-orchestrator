package planviz

import "sync"

// Event is pushed over GET /api/v1/plans/events whenever a plan changes.
type Event struct {
	PlanID string `json:"planId"`
}

// Hub fans out plan change events to live SSE subscribers without blocking writers.
type Hub struct {
	mu            sync.Mutex
	nextID        uint64
	subs          map[uint64]chan Event
	onSubscribe   func()
	onUnsubscribe func()
}

// NewHub creates a plan event hub with optional subscriber lifecycle callbacks.
func NewHub(onSubscribe, onUnsubscribe func()) *Hub {
	return &Hub{
		subs:          map[uint64]chan Event{},
		onSubscribe:   onSubscribe,
		onUnsubscribe: onUnsubscribe,
	}
}

// Subscribe registers a subscriber and returns its event channel and an idempotent unsubscribe function.
func (h *Hub) Subscribe() (<-chan Event, func()) {
	ch := make(chan Event, 64)
	h.mu.Lock()
	h.nextID++
	id := h.nextID
	h.subs[id] = ch
	onSub := h.onSubscribe
	h.mu.Unlock()

	if onSub != nil {
		onSub()
	}

	var once sync.Once
	return ch, func() {
		once.Do(func() {
			h.mu.Lock()
			if c, ok := h.subs[id]; ok {
				delete(h.subs, id)
				close(c)
			}
			onUnsub := h.onUnsubscribe
			h.mu.Unlock()
			if onUnsub != nil {
				onUnsub()
			}
		})
	}
}

// Notify broadcasts planID to all connected subscribers. Slow subscribers drop the oldest
// queued event so writers never block.
func (h *Hub) Notify(planID string) {
	if h == nil || planID == "" {
		return
	}
	ev := Event{PlanID: planID}
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, ch := range h.subs {
		select {
		case ch <- ev:
		default:
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- ev:
			default:
			}
		}
	}
}
