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
func (s *Store) ClaimQueuedTurn(ctx context.Context, conversationID, turnID string, now time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "claim queued turn", func(q *gen.Queries) error {
		rows, err := q.ReserveQueuedConversationTurnForPromotion(ctx, gen.ReserveQueuedConversationTurnForPromotionParams{
			PromotionStartedAt: sql.NullTime{Time: now, Valid: true}, ID: turnID, ConversationID: conversationID,
		})
		if checkErr := expectBatchRow("reserve queued turn", turnID, rows, err); checkErr != nil {
			return checkErr
		}
		rows, err = q.MarkConversationTurnStarted(ctx, gen.MarkConversationTurnStartedParams{ID: turnID})
		return expectBatchRow("start queued turn", turnID, rows, err)
	})
}

// SessionCrewSeat reports whether the session is a member of an open crew job, and when that job was paused.
func (s *Store) SessionCrewSeat(ctx context.Context, sessionID domain.SessionID) (member bool, pausedAt *time.Time, err error) {
	at, err := s.qr.GetSessionCrewSeat(ctx, string(sessionID))
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil, nil
	}
	if err != nil {
		return false, nil, errors.Errorf("read crew seat of session %s: %w", sessionID, err)
	}
	return true, parseOptionalCrewTime(at.String), nil
}

// SessionHeldByCrew reports a member whose queued messages wait for its crew job to resume or for the pen.
func (s *Store) SessionHeldByCrew(ctx context.Context, sessionID domain.SessionID) (bool, error) {
	held, err := s.qr.SessionHeldByCrew(ctx, string(sessionID))
	if err != nil {
		return false, errors.Errorf("read crew hold of session %s: %w", sessionID, err)
	}
	return held != 0, nil
}

// CrewSessionsWithHeldTurns lists jobID's members, or every job's when empty, whose own chat holds messages for a resume or the pen.
func (s *Store) CrewSessionsWithHeldTurns(ctx context.Context, projectID domain.ProjectID, jobID string) ([]domain.SessionID, error) {
	rows, err := s.qr.ListCrewSessionsWithHeldTurns(ctx, gen.ListCrewSessionsWithHeldTurnsParams{ProjectID: string(projectID), JobID: jobID})
	if err != nil {
		return nil, errors.Errorf("list crew sessions with held messages: %w", err)
	}
	ids := make([]domain.SessionID, len(rows))
	for i, id := range rows {
		ids[i] = domain.SessionID(id)
	}
	return ids, nil
}

// CancelQueuedCrewJobTurns ends the messages a closed job's members never got to.
func (s *Store) CancelQueuedCrewJobTurns(ctx context.Context, jobID string, now time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.CancelQueuedCrewJobTurns(ctx, gen.CancelQueuedCrewJobTurnsParams{
		CompletedAt: sql.NullTime{Time: now, Valid: true}, JobID: jobID,
	})
}

// SetCrewJobSeatStopped records that a pause stopped the member, so a resume wakes it.
func (s *Store) SetCrewJobSeatStopped(ctx context.Context, jobID, memberID string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.SetCrewJobSeatStopped(ctx, gen.SetCrewJobSeatStoppedParams{JobID: jobID, MemberID: memberID})
}

// ClearCrewJobSeatsStopped forgets who a pause stopped, once they are awake again.
func (s *Store) ClearCrewJobSeatsStopped(ctx context.Context, jobID string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.ClearCrewJobSeatsStopped(ctx, jobID)
}

// DeleteUnstartedCrewJobSeat takes back a seat whose member never got a session.
func (s *Store) DeleteUnstartedCrewJobSeat(ctx context.Context, jobID, memberID string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.DeleteUnstartedCrewJobSeat(ctx, gen.DeleteUnstartedCrewJobSeatParams{JobID: jobID, MemberID: memberID})
}

// SessionHasRunningTurn reports a turn the session's chat has not seen end, even if its controller is gone.
func (s *Store) SessionHasRunningTurn(ctx context.Context, sessionID domain.SessionID) (bool, error) {
	running, err := s.qr.SessionHasRunningTurn(ctx, sessionID)
	if err != nil {
		return false, errors.Errorf("read running turn of session %s: %w", sessionID, err)
	}
	return running != 0, nil
}

// UserAskedCrewMember reports a message the user sent this member; AO's own notices name a sender or carry an unknown key.
func (s *Store) UserAskedCrewMember(ctx context.Context, msg domain.QueuedTurn) (bool, error) {
	switch {
	case msg.SenderSessionID == "" && msg.Origin == domain.MessageOriginHuman:
		return msg.ClientMessageID != "", nil
	case msg.ClientMessageID == "":
		return msg.AuthoredByUser && msg.SenderSessionID == "" && msg.SenderDisplayName == "", nil
	}
	post, found, err := s.GetCrewMessage(ctx, domain.CrewRelayMessageID(msg.ClientMessageID))
	if err != nil || !found {
		return false, err
	}
	return post.AuthorKind == domain.CrewAuthorUser && post.Kind == domain.CrewMessagePost, nil
}

// SessionAskedSince reports a message the user sent the session at or after at.
func (s *Store) SessionAskedSince(ctx context.Context, sessionID domain.SessionID, at time.Time) (bool, error) {
	rows, err := s.qr.ListSessionMessagesSince(ctx, gen.ListSessionMessagesSinceParams{HandledBySessionID: sessionID, At: at})
	if err != nil {
		return false, errors.Errorf("read user messages of %s: %w", sessionID, err)
	}
	for _, row := range rows {
		asked, err := s.UserAskedCrewMember(ctx, domain.QueuedTurn{
			Origin: row.Origin, ClientMessageID: row.ClientMessageID, SenderSessionID: row.SenderSessionID,
			SenderDisplayName: row.SenderDisplayName, AuthoredByUser: row.AuthoredByUser != 0,
		})
		if err != nil || asked {
			return asked, err
		}
	}
	return false, nil
}
