// Fork addition (Specs): SQLite persistence for unified spec_requirement_state (requirement rows + feature-level rechecks).
package store

import (
	"context"
	"database/sql"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// SpecRequirementState defines the SpecRequirementState type.
type SpecRequirementState struct {
	ProjectID     domain.ProjectID `json:"projectId,omitempty"`
	FeatureID     string           `json:"featureId"`
	RequirementID string           `json:"requirementId"`
	State         string           `json:"state" enum:"unchecked,checked,recheck"`
	ProofPlanID   string           `json:"proofPlanId,omitempty"`
	ProofStepID   string           `json:"proofStepId,omitempty"`
	ProofCheckID  string           `json:"proofCheckId,omitempty"`
	ProofCommit   string           `json:"proofCommit,omitempty"`
	RecheckReason string           `json:"recheckReason,omitempty"`
	UpdatedAt     time.Time        `json:"updatedAt"`
}

// SpecFeatureRecheck defines the SpecFeatureRecheck type.
type SpecFeatureRecheck struct {
	ProjectID domain.ProjectID `json:"projectId,omitempty"`
	FeatureID string           `json:"featureId"`
	Reason    string           `json:"reason"`
	CreatedAt time.Time        `json:"createdAt"`
}

// UpsertSpecRequirementState implements the UpsertSpecRequirementState operation.
func (s *Store) UpsertSpecRequirementState(ctx context.Context, row SpecRequirementState) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return upsertSpecRequirementState(ctx, s.qw, row)
}

func upsertSpecRequirementState(ctx context.Context, q *gen.Queries, row SpecRequirementState) error {
	ts := row.UpdatedAt.UTC()
	if ts.IsZero() {
		ts = time.Now().UTC()
	}
	return q.UpsertSpecRequirementState(ctx, gen.UpsertSpecRequirementStateParams{
		ProjectID:     string(row.ProjectID),
		FeatureID:     row.FeatureID,
		RequirementID: row.RequirementID,
		State:         row.State,
		ProofPlanID:   row.ProofPlanID,
		ProofStepID:   row.ProofStepID,
		ProofCheckID:  row.ProofCheckID,
		ProofCommit:   row.ProofCommit,
		RecheckReason: row.RecheckReason,
		UpdatedAt:     formatCrewTime(ts),
	})
}

// ListSpecRequirementStatesByProject implements the ListSpecRequirementStatesByProject operation.
func (s *Store) ListSpecRequirementStatesByProject(ctx context.Context, projectID domain.ProjectID) ([]SpecRequirementState, error) {
	return listSpecRequirementStates(ctx, s.qr, projectID)
}

func listSpecRequirementStates(ctx context.Context, q *gen.Queries, projectID domain.ProjectID) ([]SpecRequirementState, error) {
	rows, err := q.ListSpecRequirementStatesByProject(ctx, string(projectID))
	if err != nil {
		return nil, errors.Errorf("list spec requirement states for %s: %w", projectID, err)
	}
	out := make([]SpecRequirementState, 0, len(rows))
	for _, r := range rows {
		out = append(out, SpecRequirementState{
			ProjectID:     domain.ProjectID(r.ProjectID),
			FeatureID:     r.FeatureID,
			RequirementID: r.RequirementID,
			State:         r.State,
			ProofPlanID:   r.ProofPlanID,
			ProofStepID:   r.ProofStepID,
			ProofCheckID:  r.ProofCheckID,
			ProofCommit:   r.ProofCommit,
			RecheckReason: r.RecheckReason,
			UpdatedAt:     parseCrewTime(r.UpdatedAt),
		})
	}
	return out, nil
}

// DeleteSpecFeatureRecheck implements the DeleteSpecFeatureRecheck operation.
func (s *Store) DeleteSpecFeatureRecheck(ctx context.Context, projectID domain.ProjectID, featureID string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.DeleteSpecFeatureRecheck(ctx, gen.DeleteSpecFeatureRecheckParams{
		ProjectID: string(projectID),
		FeatureID: featureID,
	})
}

// ListSpecFeatureRechecks implements the ListSpecFeatureRechecks operation.
func (s *Store) ListSpecFeatureRechecks(ctx context.Context, projectID domain.ProjectID) ([]SpecFeatureRecheck, error) {
	rows, err := s.qr.ListSpecFeatureRechecks(ctx, string(projectID))
	if err != nil {
		return nil, errors.Errorf("list spec feature rechecks for %s: %w", projectID, err)
	}
	out := make([]SpecFeatureRecheck, 0, len(rows))
	for _, r := range rows {
		out = append(out, SpecFeatureRecheck{
			ProjectID: domain.ProjectID(r.ProjectID),
			FeatureID: r.FeatureID,
			Reason:    r.RecheckReason,
			CreatedAt: parseCrewTime(r.UpdatedAt),
		})
	}
	return out, nil
}

// GetSpecCodeCheck returns the commit up to which changed files were compared with a project's rules, or "".
func (s *Store) GetSpecCodeCheck(ctx context.Context, projectID domain.ProjectID) (string, error) {
	commit, err := s.qr.GetSpecCodeCheck(ctx, string(projectID))
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return commit, err
}

// SetSpecCodeCheck remembers the commit up to which changed files were compared with a project's rules.
func (s *Store) SetSpecCodeCheck(ctx context.Context, projectID domain.ProjectID, commit string, at time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.SetSpecCodeCheck(ctx, gen.SetSpecCodeCheckParams{ProjectID: string(projectID), CommitSha: commit, UpdatedAt: formatCrewTime(at)})
}
