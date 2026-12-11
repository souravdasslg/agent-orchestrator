package livehub

import "testing"

func TestHubPublishFilterDropOldestAndUnsubscribe(t *testing.T) {
	h := New[int](2)
	allCh, unsubAll := h.Subscribe(nil)
	evenCh, unsubEven := h.Subscribe(func(v int) bool { return v%2 == 0 })

	h.Publish(1)
	h.Publish(2)
	h.Publish(3) // drops oldest (1) on buffer=2 allCh

	if got := <-allCh; got != 2 {
		t.Fatalf("allCh first = %d, want 2", got)
	}
	if got := <-allCh; got != 3 {
		t.Fatalf("allCh second = %d, want 3", got)
	}
	if got := <-evenCh; got != 2 {
		t.Fatalf("evenCh first = %d, want 2", got)
	}

	// Idempotent unsubscribe closes channel cleanly.
	unsubAll()
	unsubAll()
	if _, ok := <-allCh; ok {
		t.Fatalf("expected allCh closed after unsubscribe")
	}
	unsubEven()
	h.Publish(4)
}
