// Fork addition (Specs): SQLite persistence for agent spec proposals.
package store

import (
	"context"
	"database/sql"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// SpecProposal defines the SpecProposal type.
type SpecProposal struct {
	ID           string           `json:"id"`
	ProjectID    domain.ProjectID `json:"projectId"`
	FeatureID    string           `json:"featureId"`
	RelPath      string           `json:"relPath"`
	Kind         string           `json:"kind"`
	BaseHash     string           `json:"baseHash,omitempty"`
	NewText      string           `json:"newText"`
	Summary      string           `json:"summary,omitempty"`
	Reason       string           `json:"reason,omitempty"`
	ProposedBy   string           `json:"proposedBy,omitempty"`
	PlanID       string           `json:"planId,omitempty"`
	State        string           `json:"state"`
	DecisionNote string           `json:"decisionNote,omitempty"`
	CreatedAt    time.Time        `json:"createdAt"`
	UpdatedAt    time.Time        `json:"updatedAt"`
	DecidedAt    *time.Time       `json:"decidedAt,omitempty"`
}

// InsertSpecProposal implements the InsertSpecProposal operation.
func (s *Store) InsertSpecProposal(ctx context.Context, p SpecProposal) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return insertSpecProposal(ctx, s.qw, p)
}

func insertSpecProposal(ctx context.Context, q *gen.Queries, p SpecProposal) error {
	return q.InsertSpecProposal(ctx, gen.InsertSpecProposalParams{
		ID:           p.ID,
		ProjectID:    string(p.ProjectID),
		FeatureID:    p.FeatureID,
		RelPath:      p.RelPath,
		Kind:         p.Kind,
		BaseHash:     p.BaseHash,
		NewText:      p.NewText,
		Summary:      p.Summary,
		Reason:       p.Reason,
		ProposedBy:   p.ProposedBy,
		PlanID:       nullableString(p.PlanID),
		State:        p.State,
		DecisionNote: p.DecisionNote,
		CreatedAt:    formatCrewTime(p.CreatedAt),
		UpdatedAt:    formatCrewTime(p.UpdatedAt),
		DecidedAt:    formatOptionalCrewTime(p.DecidedAt),
	})
}

// ReplaceSpecProposal saves a proposal in place of the ones its author still had open for the same feature.
func (s *Store) ReplaceSpecProposal(ctx context.Context, p SpecProposal) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "replace spec proposal", func(q *gen.Queries) error {
		if err := q.SupersedeEarlierSpecProposals(ctx, gen.SupersedeEarlierSpecProposalsParams{
			UpdatedAt: formatCrewTime(p.CreatedAt), ProjectID: string(p.ProjectID), FeatureID: p.FeatureID, ProposedBy: p.ProposedBy, PlanID: p.PlanID,
		}); err != nil {
			return err
		}
		return insertSpecProposal(ctx, q, p)
	})
}

// ReplacePlanProposals saves the proposals of a plan in place of the ones it still had open.
func (s *Store) ReplacePlanProposals(ctx context.Context, planID string, now time.Time, props []SpecProposal) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "replace plan proposals", func(q *gen.Queries) error {
		if err := q.SupersedePendingPlanProposals(ctx, gen.SupersedePendingPlanProposalsParams{
			UpdatedAt: formatCrewTime(now), PlanID: nullableString(planID),
		}); err != nil {
			return err
		}
		for _, p := range props {
			if err := insertSpecProposal(ctx, q, p); err != nil {
				return err
			}
		}
		return nil
	})
}

// GetSpecProposal implements the GetSpecProposal operation.
func (s *Store) GetSpecProposal(ctx context.Context, id string) (SpecProposal, bool, error) {
	row, err := s.qr.GetSpecProposal(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return SpecProposal{}, false, nil
	}
	if err != nil {
		return SpecProposal{}, false, errors.Errorf("get spec proposal %s: %w", id, err)
	}
	return specProposalFromGen(row), true, nil
}

// ListSpecProposalsByProject implements the ListSpecProposalsByProject operation.
func (s *Store) ListSpecProposalsByProject(ctx context.Context, projectID domain.ProjectID, stateFilter string) ([]SpecProposal, error) {
	rows, err := s.qr.ListSpecProposalsByProject(ctx, gen.ListSpecProposalsByProjectParams{
		ProjectID:   string(projectID),
		StateFilter: stateFilter,
	})
	if err != nil {
		return nil, errors.Errorf("list spec proposals for %s: %w", projectID, err)
	}
	out := make([]SpecProposal, 0, len(rows))
	for _, r := range rows {
		out = append(out, specProposalFromGen(r))
	}
	return out, nil
}

// ListSpecProposalsByPlan implements the ListSpecProposalsByPlan operation.
func (s *Store) ListSpecProposalsByPlan(ctx context.Context, planID string) ([]SpecProposal, error) {
	rows, err := s.qr.ListSpecProposalsByPlan(ctx, nullableString(planID))
	if err != nil {
		return nil, errors.Errorf("list spec proposals for plan %s: %w", planID, err)
	}
	out := make([]SpecProposal, 0, len(rows))
	for _, r := range rows {
		out = append(out, specProposalFromGen(r))
	}
	return out, nil
}

// ErrSpecProposalNotPending reports a decision on a proposal that is already decided or superseded.
var ErrSpecProposalNotPending = errors.New("spec proposal is not pending")

// RejectSpecProposal rejects a proposal that is still pending.
func (s *Store) RejectSpecProposal(ctx context.Context, id, note string, now time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return decideSpecProposal(ctx, s.qw, id, "rejected", note, now)
}

func decideSpecProposal(ctx context.Context, q *gen.Queries, id, state, note string, now time.Time) error {
	changed, err := q.DecidePendingSpecProposal(ctx, gen.DecidePendingSpecProposalParams{
		State:        state,
		DecisionNote: note,
		DecidedAt:    formatCrewTime(now),
		ID:           id,
	})
	if err != nil {
		return errors.Errorf("decide spec proposal %s: %w", id, err)
	}
	if changed == 0 {
		return ErrSpecProposalNotPending
	}
	return nil
}

func specProposalFromGen(row gen.SpecProposal) SpecProposal {
	return SpecProposal{
		ID:           row.ID,
		ProjectID:    domain.ProjectID(row.ProjectID),
		FeatureID:    row.FeatureID,
		RelPath:      row.RelPath,
		Kind:         row.Kind,
		BaseHash:     row.BaseHash,
		NewText:      row.NewText,
		Summary:      row.Summary,
		Reason:       row.Reason,
		ProposedBy:   row.ProposedBy,
		PlanID:       row.PlanID.String,
		State:        row.State,
		DecisionNote: row.DecisionNote,
		CreatedAt:    parseCrewTime(row.CreatedAt),
		UpdatedAt:    parseCrewTime(row.UpdatedAt),
		DecidedAt:    parseOptionalCrewTime(row.DecidedAt),
	}
}
