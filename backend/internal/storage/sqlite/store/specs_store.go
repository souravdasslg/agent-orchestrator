// Fork addition (Specs): SQLite persistence for project spec index and monotonic ID high-water marks.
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

// SpecIndexEntry defines the SpecIndexEntry type.
type SpecIndexEntry struct {
	ProjectID    domain.ProjectID
	FeatureID    string
	RelPath      string
	Area         string
	Slug         string
	Title        string
	Status       string
	Owner        string
	PartOf       string
	Needs        []string
	Replaces     []string
	Requirements []SpecIndexRequirement
	FileHash     string
	LastCommit   string
	LastCommitAt *time.Time
	Dirty        bool
	UpdatedAt    time.Time
}

// SpecIndexRequirement defines the SpecIndexRequirement type.
type SpecIndexRequirement struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

// SpecIDState defines the SpecIDState type.
type SpecIDState struct {
	ProjectID           domain.ProjectID
	HighestFeatureNum   int
	HighestReqByFeature map[string]int
	UpdatedAt           time.Time
}

// ReplaceSpecIndex implements the ReplaceSpecIndex operation.
func (s *Store) ReplaceSpecIndex(ctx context.Context, projectID domain.ProjectID, entries []SpecIndexEntry, highestFeature int, highestReqs map[string]int, now time.Time) error {
	if now.IsZero() {
		now = time.Now().UTC()
	} else {
		now = now.UTC()
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "replace spec index "+string(projectID), func(q *gen.Queries) error {
		if err := q.DeleteSpecIndexForProject(ctx, string(projectID)); err != nil {
			return err
		}
		for _, entry := range entries {
			needsJSON, err := json.Marshal(nonNilSlice(entry.Needs))
			if err != nil {
				return err
			}
			replacesJSON, err := json.Marshal(nonNilSlice(entry.Replaces))
			if err != nil {
				return err
			}
			reqs := entry.Requirements
			if reqs == nil {
				reqs = []SpecIndexRequirement{}
			}
			reqsJSON, err := json.Marshal(reqs)
			if err != nil {
				return err
			}
			var dirtyInt int64
			if entry.Dirty {
				dirtyInt = 1
			}
			if err := q.UpsertSpecIndexRow(ctx, gen.UpsertSpecIndexRowParams{
				ProjectID:        string(projectID),
				FeatureID:        entry.FeatureID,
				RelPath:          entry.RelPath,
				Area:             entry.Area,
				Slug:             entry.Slug,
				Title:            entry.Title,
				Status:           entry.Status,
				Owner:            entry.Owner,
				PartOf:           entry.PartOf,
				NeedsJson:        string(needsJSON),
				ReplacesJson:     string(replacesJSON),
				RequirementsJson: string(reqsJSON),
				FileHash:         entry.FileHash,
				LastCommit:       entry.LastCommit,
				LastCommitAt:     formatOptionalCrewTime(entry.LastCommitAt),
				Dirty:            dirtyInt,
				UpdatedAt:        formatCrewTime(now),
			}); err != nil {
				return err
			}
		}

		mergedReqs := make(map[string]int, len(highestReqs))
		existing, err := q.GetSpecIDs(ctx, string(projectID))
		if err == nil {
			if int(existing.HighestFeatureNum) > highestFeature {
				highestFeature = int(existing.HighestFeatureNum)
			}
			_ = json.Unmarshal([]byte(existing.HighestReqByFeatureJson), &mergedReqs)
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

// ListSpecIndex implements the ListSpecIndex operation.
func (s *Store) ListSpecIndex(ctx context.Context, projectID domain.ProjectID) ([]SpecIndexEntry, error) {
	rows, err := s.qr.ListSpecIndex(ctx, string(projectID))
	if err != nil {
		return nil, errors.Errorf("list spec index for %s: %w", projectID, err)
	}
	out := make([]SpecIndexEntry, 0, len(rows))
	for _, row := range rows {
		out = append(out, specIndexFromGen(row))
	}
	return out, nil
}

// GetSpecIndexByFeature implements the GetSpecIndexByFeature operation.
func (s *Store) GetSpecIndexByFeature(ctx context.Context, projectID domain.ProjectID, featureID string) (SpecIndexEntry, bool, error) {
	row, err := s.qr.GetSpecIndexByFeature(ctx, gen.GetSpecIndexByFeatureParams{
		ProjectID: string(projectID),
		FeatureID: featureID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return SpecIndexEntry{}, false, nil
	}
	if err != nil {
		return SpecIndexEntry{}, false, errors.Errorf("get spec index %s/%s: %w", projectID, featureID, err)
	}
	return specIndexFromGen(row), true, nil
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
	_ = json.Unmarshal([]byte(row.HighestReqByFeatureJson), &reqMap)
	return SpecIDState{
		ProjectID:           domain.ProjectID(row.ProjectID),
		HighestFeatureNum:   int(row.HighestFeatureNum),
		HighestReqByFeature: reqMap,
		UpdatedAt:           parseCrewTime(row.UpdatedAt),
	}, nil
}

func specIndexFromGen(row gen.SpecIndex) SpecIndexEntry {
	var needs, replaces []string
	var reqs []SpecIndexRequirement
	_ = json.Unmarshal([]byte(row.NeedsJson), &needs)
	_ = json.Unmarshal([]byte(row.ReplacesJson), &replaces)
	_ = json.Unmarshal([]byte(row.RequirementsJson), &reqs)
	if reqs == nil {
		reqs = []SpecIndexRequirement{}
	}
	return SpecIndexEntry{
		ProjectID:    domain.ProjectID(row.ProjectID),
		FeatureID:    row.FeatureID,
		RelPath:      row.RelPath,
		Area:         row.Area,
		Slug:         row.Slug,
		Title:        row.Title,
		Status:       row.Status,
		Owner:        row.Owner,
		PartOf:       row.PartOf,
		Needs:        nonNilSlice(needs),
		Replaces:     nonNilSlice(replaces),
		Requirements: reqs,
		FileHash:     row.FileHash,
		LastCommit:   row.LastCommit,
		LastCommitAt: parseOptionalCrewTime(row.LastCommitAt),
		Dirty:        row.Dirty != 0,
		UpdatedAt:    parseCrewTime(row.UpdatedAt),
	}
}
