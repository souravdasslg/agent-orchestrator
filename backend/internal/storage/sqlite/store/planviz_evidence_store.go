// Fork addition (Plans): SQLite read queries for step evidence windows and check matching.
package store

import (
	"context"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// PlanvizCommandActivityRow defines the PlanvizCommandActivityRow type.
type PlanvizCommandActivityRow struct {
	ID            string
	Status        string
	Summary       string
	DetailJSON    string
	CommandOutput string
	CreatedAt     time.Time
	UpdatedAt     time.Time
}

// PlanvizTurnDiffRow defines the PlanvizTurnDiffRow type.
type PlanvizTurnDiffRow struct {
	ID          string
	RequestedAt time.Time
	CompletedAt *time.Time
	DiffJSON    string
}

// PlanvizUsageWindowSummary defines the PlanvizUsageWindowSummary type.
type PlanvizUsageWindowSummary struct {
	CostNanos    int64
	InputTokens  int64
	OutputTokens int64
}

// PlanvizPRCheckRow defines the PlanvizPRCheckRow type.
type PlanvizPRCheckRow struct {
	PRURL      string
	Name       string
	CommitHash string
	Status     string
	Conclusion string
	URL        string
	CreatedAt  time.Time
	HeadSHA    string
}

// ListSessionCommandActivitiesInWindow implements the ListSessionCommandActivitiesInWindow operation.
func (s *Store) ListSessionCommandActivitiesInWindow(
	ctx context.Context,
	sessionID domain.SessionID,
	since, until time.Time,
	limit int,
) ([]PlanvizCommandActivityRow, error) {
	if limit <= 0 {
		limit = 50
	}
	sid := sessionID
	rows, err := s.conversationReader(ctx).ListSessionCommandActivitiesInWindow(ctx, gen.ListSessionCommandActivitiesInWindowParams{
		SessionID: &sid,
		SinceIso:  since.UTC().Format("2006-01-02 15:04:05"),
		UntilIso:  until.UTC().Format("2006-01-02 15:04:05"),
		MaxRows:   int64(limit),
	})
	if err != nil {
		return nil, errors.Errorf("list command activities in window for %s: %w", sessionID, err)
	}
	out := make([]PlanvizCommandActivityRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, PlanvizCommandActivityRow{
			ID:            r.ID,
			Status:        string(r.Status),
			Summary:       r.Summary,
			DetailJSON:    r.DetailJson,
			CommandOutput: r.CommandOutput,
			CreatedAt:     r.CreatedAt.UTC(),
			UpdatedAt:     r.UpdatedAt.UTC(),
		})
	}
	return out, nil
}

// ListSessionTurnDiffsInWindow implements the ListSessionTurnDiffsInWindow operation.
func (s *Store) ListSessionTurnDiffsInWindow(
	ctx context.Context,
	sessionID domain.SessionID,
	since, until time.Time,
	limit int,
) ([]PlanvizTurnDiffRow, error) {
	if limit <= 0 {
		limit = 50
	}
	sid := sessionID
	rows, err := s.conversationReader(ctx).ListSessionTurnDiffsInWindow(ctx, gen.ListSessionTurnDiffsInWindowParams{
		SessionID: &sid,
		SinceIso:  since.UTC().Format("2006-01-02 15:04:05"),
		UntilIso:  until.UTC().Format("2006-01-02 15:04:05"),
		MaxRows:   int64(limit),
	})
	if err != nil {
		return nil, errors.Errorf("list turn diffs in window for %s: %w", sessionID, err)
	}
	out := make([]PlanvizTurnDiffRow, 0, len(rows))
	for _, r := range rows {
		var completed *time.Time
		if r.CompletedAt.Valid {
			ts := r.CompletedAt.Time.UTC()
			completed = &ts
		}
		out = append(out, PlanvizTurnDiffRow{
			ID:          r.ID,
			RequestedAt: r.RequestedAt.UTC(),
			CompletedAt: completed,
			DiffJSON:    r.DiffJson,
		})
	}
	return out, nil
}

// SumSessionUsageCostInWindow implements the SumSessionUsageCostInWindow operation.
func (s *Store) SumSessionUsageCostInWindow(
	ctx context.Context,
	sessionID domain.SessionID,
	since, until time.Time,
) (PlanvizUsageWindowSummary, error) {
	row, err := s.qr.SumSessionUsageCostInWindow(ctx, gen.SumSessionUsageCostInWindowParams{
		SessionID: sessionID,
		SinceIso:  since.UTC().Format("2006-01-02 15:04:05"),
		UntilIso:  until.UTC().Format("2006-01-02 15:04:05"),
	})
	if err != nil {
		return PlanvizUsageWindowSummary{}, errors.Errorf("sum usage cost in window for %s: %w", sessionID, err)
	}
	return PlanvizUsageWindowSummary{
		CostNanos:    row.TotalCostNanos,
		InputTokens:  row.TotalInputTokens,
		OutputTokens: row.TotalOutputTokens,
	}, nil
}

// ListPRChecksForSessionHead implements the ListPRChecksForSessionHead operation.
func (s *Store) ListPRChecksForSessionHead(ctx context.Context, sessionID domain.SessionID) ([]PlanvizPRCheckRow, error) {
	rows, err := s.qr.ListPRChecksForSessionHead(ctx, sessionID)
	if err != nil {
		return nil, errors.Errorf("list pr checks for session %s: %w", sessionID, err)
	}
	out := make([]PlanvizPRCheckRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, PlanvizPRCheckRow{
			PRURL:      r.PRURL,
			Name:       r.Name,
			CommitHash: r.CommitHash,
			Status:     string(r.Status),
			Conclusion: r.Conclusion,
			URL:        r.URL,
			CreatedAt:  r.CreatedAt.UTC(),
			HeadSHA:    r.HeadSha,
		})
	}
	return out, nil
}

// ListPRCommitsJSONForSession implements the ListPRCommitsJSONForSession operation.
func (s *Store) ListPRCommitsJSONForSession(ctx context.Context, sessionID domain.SessionID) ([]string, error) {
	rows, err := s.qr.ListPRDetailsForSession(ctx, sessionID)
	if err != nil {
		return nil, errors.Errorf("list pr details for session %s: %w", sessionID, err)
	}
	out := make([]string, 0, len(rows))
	for _, r := range rows {
		if r.Commits != "" && r.Commits != "[]" {
			out = append(out, r.Commits)
		}
	}
	return out, nil
}
