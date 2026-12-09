// Fork addition (Crew). Persistence for per-project crew rules (profile),
// pinned context items, and crew memory notes.
package store

import (
	"context"
	"database/sql"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// GetCrewProfile returns a project's crew rules and ordered pinned context.
// Returns an empty profile when none has been saved yet.
func (s *Store) GetCrewProfile(ctx context.Context, projectID domain.ProjectID) (domain.CrewProfile, error) {
	var prof domain.CrewProfile
	row, err := s.qr.GetCrewProfile(ctx, string(projectID))
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return domain.CrewProfile{}, errors.Errorf("get crew profile for %s: %w", projectID, err)
	}
	if err == nil {
		prof.Instructions = row.Instructions
		prof.UpdatedAt = parseCrewTime(row.UpdatedAt)
	}
	ctxRows, err := s.qr.ListCrewContext(ctx, string(projectID))
	if err != nil {
		return domain.CrewProfile{}, errors.Errorf("list crew context for %s: %w", projectID, err)
	}
	items := make([]domain.CrewContextItem, 0, len(ctxRows))
	for _, item := range ctxRows {
		items = append(items, domain.CrewContextItem{
			ID:       item.ItemID,
			Kind:     domain.CrewContextKind(item.Kind),
			Title:    item.Title,
			Target:   item.Target,
			Note:     item.Note,
			LinkKind: domain.CrewLinkKind(item.LinkKind),
		})
	}
	prof.Context = items
	return prof, nil
}

