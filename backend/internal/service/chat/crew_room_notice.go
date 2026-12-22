// Fork addition (Crew). Tells a busy member about new room messages with one steer or one queued message.
package chat

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

type crewNotice struct {
	turnID       string
	seen         []int64
	afterSeq     int64
	firstSeq     int64
	lastSeq      int64
	count        int
	steered      bool
	queuedTurnID string
}

func (n crewNotice) text() string {
	if n.count == 1 {
		return fmt.Sprintf("1 new room message (#%d). Run `ao crew room --after %d` to read it.", n.lastSeq, n.afterSeq)
	}
	return fmt.Sprintf("%d new room messages (#%d–#%d). Run `ao crew room --after %d` to read them.", n.count, n.firstSeq, n.lastSeq, n.afterSeq)
}

const crewNoticeKey = "crew-room-notice:"

func isCrewNotice(msg ports.ChatUserMessage) bool {
	return strings.HasPrefix(msg.ClientMessageID, crewNoticeKey)
}

// covering returns the notice that also announces room message seq during turnID.
func (n crewNotice) covering(turnID string, seq int64) crewNotice {
	fresh := crewNotice{turnID: turnID, afterSeq: seq - 1, firstSeq: seq, lastSeq: seq, count: 1}
	switch {
	case n.turnID != turnID:
		fresh.seen = []int64{seq}
		return fresh
	case n.steered:
		fresh.seen = append(slices.Clone(n.seen), seq)
		fresh.afterSeq = min(n.lastSeq, seq-1)
		return fresh
	}
	n.seen = append(slices.Clone(n.seen), seq)
	n.count++
	n.afterSeq, n.firstSeq, n.lastSeq = min(n.afterSeq, seq-1), min(n.firstSeq, seq), max(n.lastSeq, seq)
	return n
}

// NotifyBusyCrewMember announces room message seq; handled is false for an idle, paused or stopping member, who needs the message itself.
func (s *Service) NotifyBusyCrewMember(ctx context.Context, id domain.SessionID, seq int64) (handled bool, err error) {
	controller, err := s.Controller(id)
	if errors.Is(err, ErrNoController) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return controller.notifyBusyCrewMember(ctx, seq)
}

func (c *Controller) notifyBusyCrewMember(ctx context.Context, seq int64) (bool, error) {
	c.sendMu.Lock()
	defer c.sendMu.Unlock()

	if _, pausedAt, err := c.crewSeat(ctx); err != nil || pausedAt != nil {
		return false, err
	}
	turnID := c.runningTurn()
	if turnID == "" || c.turnStopping() {
		c.crewNotice = crewNotice{}
		return false, nil
	}

	if c.crewNotice.turnID == turnID && slices.Contains(c.crewNotice.seen, seq) {
		return true, nil
	}
	next := c.crewNotice.covering(turnID, seq)
	msg := ports.ChatUserMessage{
		Text:              next.text(),
		ClientMessageID:   fmt.Sprintf("%s%s:%d", crewNoticeKey, turnID, seq),
		SenderDisplayName: "Crew",
		Origin:            domain.MessageOriginAutomation,
	}
	if c.crewNotice.turnID != turnID && c.Capabilities().Has(ports.ChatCapabilitySteer) {
		_, err := c.steerLocked(ctx, msg)
		switch {
		case err == nil:
			next.steered = true
			c.crewNotice = next
			return true, nil
		case errors.Is(err, ErrSteerDeliveryUncertain):
			c.crewNotice = next
			return true, err
		}
		if c.runningTurn() == "" {
			c.crewNotice = crewNotice{}
			return false, nil
		}
		msg.ClientMessageID += ":queued"
	}

	if next.queuedTurnID != "" {
		if updated, err := c.store.UpdateQueuedCrewNotice(ctx, c.conversation.ID, next.queuedTurnID, msg.Text, c.now()); err == nil && updated {
			c.crewNotice = next
			return true, nil
		}
	}
	turn, err := c.sendLocked(ctx, msg, true, nil, nil)
	if err != nil && turn.ID == "" {
		return false, err
	}
	next.queuedTurnID = turn.ID
	c.crewNotice = next
	return true, err
}

// turnStopping reports a turn that was interrupted but has not ended, which would drop anything steered into it.
func (c *Controller) turnStopping() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.crewPausedInterrupt || !c.cancelQueuedAt.IsZero()
}

func (c *Controller) runningTurn() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.pendingTurnID
}
