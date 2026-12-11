// Package livehub provides a bounded, non-blocking in-memory pub/sub fan-out hub
// for live SSE event streams. Slow subscribers drop their oldest queued event so
// publishers never block.
package livehub

import "sync"

const defaultBuffer = 64

type subscriber[T any] struct {
	match func(T) bool
	ch    chan T
}

// Hub fans out typed events to subscribed listeners without blocking publishers.
type Hub[T any] struct {
	mu     sync.Mutex
	nextID uint64
	buffer int
	subs   map[uint64]*subscriber[T]
}

// New constructs a Hub with the given per-subscriber channel buffer size.
func New[T any](buffer int) *Hub[T] {
	if buffer <= 0 {
		buffer = defaultBuffer
	}
	return &Hub[T]{
		buffer: buffer,
		subs:   make(map[uint64]*subscriber[T]),
	}
}

// Subscribe registers a listener with an optional predicate (nil matches all events)
// and returns the event channel plus an idempotent unsubscribe callback.
func (h *Hub[T]) Subscribe(match func(T) bool) (<-chan T, func()) {
	if h == nil {
		ch := make(chan T)
		close(ch)
		return ch, func() {}
	}
	ch := make(chan T, h.buffer)
	h.mu.Lock()
	h.nextID++
	id := h.nextID
	h.subs[id] = &subscriber[T]{match: match, ch: ch}
	h.mu.Unlock()

	var once sync.Once
	return ch, func() {
		once.Do(func() {
			h.mu.Lock()
			if sub, ok := h.subs[id]; ok {
				delete(h.subs, id)
				close(sub.ch)
			}
			h.mu.Unlock()
		})
	}
}

// Publish delivers event to every matching subscriber without blocking.
func (h *Hub[T]) Publish(event T) {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, sub := range h.subs {
		if sub.match != nil && !sub.match(event) {
			continue
		}
		select {
		case sub.ch <- event:
		default:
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
