// Fork addition (Crew). A project's saved crew and which member each crew
// session is.
package store

import (
	"context"
	"database/sql"
	"encoding/json"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// CrewMembers returns a project's saved crew in order, or none when the
// project has never saved one.
func (s *Store) CrewMembers(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error) {
	rows, err := s.qr.ListCrewMembers(ctx, string(projectID))
	if err != nil {
		return nil, errors.Errorf("read crew of project %s: %w", projectID, err)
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
			Harness:      domain.AgentHarness(row.Harness),
			Model:        row.Model,
			Effort:       row.Effort,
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
			hints, _ := json.Marshal(nonNilSlice(member.CallWhen)) // A list of strings always encodes.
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
				Harness:      string(member.Harness),
				Model:        member.Model,
				Effort:       member.Effort,
				ImportedFrom: member.ImportedFrom,
			}); err != nil {
				return errors.Errorf("member %s: %w", member.ID, err)
			}
		}
		return nil
	})
}

// RecordCrewSeat records which member of its project's crew a session is.
// Recording the same session again replaces its seat rather than failing.
func (s *Store) RecordCrewSeat(ctx context.Context, sessionID domain.SessionID, memberID string) error {
	return s.RecordCrewJobSeat(ctx, sessionID, memberID, "")
}

// RecordCrewJobSeat records a session's crew member and optional job id.
func (s *Store) RecordCrewJobSeat(ctx context.Context, sessionID domain.SessionID, memberID, jobID string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	var nullJob sql.NullString
	if jobID != "" {
		nullJob = sql.NullString{String: jobID, Valid: true}
	}
	if err := s.qw.UpsertCrewSeat(ctx, gen.UpsertCrewSeatParams{
		SessionID: string(sessionID),
		MemberID:  memberID,
		JobID:     nullJob,
	}); err != nil {
		return errors.Errorf("record crew seat of session %s: %w", sessionID, err)
	}
	return nil
}

// CrewSeat returns which member of its project's crew a session is; found is
// false for a session that isn't on a crew.
func (s *Store) CrewSeat(ctx context.Context, sessionID domain.SessionID) (memberID string, found bool, err error) {
	memberID, _, found, err = s.CrewSeatDetails(ctx, sessionID)
	return memberID, found, err
}

// CrewSeatDetails returns a session's crew member id and optional job id.
func (s *Store) CrewSeatDetails(ctx context.Context, sessionID domain.SessionID) (memberID, jobID string, found bool, err error) {
	row, err := s.qr.GetCrewSeat(ctx, string(sessionID))
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", false, nil
	}
	if err != nil {
		return "", "", false, errors.Errorf("read crew seat of session %s: %w", sessionID, err)
	}
	return row.MemberID, row.JobID.String, true, nil
}
