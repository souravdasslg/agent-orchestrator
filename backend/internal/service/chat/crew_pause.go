// Fork addition (Crew). Holds a paused crew job's messages in the queue, except what the user asks a member after the pause.
package chat

import (
	"context"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// CrewStore is what a crew member's chat reads and writes beyond any other session's.
type CrewStore interface {
	SessionCrewSeat(ctx context.Context, sessionID domain.SessionID) (member bool, pausedAt *time.Time, err error)
	SessionHeldByCrew(ctx context.Context, sessionID domain.SessionID) (bool, error)
	UserAskedCrewMember(ctx context.Context, msg domain.QueuedTurn) (bool, error)
	ClaimQueuedTurn(ctx context.Context, conversationID, turnID string, now time.Time) error
	UpdateQueuedCrewNotice(ctx context.Context, conversationID, turnID, text string, now time.Time) (bool, error)
	RecordObservedModel(ctx context.Context, conversationID, model, effort string, observedAt time.Time) error
	ConversationObservedModel(ctx context.Context, conversationID string) (*domain.ObservedModelReport, error)
}

func refusePaused(pausedAt *time.Time, reason string) error {
	if pausedAt == nil {
		return nil
	}
	return apierr.Conflict("CREW_JOB_PAUSED", "Resume the crew first; "+reason, nil)
}

func (s *Service) refuseQueuedSwitchWhilePaused(ctx context.Context, id domain.SessionID) error {
	_, pausedAt, err := s.store.SessionCrewSeat(ctx, id)
	if err != nil {
		return err
	}
	return refusePaused(pausedAt, "a paused member cannot switch agents while messages are waiting")
}

func (c *Controller) crewSeat(ctx context.Context) (member bool, pausedAt *time.Time, err error) {
	if c.reviewID != "" {
		return false, nil, nil
	}
	return c.store.SessionCrewSeat(ctx, c.sessionID)
}

// crewPauseDefersRetry keeps an automatic usage-limit retry waiting without waking the paused member.
func crewPauseDefersRetry(ctx context.Context, st CrewStore, id domain.SessionID) error {
	if _, pausedAt, err := st.SessionCrewSeat(ctx, id); err != nil || pausedAt == nil {
		return err
	}
	return domain.ErrConversationAutoResumeNotDue
}

// keepsHeldQueue fails only what the user asked a member since the pause; it reports false when nothing is held.
func (s *Service) keepsHeldQueue(ctx context.Context, id domain.SessionID, conversationID, reason string) bool {
	_, pausedAt, err := s.store.SessionCrewSeat(ctx, id)
	if err != nil {
		s.log.Error("failed to read a member's crew job; its messages stay queued", "session", id, "error", err)
		return true
	}
	if pausedAt == nil {
		held, err := s.store.SessionHeldByCrew(ctx, id)
		return err != nil || held
	}
	asked, err := askedSince(ctx, s.store, conversationID, *pausedAt)
	if err != nil {
		s.log.Error("failed to read what the user asked a paused member", "session", id, "error", err)
	}
	for _, queued := range asked {
		_ = s.store.SettleTurnByID(ctx, queued.TurnID, domain.TurnStateFailed, reason, s.now())
	}
	return true
}

// askedSince lists the queued messages the user sent a member since its pause; the rest wait for the resume.
func askedSince(ctx context.Context, st Store, conversationID string, pausedAt time.Time) ([]domain.QueuedTurn, error) {
	queue, err := st.ListQueuedBatch(ctx, conversationID, 0)
	if errors.Is(err, domain.ErrNoQueuedTurn) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var asked []domain.QueuedTurn
	for _, queued := range queue {
		if queued.SentAt.Before(pausedAt) {
			continue
		}
		if yes, err := st.UserAskedCrewMember(ctx, queued); err != nil {
			return nil, err
		} else if yes {
			asked = append(asked, queued)
		}
	}
	return asked, nil
}

func userAsked(ctx context.Context, st CrewStore, msg ports.ChatUserMessage) (bool, error) {
	return st.UserAskedCrewMember(ctx, domain.QueuedTurn{
		Origin: normalizeOrigin(msg.Origin), SenderSessionID: msg.SenderSessionID, SenderDisplayName: msg.SenderDisplayName,
		ClientMessageID: msg.ClientMessageID, AuthoredByUser: msg.AuthoredByUser,
	})
}

// crewMessageKey gives a user's message to a member a client ID when it has none, so the queue can tell it from an opening prompt.
func crewMessageKey(ctx context.Context, st CrewStore, id domain.SessionID, msg ports.ChatUserMessage, turnID string) (string, error) {
	if msg.ClientMessageID != "" || msg.SpawnOpeningPrompt || msg.SenderSessionID != "" || normalizeOrigin(msg.Origin) != domain.MessageOriginHuman {
		return msg.ClientMessageID, nil
	}
	if member, _, err := st.SessionCrewSeat(ctx, id); err != nil || !member {
		return "", err
	}
	return "user:" + turnID, nil
}

// noteStopDuringPause remembers the pause a Stop happened in, since the crew may resume before the turn settles.
func (c *Controller) noteStopDuringPause(ctx context.Context, cutoff time.Time) {
	_, pausedAt, err := c.crewSeat(ctx)
	if err != nil {
		c.log.Error("failed to read the crew pause at Stop; queued messages stay", "session", c.sessionID, "error", err)
		pausedAt = &cutoff
	}
	c.stopPausedAt = pausedAt
}

func (c *Controller) cancelStoppedQueue(ctx context.Context, cutoff time.Time) error {
	_, err := c.stopQueue(ctx, cutoff, func(ctx context.Context, conversationID string, cutoff, at time.Time) (int64, error) {
		return 0, c.store.CancelQueuedTurns(ctx, conversationID, cutoff, at)
	})
	return err
}

// stopQueue ends the queued turns a Stop covers, except the messages a crew pause held when it was pressed.
func (c *Controller) stopQueue(ctx context.Context, cutoff time.Time, stop func(context.Context, string, time.Time, time.Time) (int64, error)) (int64, error) {
	if c.stopPausedAt == nil {
		return stop(ctx, c.conversation.ID, cutoff, c.now())
	}
	asked, err := askedSince(ctx, c.store, c.conversation.ID, *c.stopPausedAt)
	if err != nil {
		return 0, err
	}
	var stopped int64
	for _, queued := range asked {
		if queued.SentAt.After(cutoff) {
			continue
		}
		if err := c.store.CancelQueuedTurnByID(ctx, c.conversation.ID, queued.TurnID, c.now()); err != nil {
			return stopped, err
		}
		stopped++
	}
	return stopped, nil
}

// refuseWhileCrewHolds refuses to move a chat whose queued messages cannot run yet, since the move waits for them or cancels them.
func (c *Controller) refuseWhileCrewHolds(ctx context.Context) error {
	member, pausedAt, err := c.crewSeat(ctx)
	if err != nil || !member {
		return err
	}
	if _, err := c.store.NextQueuedTurn(ctx, c.conversation.ID); errors.Is(err, domain.ErrNoQueuedTurn) {
		return nil
	} else if err != nil {
		return err
	}
	if err := refusePaused(pausedAt, "this member has messages waiting"); err != nil {
		return err
	}
	return c.requireCrewPen(ctx)
}

// claimSteerBatch takes the queue along with a steer, except from a paused member or for AO's own room notice.
func (c *Controller) claimSteerBatch(ctx context.Context, msg ports.ChatUserMessage) ([]domain.QueuedTurn, error) {
	if isCrewNotice(msg) {
		return nil, domain.ErrNoQueuedTurn
	}
	if _, pausedAt, err := c.crewSeat(ctx); err != nil {
		return nil, err
	} else if pausedAt != nil {
		return nil, domain.ErrNoQueuedTurn
	}
	return c.store.ClaimQueuedBatch(ctx, c.conversation.ID, false, 0, c.now())
}

func (c *Controller) drainDuringCrewPause(ctx context.Context, pausedAt time.Time, allowDispatch bool) error {
	if !allowDispatch {
		if failed, err := queueHeldByFailedTurn(ctx, c.store, c.conversation.ID); err != nil || failed {
			return err
		}
	}
	asked, err := askedSince(ctx, c.store, c.conversation.ID, pausedAt)
	if err != nil {
		return err
	}
	for _, queued := range asked {
		if queued.ProviderSwitchJSON != "" {
			continue
		}
		msg, err := c.queuedBatchInput(ctx, []domain.QueuedTurn{queued}, nil)
		if _, invalid := invalidBatchTurn(err); invalid {
			if err := c.store.SettleTurnByID(ctx, queued.TurnID, domain.TurnStateFailed, err.Error(), c.now()); err != nil {
				return err
			}
			continue
		}
		if err != nil {
			return err
		}
		if waits, err := c.takeCrewPen(ctx, false); err != nil || waits {
			return err
		}
		if err := c.store.ClaimQueuedTurn(ctx, c.conversation.ID, queued.TurnID, c.now()); err != nil {
			return err
		}
		_, err = c.dispatch(ctx, queued.TurnID, msg, c.now(), true, nil)
		return err
	}
	return nil
}

// PauseSession stops the session's running turn, if any, and keeps its queue. The job's pause must be stored first.
func (s *Service) PauseSession(ctx context.Context, id domain.SessionID) (stopped bool, err error) {
	if _, err := s.requireChatSession(ctx, id); err != nil {
		return false, err
	}
	controller, err := s.Controller(id)
	if errors.Is(err, ErrNoController) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	err = controller.interruptTurn(ctx, "", true)
	if errors.Is(err, ErrNoActiveTurn) {
		return false, nil
	}
	return err == nil, err
}

// ResumeSession sends the messages the crew held for the session, waking it if it sleeps.
func (s *Service) ResumeSession(ctx context.Context, id domain.SessionID) error {
	record, err := s.requireChatSession(ctx, id)
	if err != nil {
		return err
	}
	controller, controllerErr := s.Controller(id)
	if record.HibernatedAt == nil && controllerErr == nil {
		return controller.drain(ctx)
	}
	conversation, err := s.ensureConversation(ctx, record)
	if err != nil {
		return err
	}
	if _, err := s.store.NextQueuedTurn(ctx, conversation.ID); errors.Is(err, domain.ErrNoQueuedTurn) {
		return nil
	} else if err != nil {
		return err
	}
	if record.HibernatedAt == nil {
		if record.ProvisionState.IsProvisioning() || s.wakeInFlight(id) {
			return nil
		}
		return controllerErr
	}
	s.startBackgroundWake(id)
	return nil
}
