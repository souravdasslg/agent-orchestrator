// Fork addition (Crew). Coalesces room notifications to a busy member into one
// mid-turn steer (when supported) or one queued notice updated in place.
package crew

import (
	"context"
	"fmt"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// BusyRoomNotifier inspects whether a member session is mid-turn and delivers
// a coalesced notice pointing it to `ao crew room --after X`.
type BusyRoomNotifier interface {
	BusyCrewTurnState(ctx context.Context, id domain.SessionID) (activeTurnID string, canSteer, paused bool)
	DeliverBusyCrewNotice(
		ctx context.Context,
		id domain.SessionID,
		text, clientMessageID, replaceTurnID string,
		steer bool,
		opts ports.MessageDeliveryOptions,
	) (steered bool, queuedTurnID string, busy bool, err error)
}

// WithBusyRoomNotifier wires coalesced busy-member room delivery.
func WithBusyRoomNotifier(notifier BusyRoomNotifier) Option {
	return func(s *Service) { s.busyNotifier = notifier }
}

type busyRoomNotice struct {
	activeTurnID string
	afterSeq     int64
	firstSeq     int64
	lastSeq      int64
	count        int
	steered      bool
	queuedTurnID string
}

func formatBusyRoomNotice(count int, firstSeq, lastSeq, afterSeq int64) string {
	if count <= 1 || firstSeq == lastSeq {
		return fmt.Sprintf("1 new room message (#%d). Run `ao crew room --after %d` to read it.", lastSeq, afterSeq)
	}
	return fmt.Sprintf("%d new room messages (#%d–#%d). Run `ao crew room --after %d` to read them.", count, firstSeq, lastSeq, afterSeq)
}

func (s *Service) tryDeliverBusyRoomNotice(
	ctx context.Context,
	job domain.CrewJob,
	seat domain.CrewJobSeat,
	seq int64,
	opts ports.MessageDeliveryOptions,
) (bool, error) {
	if job.PausedAt != nil || seat.SessionID == "" || s.busyNotifier == nil || seq <= 0 {
		return false, nil
	}
	key := job.ID + "\x00" + seat.MemberID
	activeTurnID, _, paused := s.busyNotifier.BusyCrewTurnState(ctx, seat.SessionID)
	if paused || activeTurnID == "" {
		s.mu.Lock()
		delete(s.busyNotices, key)
		s.mu.Unlock()
		return false, nil
	}

	s.mu.Lock()
	prev := s.busyNotices[key]
	var (
		next          busyRoomNotice
		wantSteer     bool
		replaceTurnID string
		clientID      string
	)
	if prev == nil || prev.activeTurnID != activeTurnID {
		afterSeq := max(seq-1, int64(0))
		next = busyRoomNotice{
			activeTurnID: activeTurnID,
			afterSeq:     afterSeq,
			firstSeq:     seq,
			lastSeq:      seq,
			count:        1,
		}
		wantSteer = true
		clientID = fmt.Sprintf("crew-room-notice:%s:%s:%s", job.ID, seat.MemberID, activeTurnID)
	} else if prev.steered && prev.queuedTurnID == "" {
		afterSeq := prev.lastSeq
		next = busyRoomNotice{
			activeTurnID: activeTurnID,
			afterSeq:     afterSeq,
			firstSeq:     seq,
			lastSeq:      seq,
			count:        1,
			steered:      true,
		}
		wantSteer = false
		clientID = fmt.Sprintf("crew-room-notice:%s:%s:%s:followup", job.ID, seat.MemberID, activeTurnID)
	} else {
		next = *prev
		next.count++
		if seq > next.lastSeq {
			next.lastSeq = seq
		}
		wantSteer = false
		replaceTurnID = prev.queuedTurnID
		clientID = fmt.Sprintf("crew-room-notice:%s:%s:%s:queue", job.ID, seat.MemberID, activeTurnID)
	}
	text := formatBusyRoomNotice(next.count, next.firstSeq, next.lastSeq, next.afterSeq)
	s.mu.Unlock()

	steered, queuedTurnID, busy, err := s.busyNotifier.DeliverBusyCrewNotice(
		ctx, seat.SessionID, text, clientID, replaceTurnID, wantSteer, opts,
	)
	if err != nil {
		return busy, err
	}
	if !busy {
		s.mu.Lock()
		delete(s.busyNotices, key)
		s.mu.Unlock()
		return false, nil
	}
	next.steered = next.steered || steered
	if queuedTurnID != "" {
		next.queuedTurnID = queuedTurnID
	}
	s.mu.Lock()
	s.busyNotices[key] = &next
	s.mu.Unlock()
	return true, nil
}
