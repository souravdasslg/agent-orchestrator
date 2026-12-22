// Fork addition (Crew). Holds a paused crew job's automated messages in the
// durable queue until the job resumes; only what the user asks a member after
// the pause still runs.
package chat

import (
	"context"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// ErrCrewPaused refuses automated work for a member of a paused crew job.
var ErrCrewPaused = errors.New("the crew job is paused")

// CrewPenEnqueuer queues a direct send to a non-pen shared-checkout writer behind the job's pen.
type CrewPenEnqueuer func(ctx context.Context, sessionID domain.SessionID, text string) (queued bool, penHolder string, err error)

// SetCrewPenEnqueuer wires the shared-checkout pen guard for direct member sends.
func (s *Service) SetCrewPenEnqueuer(fn CrewPenEnqueuer) {
	s.mu.Lock()
	s.crewPenEnqueuer = fn
	s.mu.Unlock()
}

func (s *Service) enqueueDirectTurnForCrewPen(ctx context.Context, id domain.SessionID, msg ports.ChatUserMessage) (bool, error) {
	if normalizeOrigin(msg.Origin) != domain.MessageOriginHuman || msg.SenderSessionID != "" {
		return false, nil
	}
	s.mu.RLock()
	fn := s.crewPenEnqueuer
	s.mu.RUnlock()
	if fn == nil {
		return false, nil
	}
	queued, holder, err := fn(ctx, id, msg.Text)
	if err != nil || !queued {
		return false, err
	}
	return true, apierr.Conflict("CREW_PEN_QUEUED", "Queued behind @"+holder+"'s pen; will deliver automatically when the pen passes", nil)
}

type crewPauseStore interface {
	crewSeatChecker
	GetCrewJob(ctx context.Context, jobID string) (domain.CrewJob, bool, error)
	GetCrewMessage(ctx context.Context, id string) (domain.CrewRoomMessage, bool, error)
	ClaimQueuedTurn(ctx context.Context, conversationID, turnID string, now time.Time) (domain.QueuedTurn, error)
}

func (c *Controller) crewPausedAt(ctx context.Context) (*time.Time, error) {
	store, ok := c.store.(crewPauseStore)
	if !ok || c.reviewID != "" {
		return nil, nil
	}
	_, jobID, found, err := store.CrewSeatDetails(ctx, c.sessionID)
	if err != nil || !found || jobID == "" {
		return nil, err
	}
	job, found, err := store.GetCrewJob(ctx, jobID)
	if err != nil || !found || !domain.IsOpenCrewJob(job.Phase) {
		return nil, err
	}
	return job.PausedAt, nil
}

// userAskedMember reports a message the user typed to this member, directly or
// in the crew room. AuthoredByUser alone is not enough: AO sets it on notices too.
func (c *Controller) userAskedMember(ctx context.Context, origin domain.MessageOrigin, senderSessionID, clientMessageID string) (bool, error) {
	if clientMessageID == "" {
		return false, nil
	}
	if normalizeOrigin(origin) == domain.MessageOriginHuman && senderSessionID == "" {
		return true, nil
	}
	store, ok := c.store.(crewPauseStore)
	if !ok {
		return false, nil
	}
	messageID, _, _ := strings.Cut(clientMessageID, ":")
	msg, found, err := store.GetCrewMessage(ctx, messageID)
	if err != nil || !found {
		return false, err
	}
	return msg.AuthorKind == domain.CrewAuthorUser && msg.Kind == domain.CrewMessagePost, nil
}

func (c *Controller) heldByCrewPause(ctx context.Context, msg ports.ChatUserMessage) (bool, error) {
	pausedAt, err := c.crewPausedAt(ctx)
	if err != nil || pausedAt == nil {
		return false, err
	}
	asked, err := c.userAskedMember(ctx, msg.Origin, msg.SenderSessionID, msg.ClientMessageID)
	return !asked, err
}

// claimSteerBatch leaves held messages in the queue when the user steers a member of a paused job.
func (c *Controller) claimSteerBatch(ctx context.Context) ([]domain.QueuedTurn, error) {
	pausedAt, err := c.crewPausedAt(ctx)
	if err != nil {
		return nil, err
	}
	if pausedAt != nil {
		return nil, domain.ErrNoQueuedTurn
	}
	return c.store.ClaimQueuedBatch(ctx, c.conversation.ID, false, 0, c.now())
}

func (c *Controller) drainDuringCrewPause(ctx context.Context, pausedAt time.Time, allowDispatch bool) error {
	store, ok := c.store.(crewPauseStore)
	if !ok {
		return nil
	}
	if !allowDispatch {
		if failed, err := queueHeldByFailedTurn(ctx, c.store, c.conversation.ID); err != nil || failed {
			return err
		}
	}
	queue, err := c.store.ListQueuedBatch(ctx, c.conversation.ID, 0)
	if errors.Is(err, domain.ErrNoQueuedTurn) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, queued := range queue {
		if queued.ProviderSwitchJSON != "" {
			continue
		}
		asked, err := c.userAskedMember(ctx, queued.Origin, queued.SenderSessionID, queued.ClientMessageID)
		if err != nil {
			return err
		}
		if !asked {
			continue
		}
		turn, err := c.store.TurnByID(ctx, queued.TurnID)
		if err != nil {
			return err
		}
		if turn.RequestedAt.Before(pausedAt) {
			continue
		}
		msg, err := c.queuedBatchInput(ctx, []domain.QueuedTurn{queued}, nil)
		if err != nil {
			if settleErr := c.store.SettleTurnByID(ctx, queued.TurnID, domain.TurnStateFailed, err.Error(), c.now()); settleErr != nil {
				return settleErr
			}
			continue
		}
		if _, err := store.ClaimQueuedTurn(ctx, c.conversation.ID, queued.TurnID, c.now()); err != nil {
			return err
		}
		_, err = c.dispatch(ctx, queued.TurnID, msg, c.now(), true, nil)
		return err
	}
	return nil
}

// PauseSession stops the session's running turn and keeps its queued messages.
// The caller must have stored the job's pause first, so nothing can start after.
func (s *Service) PauseSession(ctx context.Context, id domain.SessionID) error {
	if _, err := s.requireChatSession(ctx, id); err != nil {
		return err
	}
	controller, err := s.Controller(id)
	if errors.Is(err, ErrNoController) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := controller.interruptTurn(ctx, "", true); err != nil && !errors.Is(err, ErrNoActiveTurn) {
		return err
	}
	return nil
}

// ResumeSession sends the messages a pause held for the session, waking it if it sleeps.
func (s *Service) ResumeSession(ctx context.Context, id domain.SessionID) error {
	record, err := s.requireChatSession(ctx, id)
	if err != nil {
		return err
	}
	if record.HibernatedAt != nil {
		conversation, err := s.ensureConversation(ctx, record)
		if err != nil {
			return err
		}
		if _, err := s.store.NextQueuedTurn(ctx, conversation.ID); err != nil {
			if errors.Is(err, domain.ErrNoQueuedTurn) {
				return nil
			}
			return err
		}
		s.startBackgroundWake(id)
		return nil
	}
	controller, err := s.Controller(id)
	if errors.Is(err, ErrNoController) {
		return nil
	}
	if err != nil {
		return err
	}
	return controller.drain(ctx)
}
