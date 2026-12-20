// Fork addition (Specs): SQLite persistence for monotonic F-n / R-n ID high-water marks.
package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// SpecIDState tracks monotonic F-n / R-n high-water marks per project.
type SpecIDState struct {
	ProjectID           domain.ProjectID
	HighestFeatureNum   int
	HighestReqByFeature map[string]int
	UpdatedAt           time.Time
}

// UpdateSpecIDs merges observed feature/requirement high-water marks monotonically.
func (s *Store) UpdateSpecIDs(ctx context.Context, projectID domain.ProjectID, highestFeature int, highestReqs map[string]int, now time.Time) error {
	if now.IsZero() {
		now = time.Now().UTC()
	} else {
		now = now.UTC()
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "update spec ids "+string(projectID), func(q *gen.Queries) error {
		mergedReqs := make(map[string]int, len(highestReqs))
		existing, err := q.GetSpecIDs(ctx, string(projectID))
		if err == nil {
			if int(existing.HighestFeatureNum) > highestFeature {
				highestFeature = int(existing.HighestFeatureNum)
			}
			if existing.HighestReqByFeatureJson != "" && existing.HighestReqByFeatureJson != "{}" {
				if err := json.Unmarshal([]byte(existing.HighestReqByFeatureJson), &mergedReqs); err != nil {
					return errors.Errorf("decode spec ids for %s: %w", projectID, err)
				}
			}
		} else if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		for fid, n := range highestReqs {
			if n > mergedReqs[fid] {
				mergedReqs[fid] = n
			}
		}
		reqMapJSON, err := json.Marshal(mergedReqs)
		if err != nil {
			return err
		}
		return q.UpsertSpecIDs(ctx, gen.UpsertSpecIDsParams{
			ProjectID:               string(projectID),
			HighestFeatureNum:       int64(highestFeature),
			HighestReqByFeatureJson: string(reqMapJSON),
			UpdatedAt:               formatCrewTime(now),
		})
	})
}

// GetSpecIDs implements the GetSpecIDs operation.
func (s *Store) GetSpecIDs(ctx context.Context, projectID domain.ProjectID) (SpecIDState, error) {
	row, err := s.qr.GetSpecIDs(ctx, string(projectID))
	if errors.Is(err, sql.ErrNoRows) {
		return SpecIDState{
			ProjectID:           projectID,
			HighestReqByFeature: map[string]int{},
		}, nil
	}
	if err != nil {
		return SpecIDState{}, errors.Errorf("get spec ids %s: %w", projectID, err)
	}
	reqMap := map[string]int{}
	if row.HighestReqByFeatureJson != "" && row.HighestReqByFeatureJson != "{}" {
		if err := json.Unmarshal([]byte(row.HighestReqByFeatureJson), &reqMap); err != nil {
			return SpecIDState{}, errors.Errorf("decode spec ids %s: %w", projectID, err)
		}
	}
	return SpecIDState{
		ProjectID:           domain.ProjectID(row.ProjectID),
		HighestFeatureNum:   int(row.HighestFeatureNum),
		HighestReqByFeature: reqMap,
		UpdatedAt:           parseCrewTime(row.UpdatedAt),
	}, nil
}
