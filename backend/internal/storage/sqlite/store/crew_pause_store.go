// Fork addition (Crew). Queue and turn reads a crew job's pause and resume need.
package store

import (
	"context"
	"database/sql"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// ClaimQueuedTurn takes one queued turn out of order and marks it started.
func (s *Store) ClaimQueuedTurn(ctx context.Context, conversationID, turnID string, now time.Time) (domain.QueuedTurn, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	var claimed domain.QueuedTurn
	err := s.inTx(ctx, "claim queued turn", func(q *gen.Queries) error {
		rows, err := q.ReserveQueuedConversationTurnForPromotion(ctx, gen.ReserveQueuedConversationTurnForPromotionParams{
			PromotionStartedAt: sql.NullTime{Time: now, Valid: true}, ID: turnID, ConversationID: conversationID,
		})
		if checkErr := expectBatchRow("reserve queued turn", turnID, rows, err); checkErr != nil {
			return checkErr
		}
		row, err := q.SelectReservedConversationTurnForPromotion(ctx, gen.SelectReservedConversationTurnForPromotionParams{
			ID: turnID, ConversationID: conversationID,
		})
		if err != nil {
			return errors.Errorf("load queued turn %s: %w", turnID, err)
		}
		claimed = domain.QueuedTurn{
			TurnID: row.ID, Text: row.Text, ClientMessageID: row.ClientMessageID,
			Origin: row.Origin, AuthoredByUser: row.AuthoredByUser != 0,
			DeliveryContentJSON: row.DeliveryContentJson, SenderDisplayName: row.SenderDisplayName,
		}
		rows, err = q.MarkConversationTurnStarted(ctx, gen.MarkConversationTurnStartedParams{ID: turnID})
		return expectBatchRow("start queued turn", turnID, rows, err)
	})
	return claimed, err
}

// SessionInterruptedSince reports a turn asked before at that was stopped at or after it.
func (s *Store) SessionInterruptedSince(ctx context.Context, sessionID domain.SessionID, at time.Time) (bool, error) {
	n, err := s.qr.CountSessionTurnsInterruptedSince(ctx, gen.CountSessionTurnsInterruptedSinceParams{
		HandledBySessionID: sessionID, At: at, CompletedAt: sql.NullTime{Time: at, Valid: true},
	})
	if err != nil {
		return false, errors.Errorf("read interrupted turns of %s: %w", sessionID, err)
	}
	return n > 0, nil
}

// UpdateQueuedCrewNotice rewrites the text of a still-queued automated crew
// room notice turn in place so repeated room posts coalesce into one turn.
func (s *Store) UpdateQueuedCrewNotice(ctx context.Context, conversationID, turnID, text string) (bool, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	rows, err := s.qw.UpdateQueuedCrewNoticeMessage(ctx, gen.UpdateQueuedCrewNoticeMessageParams{
		Text:           text,
		ConversationID: conversationID,
		TurnID:         sql.NullString{String: turnID, Valid: turnID != ""},
	})
	if err != nil {
		return false, errors.Errorf("update queued crew notice %s: %w", turnID, err)
	}
	return rows > 0, nil
}
