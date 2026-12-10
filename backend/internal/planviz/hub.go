package planviz

import (
	"sync"
	"time"
)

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
	delayed       map[string]struct{}
	delayedTimer  *time.Timer
}

// NewHub creates a plan event hub with optional subscriber lifecycle callbacks.
func NewHub(onSubscribe, onUnsubscribe func()) *Hub {
	return &Hub{
		subs:          map[uint64]chan Event{},
		onSubscribe:   onSubscribe,
		onUnsubscribe: onUnsubscribe,
	}
}

// Subscribe registers an AO-only subscriber that does not hold external readers alive.
func (h *Hub) Subscribe() (<-chan Event, func()) {
	return h.SubscribeWithExternal(false)
}

// SubscribeWithExternal registers a subscriber. When holdExternal is true (used by
// the Plans page and pop-out), the hub invokes onSubscribe/onUnsubscribe so external
// readers like the Claude Code watcher stay active only while those views are open.
func (h *Hub) SubscribeWithExternal(holdExternal bool) (<-chan Event, func()) {
	ch := make(chan Event, 64)
	h.mu.Lock()
	h.nextID++
	id := h.nextID
	h.subs[id] = ch
	var onSub func()
	if holdExternal {
		onSub = h.onSubscribe
	}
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
			var onUnsub func()
			if holdExternal {
				onUnsub = h.onUnsubscribe
			}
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
	h.broadcastLocked(ev)
}

// NotifyDelayed coalesces planID and broadcasts it after delay. Used as a fallback
// when a plan update happens inside an outer transaction whose commit boundary the
// chat hook cannot observe directly.
func (h *Hub) NotifyDelayed(planID string, delay time.Duration) {
	if h == nil || planID == "" {
		return
	}
	if delay <= 0 {
		h.Notify(planID)
		return
	}
	h.mu.Lock()
	if h.delayed == nil {
		h.delayed = make(map[string]struct{})
	}
	h.delayed[planID] = struct{}{}
	if h.delayedTimer == nil {
		h.delayedTimer = time.AfterFunc(delay, h.flushDelayed)
	}
	h.mu.Unlock()
}

func (h *Hub) flushDelayed() {
	h.mu.Lock()
	pending := h.delayed
	h.delayed = nil
	h.delayedTimer = nil
	for planID := range pending {
		h.broadcastLocked(Event{PlanID: planID})
	}
	h.mu.Unlock()
}

func (h *Hub) broadcastLocked(ev Event) {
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
