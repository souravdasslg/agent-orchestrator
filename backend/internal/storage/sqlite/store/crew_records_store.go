// Fork addition (Crew). Persistence for PM records: decisions (D-n), changes (C-n), features (F-n).
package store

import (
	"context"
	"database/sql"
	"encoding/json"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// CreateCrewRecord assigns the next per-project, per-kind number atomically and inserts the record.
func (s *Store) CreateCrewRecord(ctx context.Context, rec domain.CrewRecord) (domain.CrewRecord, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	var saved domain.CrewRecord
	err := s.inTx(ctx, "create crew record "+rec.ID, func(q *gen.Queries) error {
		num, err := q.NextCrewRecordNumber(ctx, gen.NextCrewRecordNumberParams{
			ProjectID: string(rec.ProjectID),
			Kind:      string(rec.Kind),
		})
		if err != nil {
			return err
		}
		rejectedJSON, _ := json.Marshal(nonNilSlice(rec.Rejected))
		doneWhenJSON, _ := json.Marshal(nonNilSlice(rec.DoneWhen))
		refsJSON, _ := json.Marshal(nonNilSlice(rec.FeatureRefs))
		createdAt := rec.CreatedAt.UTC()
		updatedAt := rec.UpdatedAt.UTC()
		if err := q.InsertCrewRecord(ctx, gen.InsertCrewRecordParams{
			ID:              rec.ID,
			ProjectID:       string(rec.ProjectID),
			Kind:            string(rec.Kind),
			Number:          num,
			Title:           rec.Title,
			Status:          rec.Status,
			Body:            rec.Body,
			Rationale:       rec.Rationale,
			RejectedJson:    string(rejectedJSON),
			DoneWhenJson:    string(doneWhenJSON),
			DecidedBy:       string(rec.DecidedBy),
			SourceMessageID: nullableString(rec.SourceMessageID),
			JobID:           nullableString(rec.JobID),
			PRURL:           rec.PRURL,
			FeatureRefsJson: string(refsJSON),
			SupersededBy:    rec.SupersededBy,
			CreatedAt:       formatCrewTime(createdAt),
			UpdatedAt:       formatCrewTime(updatedAt),
		}); err != nil {
			return err
		}
		saved = rec
		saved.Number = int(num)
		saved.Rejected = nonNilSlice(rec.Rejected)
		saved.DoneWhen = nonNilSlice(rec.DoneWhen)
		saved.FeatureRefs = nonNilSlice(rec.FeatureRefs)
		saved.CreatedAt = createdAt
		saved.UpdatedAt = updatedAt
		return nil
	})
	return saved, err
}

// GetCrewRecord reads one PM record by ID.
func (s *Store) GetCrewRecord(ctx context.Context, id string) (domain.CrewRecord, bool, error) {
	row, err := s.qr.GetCrewRecord(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.CrewRecord{}, false, nil
	}
	if err != nil {
		return domain.CrewRecord{}, false, errors.Errorf("get crew record %s: %w", id, err)
	}
	return crewRecordFromGen(row), true, nil
}

// ListCrewRecords lists project PM records filtered optionally by kind and status.
func (s *Store) ListCrewRecords(ctx context.Context, projectID domain.ProjectID, kind domain.CrewRecordKind, status string) ([]domain.CrewRecord, error) {
	rows, err := s.qr.ListCrewRecords(ctx, gen.ListCrewRecordsParams{
		ProjectID: string(projectID),
		Column2:   string(kind),
		Kind:      string(kind),
		Column4:   status,
		Status:    status,
	})
	if err != nil {
		return nil, errors.Errorf("list crew records for %s: %w", projectID, err)
	}
	out := make([]domain.CrewRecord, 0, len(rows))
	for _, row := range rows {
		out = append(out, crewRecordFromGen(row))
	}
	return out, nil
}

// UpdateCrewRecord updates mutable fields of an existing PM record.
func (s *Store) UpdateCrewRecord(ctx context.Context, rec domain.CrewRecord) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	rejectedJSON, _ := json.Marshal(nonNilSlice(rec.Rejected))
	doneWhenJSON, _ := json.Marshal(nonNilSlice(rec.DoneWhen))
	refsJSON, _ := json.Marshal(nonNilSlice(rec.FeatureRefs))
	return s.qw.UpdateCrewRecord(ctx, gen.UpdateCrewRecordParams{
		Title:           rec.Title,
		Status:          rec.Status,
		Body:            rec.Body,
		Rationale:       rec.Rationale,
		RejectedJson:    string(rejectedJSON),
		DoneWhenJson:    string(doneWhenJSON),
		DecidedBy:       string(rec.DecidedBy),
		SourceMessageID: nullableString(rec.SourceMessageID),
		JobID:           nullableString(rec.JobID),
		PRURL:           rec.PRURL,
		FeatureRefsJson: string(refsJSON),
		SupersededBy:    rec.SupersededBy,
		UpdatedAt:       formatCrewTime(rec.UpdatedAt),
		ID:              rec.ID,
	})
}

func crewRecordFromGen(row gen.CrewRecord) domain.CrewRecord {
	var rejected, doneWhen, refs []string
	if json.Unmarshal([]byte(row.RejectedJson), &rejected) != nil {
		rejected = nil
	}
	if json.Unmarshal([]byte(row.DoneWhenJson), &doneWhen) != nil {
		doneWhen = nil
	}
	if json.Unmarshal([]byte(row.FeatureRefsJson), &refs) != nil {
		refs = nil
	}
	return domain.CrewRecord{
		ID:              row.ID,
		ProjectID:       domain.ProjectID(row.ProjectID),
		Kind:            domain.CrewRecordKind(row.Kind),
		Number:          int(row.Number),
		Title:           row.Title,
		Status:          row.Status,
		Body:            row.Body,
		Rationale:       row.Rationale,
		Rejected:        nonNilSlice(rejected),
		DoneWhen:        nonNilSlice(doneWhen),
		DecidedBy:       domain.CrewDecidedBy(row.DecidedBy),
		SourceMessageID: row.SourceMessageID.String,
		JobID:           row.JobID.String,
		PRURL:           row.PRURL,
		FeatureRefs:     nonNilSlice(refs),
		SupersededBy:    row.SupersededBy,
		CreatedAt:       parseCrewTime(row.CreatedAt),
		UpdatedAt:       parseCrewTime(row.UpdatedAt),
	}
}
