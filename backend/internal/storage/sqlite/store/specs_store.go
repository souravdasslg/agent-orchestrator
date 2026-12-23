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

// GetSpecIDs implements the GetSpecIDs operation.
func (s *Store) GetSpecIDs(ctx context.Context, projectID domain.ProjectID) (SpecIDState, error) {
	return getSpecIDs(ctx, s.qr, projectID)
}

func getSpecIDs(ctx context.Context, q *gen.Queries, projectID domain.ProjectID) (SpecIDState, error) {
	row, err := q.GetSpecIDs(ctx, string(projectID))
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

// raiseSpecIDs moves the high-water marks up to the given ones; it never lowers them.
func raiseSpecIDs(ctx context.Context, q *gen.Queries, ids SpecIDState, highestFeature int, highestReqs map[string]int, now time.Time) error {
	for fid, n := range highestReqs {
		ids.HighestReqByFeature[fid] = max(ids.HighestReqByFeature[fid], n)
	}
	reqMapJSON, err := json.Marshal(ids.HighestReqByFeature)
	if err != nil {
		return err
	}
	return q.UpsertSpecIDs(ctx, gen.UpsertSpecIDsParams{
		ProjectID:               string(ids.ProjectID),
		HighestFeatureNum:       int64(max(ids.HighestFeatureNum, highestFeature)),
		HighestReqByFeatureJson: string(reqMapJSON),
		UpdatedAt:               formatCrewTime(now),
	})
}
