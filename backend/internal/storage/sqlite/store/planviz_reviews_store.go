// Fork addition (Plans): SQLite persistence for planviz_plan_reviews.
package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// PlanReviewNote defines the PlanReviewNote type.
type PlanReviewNote struct {
	Kind   string `json:"kind" enum:"missing,extra,changed"`
	Text   string `json:"text"`
	StepID string `json:"stepId,omitempty"`
}

// PlanReviewRecord defines the PlanReviewRecord type.
type PlanReviewRecord struct {
	ID                string           `json:"id"`
	PlanID            string           `json:"planId"`
	ApprovedRevision  int              `json:"approvedRevision"`
	Harness           string           `json:"harness,omitempty"`
	ReviewerSessionID string           `json:"reviewerSessionId,omitempty"`
	Status            string           `json:"status" enum:"queued,running,completed,failed,cancelled"`
	Verdict           string           `json:"verdict,omitempty" enum:",matches,differs"`
	Summary           string           `json:"summary,omitempty"`
	Notes             []PlanReviewNote `json:"notes"`
	CreatedAt         time.Time        `json:"createdAt"`
	StartedAt         *time.Time       `json:"startedAt,omitempty"`
	EndedAt           *time.Time       `json:"endedAt,omitempty"`
}

// InsertPlanReview implements the InsertPlanReview operation.
func (s *Store) InsertPlanReview(ctx context.Context, rec PlanReviewRecord) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	notes := rec.Notes
	if notes == nil {
		notes = []PlanReviewNote{}
	}
	notesJSON, err := json.Marshal(notes)
	if err != nil {
		return err
	}
	if err := s.qw.InsertPlanReview(ctx, gen.InsertPlanReviewParams{
		ID:                rec.ID,
		PlanID:            rec.PlanID,
		ApprovedRevision:  int64(rec.ApprovedRevision),
		Harness:           rec.Harness,
		ReviewerSessionID: rec.ReviewerSessionID,
		Status:            rec.Status,
		Verdict:           rec.Verdict,
		Summary:           rec.Summary,
		NotesJson:         string(notesJSON),
		CreatedAt:         formatCrewTime(rec.CreatedAt),
		StartedAt:         formatOptionalCrewTime(rec.StartedAt),
		EndedAt:           formatOptionalCrewTime(rec.EndedAt),
	}); err != nil {
		return err
	}
	return nil
}

// UpdatePlanReview implements the UpdatePlanReview operation.
func (s *Store) UpdatePlanReview(ctx context.Context, rec PlanReviewRecord) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	notes := rec.Notes
	if notes == nil {
		notes = []PlanReviewNote{}
	}
	notesJSON, err := json.Marshal(notes)
	if err != nil {
		return err
	}
	return s.qw.UpdatePlanReview(ctx, gen.UpdatePlanReviewParams{
		ReviewerSessionID: rec.ReviewerSessionID,
		Status:            rec.Status,
		Verdict:           rec.Verdict,
		Summary:           rec.Summary,
		NotesJson:         string(notesJSON),
		StartedAt:         formatOptionalCrewTime(rec.StartedAt),
		EndedAt:           formatOptionalCrewTime(rec.EndedAt),
		ID:                rec.ID,
	})
}

// SetPlanReviewSessionID updates only the reviewer_session_id for a plan review row.
func (s *Store) SetPlanReviewSessionID(ctx context.Context, reviewID, reviewerSessionID string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.SetPlanReviewSessionID(ctx, gen.SetPlanReviewSessionIDParams{
		ReviewerSessionID: reviewerSessionID,
		ID:                reviewID,
	})
}

// GetLatestPlanReview implements the GetLatestPlanReview operation.
func (s *Store) GetLatestPlanReview(ctx context.Context, planID string) (PlanReviewRecord, bool, error) {
	row, err := s.qr.GetLatestPlanReview(ctx, planID)
	if errors.Is(err, sql.ErrNoRows) {
		return PlanReviewRecord{}, false, nil
	}
	if err != nil {
		return PlanReviewRecord{}, false, errors.Errorf("get latest plan review %s: %w", planID, err)
	}
	rec, err := planReviewFromGen(row)
	if err != nil {
		return PlanReviewRecord{}, false, err
	}
	return rec, true, nil
}

// GetLatestPlanReviewByReviewerSession resolves the latest review assigned to a reviewer session.
func (s *Store) GetLatestPlanReviewByReviewerSession(ctx context.Context, reviewerSessionID string) (PlanReviewRecord, bool, error) {
	if reviewerSessionID == "" {
		return PlanReviewRecord{}, false, nil
	}
	row, err := s.qr.GetLatestPlanReviewByReviewerSession(ctx, reviewerSessionID)
	if errors.Is(err, sql.ErrNoRows) {
		return PlanReviewRecord{}, false, nil
	}
	if err != nil {
		return PlanReviewRecord{}, false, errors.Errorf("get plan review for reviewer session %s: %w", reviewerSessionID, err)
	}
	rec, err := planReviewFromGen(row)
	if err != nil {
		return PlanReviewRecord{}, false, err
	}
	return rec, true, nil
}

// ListPlanReviews implements the ListPlanReviews operation.
func (s *Store) ListPlanReviews(ctx context.Context, planID string) ([]PlanReviewRecord, error) {
	rows, err := s.qr.ListPlanReviews(ctx, planID)
	if err != nil {
		return nil, errors.Errorf("list plan reviews %s: %w", planID, err)
	}
	out := make([]PlanReviewRecord, 0, len(rows))
	for _, r := range rows {
		rec, err := planReviewFromGen(r)
		if err != nil {
			return nil, err
		}
		out = append(out, rec)
	}
	return out, nil
}

func planReviewFromGen(row gen.PlanvizPlanReview) (PlanReviewRecord, error) {
	var notes []PlanReviewNote
	if row.NotesJson != "" && row.NotesJson != "[]" {
		if err := json.Unmarshal([]byte(row.NotesJson), &notes); err != nil {
			return PlanReviewRecord{}, errors.Errorf("decode plan review %s notes: %w", row.ID, err)
		}
	}
	if notes == nil {
		notes = []PlanReviewNote{}
	}
	return PlanReviewRecord{
		ID:                row.ID,
		PlanID:            row.PlanID,
		ApprovedRevision:  int(row.ApprovedRevision),
		Harness:           row.Harness,
		ReviewerSessionID: row.ReviewerSessionID,
		Status:            row.Status,
		Verdict:           row.Verdict,
		Summary:           row.Summary,
		Notes:             notes,
		CreatedAt:         parseCrewTime(row.CreatedAt),
		StartedAt:         parseOptionalCrewTime(row.StartedAt),
		EndedAt:           parseOptionalCrewTime(row.EndedAt),
	}, nil
}
