// Fork addition (Crew). A member's chat starts a turn only with the crew job's pen; until then its messages stay queued.
package chat

import (
	"context"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// CrewPen decides which member may edit the job's shared checkout. Its methods run under the chat's send lock, so they must not call the chat back.
type CrewPen interface {
	// WaitsForPen reports a member that may not start a turn now; asked tells the room that the user's message waits.
	WaitsForPen(ctx context.Context, sessionID domain.SessionID, asked bool) (bool, error)
	// TakePen claims a free pen for a turn about to start; taken is false when the member had it or needs none.
	TakePen(ctx context.Context, sessionID domain.SessionID) (allowed, taken bool, err error)
	// ReturnPen gives back a pen TakePen claimed for a turn that did not start.
	ReturnPen(sessionID domain.SessionID)
}

var errCrewHoldUnread = errors.New("could not read who has the pen")

// SetCrewPen wires the shared-checkout pen into every turn a member starts.
func (s *Service) SetCrewPen(pen CrewPen) {
	s.crewPen.Store(&pen)
}

func (c *Controller) pen() CrewPen {
	if c.reviewID != "" || c.crewPen == nil {
		return nil
	}
	if pen := c.crewPen.Load(); pen != nil {
		return *pen
	}
	return nil
}

func (c *Controller) waitsForCrewPen(ctx context.Context, asked bool) (bool, error) {
	pen := c.pen()
	if pen == nil {
		return false, nil
	}
	waits, err := pen.WaitsForPen(ctx, c.sessionID, asked)
	if err != nil {
		return false, errors.Errorf("%w: %w", errCrewHoldUnread, err)
	}
	return waits, nil
}

// takeCrewPen claims the pen for a turn about to start, or reports that it must wait. Pair it with a deferred returnUnusedPen.
func (c *Controller) takeCrewPen(ctx context.Context, asked bool) (waits bool, err error) {
	pen := c.pen()
	if pen == nil {
		return false, nil
	}
	allowed, taken, err := pen.TakePen(ctx, c.sessionID)
	if err != nil {
		return false, errors.Errorf("%w: %w", errCrewHoldUnread, err)
	}
	c.penTaken = c.penTaken || taken
	if !allowed && asked {
		_, _ = c.waitsForCrewPen(ctx, true) // Only for its note in the room; TakePen decided.
	}
	return !allowed, nil
}

// returnUnusedPen gives the pen back when the turn it was taken for did not start.
func (c *Controller) returnUnusedPen() {
	if c.penTaken && !c.busy() {
		c.pen().ReturnPen(c.sessionID)
	}
	c.penTaken = false
}

func (c *Controller) requireCrewPen(ctx context.Context) error {
	waits, err := c.waitsForCrewPen(ctx, false)
	if err != nil || !waits {
		return err
	}
	return errPenHeld()
}

func errPenHeld() error {
	return apierr.Conflict("CREW_PEN_HELD", "Another member has the pen. Try again once it is handed over", nil)
}

func (c *Controller) takeCrewPenForRetry(ctx context.Context, autoResume bool) error {
	waits, err := c.takeCrewPen(ctx, false)
	switch {
	case err != nil || !waits:
		return err
	case autoResume:
		return domain.ErrConversationAutoResumeNotDue
	}
	return errPenHeld()
}

// sendHeldAfterStart sends what a member's queue kept while it had no controller, such as across a restart.
func (s *Service) sendHeldAfterStart(controller *Controller) {
	if s.crewPen.Load() == nil {
		return
	}
	go func() {
		ctx := context.Background()
		if member, _, err := controller.crewSeat(ctx); err == nil && !member {
			return
		}
		if err := controller.drain(ctx); err != nil {
			s.log.Warn("could not send the messages the crew held", "session", controller.sessionID, "error", err)
		}
	}()
}

// queueHeldByCrew reports a member whose queue waits for a resume or the pen, so it may sleep with messages in it.
func (c *Controller) queueHeldByCrew(ctx context.Context) bool {
	if c.reviewID != "" {
		return false
	}
	held, err := c.store.SessionHeldByCrew(ctx, c.sessionID)
	return err == nil && held
}

// heldByCrew keeps a message in the queue while the crew is paused, another member has the pen, or older messages wait.
func (c *Controller) heldByCrew(ctx context.Context, msg ports.ChatUserMessage, queuedAhead bool) (bool, error) {
	member, paused, err := c.heldByCrewPause(ctx, msg)
	if err != nil || !member || paused {
		return queuedAhead || paused, err
	}
	if msg.ClientMessageID != "" {
		if _, sent, err := sentMessageReceipt(ctx, c.store, c.conversation.ID, msg, true); err != nil || sent {
			return queuedAhead, err
		}
	}
	asked := userSent(msg)
	if queuedAhead {
		_, _ = c.waitsForCrewPen(ctx, asked) // Only for its note in the room; the drain checks again.
		return true, nil
	}
	return c.takeCrewPen(ctx, asked)
}

func (c *Controller) heldByCrewPause(ctx context.Context, msg ports.ChatUserMessage) (member, held bool, err error) {
	member, pausedAt, err := c.crewSeat(ctx)
	if err != nil || pausedAt == nil {
		return member, false, err
	}
	asked, err := userAsked(ctx, c.store, msg)
	return member, !asked, err
}

func userSent(msg ports.ChatUserMessage) bool {
	return domain.UserSentMessage(normalizeOrigin(msg.Origin), msg.SenderSessionID, msg.AuthoredByUser)
}

// wakeForMessage wakes a sleeping session for a queued message, unless the crew keeps that message waiting anyway.
func (s *Service) wakeForMessage(ctx context.Context, id domain.SessionID, msg ports.ChatUserMessage) {
	ctx = context.WithoutCancel(ctx)
	if held, err := s.crewHoldsMessage(ctx, id, msg); err == nil && held {
		return
	}
	s.startBackgroundWake(id)
}

func (s *Service) crewHoldsMessage(ctx context.Context, id domain.SessionID, msg ports.ChatUserMessage) (bool, error) {
	member, pausedAt, err := s.store.SessionCrewSeat(ctx, id)
	if err != nil || !member {
		return false, err
	}
	if pausedAt != nil {
		if msg.ClientMessageID, err = crewMessageKey(ctx, s.store, id, msg, "sent"); err != nil {
			return false, err
		}
		if asked, err := userAsked(ctx, s.store, msg); err != nil || !asked {
			return true, err
		}
	}
	pen := s.crewPen.Load()
	if pen == nil {
		return false, nil
	}
	return (*pen).WaitsForPen(ctx, id, userSent(msg))
}

// wakeInFlight reports a session on its way up, whose start sends its queue.
func (s *Service) wakeInFlight(id domain.SessionID) bool {
	s.wakeMu.Lock()
	defer s.wakeMu.Unlock()
	return s.backgroundWakes[id] || s.waking[id] > 0 || s.updateStops[id]
}
