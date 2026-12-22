// Fork addition (Crew). Delivers coalesced room notices to a busy member's live
// controller via one steer (when supported) or one in-place updated queued turn.
package chat

import (
	"context"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// BusyCrewTurnState reports whether id currently has an active running turn,
// whether its live controller supports steer, and whether its crew job is paused.
func (s *Service) BusyCrewTurnState(ctx context.Context, id domain.SessionID) (activeTurnID string, canSteer, paused bool) {
	controller, err := s.Controller(id)
	if err != nil {
		return "", false, false
	}
	if pausedAt, err := controller.crewPausedAt(ctx); err == nil && pausedAt != nil {
		return "", false, true
	}
	controller.mu.Lock()
	activeTurnID = controller.pendingTurnID
	controller.mu.Unlock()
	if activeTurnID == "" {
		return "", false, false
	}
	return activeTurnID, controller.Capabilities().Has(ports.ChatCapabilitySteer), false
}

// DeliverBusyCrewNotice delivers a coalesced room notice to a currently busy
// session. Returns busy=false when the session is idle or paused so the caller
// falls back to normal delivery (or Step 2's pause hold).
func (s *Service) DeliverBusyCrewNotice(
	ctx context.Context,
	id domain.SessionID,
	text, clientMessageID, replaceTurnID string,
	steer bool,
	opts ports.MessageDeliveryOptions,
) (steered bool, queuedTurnID string, busy bool, err error) {
	if _, err := s.requireChatSession(ctx, id); err != nil {
		return false, "", false, err
	}
	controller, err := s.Controller(id)
	if errors.Is(err, ErrNoController) {
		return false, "", false, nil
	}
	if err != nil {
		return false, "", false, err
	}
	msg := s.resolveSteerSender(ctx, ports.ChatUserMessage{
		Text:              text,
		ClientMessageID:   clientMessageID,
		SenderSessionID:   opts.SenderSessionID,
		InteractionAt:     opts.InteractionAt,
		SenderDisplayName: opts.SenderName,
		Origin:            domain.MessageOriginAutomation,
		AuthoredByUser:    opts.AuthoredByUser,
	})
	return controller.deliverBusyCrewNotice(ctx, msg, replaceTurnID, steer)
}

type crewNoticeUpdater interface {
	UpdateQueuedCrewNotice(ctx context.Context, conversationID, turnID, text string) (bool, error)
}

func (c *Controller) deliverBusyCrewNotice(
	ctx context.Context,
	msg ports.ChatUserMessage,
	replaceTurnID string,
	steer bool,
) (steered bool, queuedTurnID string, busy bool, err error) {
	c.sendMu.Lock()
	defer c.sendMu.Unlock()

	if pausedAt, pauseErr := c.crewPausedAt(ctx); pauseErr != nil {
		return false, "", false, pauseErr
	} else if pausedAt != nil {
		return false, "", false, nil
	}

	c.mu.Lock()
	active := c.pendingTurnID != ""
	c.mu.Unlock()
	if !active {
		return false, "", false, nil
	}

	if steer && c.Capabilities().Has(ports.ChatCapabilitySteer) {
		if _, activeAck := c.awaitAcknowledgedTurn(ctx); activeAck {
			_, steerErr := c.steerLocked(ctx, msg)
			if steerErr == nil {
				return true, "", true, nil
			}
			if errors.Is(steerErr, ErrNoActiveTurn) {
				return false, "", false, nil
			}
			if !errors.Is(steerErr, ErrSteerUnsupported) {
				return false, "", true, steerErr
			}
		}
	}

	if replaceTurnID != "" {
		if updater, ok := c.store.(crewNoticeUpdater); ok {
			if updated, updateErr := updater.UpdateQueuedCrewNotice(ctx, c.conversation.ID, replaceTurnID, msg.Text); updateErr == nil && updated {
				return false, replaceTurnID, true, nil
			}
		}
	}

	turn, sendErr := c.sendLocked(ctx, msg, true, nil, nil)
	if sendErr != nil {
		return false, "", true, sendErr
	}
	return false, turn.ID, true, nil
}
