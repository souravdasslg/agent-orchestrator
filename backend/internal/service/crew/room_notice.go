// Fork addition (Crew). Points a busy member at the room instead of queueing one turn per message.
package crew

import (
	"context"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

// BusyRoomNotifier tells a busy member about room message seq; handled is false when the member needs the message itself.
type BusyRoomNotifier interface {
	NotifyBusyCrewMember(ctx context.Context, id domain.SessionID, seq int64) (handled bool, err error)
}

// WithBusyRoomNotifier wires coalesced busy-member room delivery.
func WithBusyRoomNotifier(notifier BusyRoomNotifier) Option {
	return func(s *Service) { s.busyNotifier = notifier }
}
