// Fork addition (Crew). A project's saved crew and which member each crew
// session is.
package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// CrewMembers returns a project's saved crew in order, or none when the
// project has never saved one.
func (s *Store) CrewMembers(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error) {
	rows, err := s.qr.ListCrewMembers(ctx, string(projectID))
	if err != nil {
		return nil, fmt.Errorf("read crew of project %s: %w", projectID, err)
	}
	crew := make([]domain.CrewMember, 0, len(rows))
	for _, row := range rows {
		// A damaged hint list reads as no hints rather than hiding the member.
		var hints []string
		if json.Unmarshal([]byte(row.CallWhen), &hints) != nil {
			hints = nil
		}
		crew = append(crew, domain.CrewMember{
			ID:           row.MemberID,
			Role:         domain.CrewRole(row.Role),
			Name:         row.Name,
			Look:         row.Look,
			Description:  row.Description,
			Instructions: row.Instructions,
			CallWhen:     hints,
			Access:       domain.CrewAccess(row.Access),
			Harness:      row.Harness,
			Model:        row.Model,
			BuiltIn:      row.BuiltIn == 1,
			ImportedFrom: row.ImportedFrom,
		})
	}
	return crew, nil
}

// ReplaceCrewMembers saves a project's whole crew in one transaction; the
// list's order is the crew's order.
func (s *Store) ReplaceCrewMembers(ctx context.Context, projectID domain.ProjectID, crew []domain.CrewMember) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "save crew of project "+string(projectID), func(q *gen.Queries) error {
		if err := q.DeleteCrewMembers(ctx, string(projectID)); err != nil {
			return err
		}
		for position, member := range crew {
			hints, err := json.Marshal(nonNilSlice(member.CallWhen))
			if err != nil {
				return err
			}
			if err := q.InsertCrewMember(ctx, gen.InsertCrewMemberParams{
				ProjectID:    string(projectID),
				MemberID:     member.ID,
				Position:     int64(position),
				Role:         string(member.Role),
				Name:         member.Name,
				Look:         member.Look,
				Description:  member.Description,
				Instructions: member.Instructions,
				CallWhen:     string(hints),
				Access:       string(member.Access),
				Harness:      member.Harness,
				Model:        member.Model,
				BuiltIn:      boolInt(member.BuiltIn),
				ImportedFrom: member.ImportedFrom,
			}); err != nil {
				return fmt.Errorf("member %s: %w", member.ID, err)
			}
		}
		return nil
	})
}

// RecordCrewSeat records which crew member a session is. Recording the same
// session again replaces its seat.
func (s *Store) RecordCrewSeat(ctx context.Context, sessionID domain.SessionID, projectID domain.ProjectID, memberID string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if err := s.qw.UpsertCrewSeat(ctx, gen.UpsertCrewSeatParams{SessionID: string(sessionID), ProjectID: string(projectID), MemberID: memberID}); err != nil {
		return fmt.Errorf("record crew seat of session %s: %w", sessionID, err)
	}
	return nil
}

// CrewSeat returns which crew member a session is; found is false for a
// session that isn't on a crew.
func (s *Store) CrewSeat(ctx context.Context, sessionID domain.SessionID) (projectID domain.ProjectID, memberID string, found bool, err error) {
	row, err := s.qr.GetCrewSeat(ctx, string(sessionID))
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", false, nil
	}
	if err != nil {
		return "", "", false, fmt.Errorf("read crew seat of session %s: %w", sessionID, err)
	}
	return domain.ProjectID(row.ProjectID), row.MemberID, true, nil
}