// PutCrewProfile atomically replaces a project's crew rules and pinned context.
func (s *Store) PutCrewProfile(ctx context.Context, projectID domain.ProjectID, profile domain.CrewProfile) (domain.CrewProfile, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	updatedAt := profile.UpdatedAt
	if updatedAt.IsZero() {
		updatedAt = time.Now().UTC()
	} else {
		updatedAt = updatedAt.UTC()
	}
	err := s.inTx(ctx, "put crew profile for "+string(projectID), func(q *gen.Queries) error {
		if err := q.UpsertCrewProfile(ctx, gen.UpsertCrewProfileParams{
			ProjectID:    string(projectID),
			Instructions: profile.Instructions,
			UpdatedAt:    formatCrewTime(updatedAt),
		}); err != nil {
			return err
		}
		if err := q.DeleteCrewContextForProject(ctx, string(projectID)); err != nil {
			return err
		}
		for pos, item := range profile.Context {
			if err := q.InsertCrewContext(ctx, gen.InsertCrewContextParams{
				ProjectID: string(projectID),
				ItemID:    item.ID,
				Position:  int64(pos),
				Kind:      string(item.Kind),
				Title:     item.Title,
				Target:    item.Target,
				Note:      item.Note,
				LinkKind:  string(item.LinkKind),
			}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return domain.CrewProfile{}, err
	}
	saved := profile
	saved.UpdatedAt = updatedAt
	if saved.Context == nil {
		saved.Context = []domain.CrewContextItem{}
	}
	return saved, nil
}

// CountCrewMemory returns how many memory notes (active and archived) a project stores.
func (s *Store) CountCrewMemory(ctx context.Context, projectID domain.ProjectID) (int, error) {
	n, err := s.qr.CountCrewMemoryForProject(ctx, string(projectID))
	if err != nil {
		return 0, errors.Errorf("count crew memory for %s: %w", projectID, err)
	}
	return int(n), nil
}

// CreateCrewMemory atomically assigns the next per-project M-n number and inserts a memory note.
func (s *Store) CreateCrewMemory(ctx context.Context, note domain.CrewMemoryNote) (domain.CrewMemoryNote, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	createdAt := note.CreatedAt
	if createdAt.IsZero() {
		createdAt = time.Now().UTC()
	} else {
		createdAt = createdAt.UTC()
	}
	updatedAt := note.UpdatedAt
	if updatedAt.IsZero() {
		updatedAt = createdAt
	} else {
		updatedAt = updatedAt.UTC()
	}
	var saved domain.CrewMemoryNote
	err := s.inTx(ctx, "create crew memory "+note.ID, func(q *gen.Queries) error {
		num, err := q.NextCrewMemoryNumber(ctx, string(note.ProjectID))
		if err != nil {
			return err
		}
		if err := q.InsertCrewMemory(ctx, gen.InsertCrewMemoryParams{
			ProjectID:      string(note.ProjectID),
			NoteID:         note.ID,
			Number:         num,
			Text:           note.Text,
			Source:         string(note.Source),
			SourceRecordID: nullableString(note.SourceRecordID),
			JobID:          nullableString(note.JobID),
			Pinned:         crewBoolToInt64(note.Pinned),
			Archived:       crewBoolToInt64(note.Archived),
			CreatedAt:      formatCrewTime(createdAt),
			UpdatedAt:      formatCrewTime(updatedAt),
		}); err != nil {
			return err
		}
		saved = note
		saved.Number = int(num)
		saved.CreatedAt = createdAt
		saved.UpdatedAt = updatedAt
		return nil
	})
	return saved, err
}

// GetCrewMemory fetches one memory note by project and note ID.
func (s *Store) GetCrewMemory(ctx context.Context, projectID domain.ProjectID, noteID string) (domain.CrewMemoryNote, bool, error) {
	row, err := s.qr.GetCrewMemory(ctx, gen.GetCrewMemoryParams{
		ProjectID: string(projectID),
		NoteID:    noteID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return domain.CrewMemoryNote{}, false, nil
	}
	if err != nil {
		return domain.CrewMemoryNote{}, false, errors.Errorf("get crew memory %s/%s: %w", projectID, noteID, err)
	}
	return crewMemoryFromGen(row), true, nil
}

// ListCrewMemory lists memory notes for a project (pinned first, then newest M-n).
func (s *Store) ListCrewMemory(ctx context.Context, projectID domain.ProjectID, includeArchived bool) ([]domain.CrewMemoryNote, error) {
	rows, err := s.qr.ListCrewMemory(ctx, gen.ListCrewMemoryParams{
		ProjectID: string(projectID),
		Column2:   crewBoolToInt64(includeArchived),
	})
	if err != nil {
		return nil, errors.Errorf("list crew memory for %s: %w", projectID, err)
	}
	out := make([]domain.CrewMemoryNote, 0, len(rows))
	for _, row := range rows {
		out = append(out, crewMemoryFromGen(row))
	}
	return out, nil
}

// UpdateCrewMemory updates text, pinned, archived, and updatedAt for one memory note.
func (s *Store) UpdateCrewMemory(ctx context.Context, note domain.CrewMemoryNote) (bool, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	updatedAt := note.UpdatedAt
	if updatedAt.IsZero() {
		updatedAt = time.Now().UTC()
	} else {
		updatedAt = updatedAt.UTC()
	}
	n, err := s.qw.UpdateCrewMemory(ctx, gen.UpdateCrewMemoryParams{
		Text:      note.Text,
		Pinned:    crewBoolToInt64(note.Pinned),
		Archived:  crewBoolToInt64(note.Archived),
		UpdatedAt: formatCrewTime(updatedAt),
		ProjectID: string(note.ProjectID),
		NoteID:    note.ID,
	})
	if err != nil {
		return false, errors.Errorf("update crew memory %s/%s: %w", note.ProjectID, note.ID, err)
	}
	return n > 0, nil
}

// DeleteCrewMemory permanently deletes one memory note.
func (s *Store) DeleteCrewMemory(ctx context.Context, projectID domain.ProjectID, noteID string) (bool, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	n, err := s.qw.DeleteCrewMemory(ctx, gen.DeleteCrewMemoryParams{
		ProjectID: string(projectID),
		NoteID:    noteID,
	})
	if err != nil {
		return false, errors.Errorf("delete crew memory %s/%s: %w", projectID, noteID, err)
	}
	return n > 0, nil
}

func crewBoolToInt64(b bool) int64 {
	if b {
		return 1
	}
	return 0
}

func crewMemoryFromGen(row gen.CrewMemory) domain.CrewMemoryNote {
	return domain.CrewMemoryNote{
		ID:             row.NoteID,
		ProjectID:      domain.ProjectID(row.ProjectID),
		Number:         int(row.Number),
		Text:           row.Text,
		Source:         domain.CrewMemorySource(row.Source),
		SourceRecordID: row.SourceRecordID.String,
		JobID:          row.JobID.String,
		Pinned:         row.Pinned != 0,
		Archived:       row.Archived != 0,
		CreatedAt:      parseCrewTime(row.CreatedAt),
		UpdatedAt:      parseCrewTime(row.UpdatedAt),
	}
}
