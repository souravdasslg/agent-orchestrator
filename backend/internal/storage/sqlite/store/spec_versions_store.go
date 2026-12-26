// Fork addition (Specs): SQLite persistence for feature specs, one row per saved version.
package store

import (
	"context"
	"database/sql"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// SpecVersion is one saved version of a feature spec. An empty author means the user.
type SpecVersion struct {
	ProjectID domain.ProjectID
	FeatureID string
	Version   int
	RelPath   string
	Content   string
	Hash      string
	Summary   string
	Author    string
	CreatedAt time.Time
}

// SpecSnapshot is what a spec change is decided on, read inside the transaction that saves it.
type SpecSnapshot struct {
	Current []SpecVersion
	IDs     SpecIDState
	States  []SpecRequirementState
}

// SpecChanges is everything one spec change saves.
type SpecChanges struct {
	Versions          []SpecVersion
	HighestFeature    int
	HighestReqs       map[string]int
	States            []SpecRequirementState
	AcceptedProposals []string
}

// MutateSpecs reads a project's specs, lets fn decide the changes, and saves them all or none.
func (s *Store) MutateSpecs(ctx context.Context, projectID domain.ProjectID, now time.Time, fn func(SpecSnapshot) (SpecChanges, error)) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "change specs of "+string(projectID), func(q *gen.Queries) error {
		current, err := listCurrentSpecs(ctx, q, projectID)
		if err != nil {
			return err
		}
		ids, err := getSpecIDs(ctx, q, projectID)
		if err != nil {
			return err
		}
		states, err := listSpecRequirementStates(ctx, q, projectID)
		if err != nil {
			return err
		}
		changes, err := fn(SpecSnapshot{Current: current, IDs: ids, States: states})
		if err != nil {
			return err
		}
		for _, v := range changes.Versions {
			if err := q.InsertSpecVersion(ctx, gen.InsertSpecVersionParams{
				ProjectID: string(projectID),
				FeatureID: v.FeatureID,
				Version:   int64(v.Version),
				RelPath:   v.RelPath,
				Content:   v.Content,
				Hash:      v.Hash,
				Summary:   v.Summary,
				Author:    v.Author,
				CreatedAt: formatCrewTime(now),
			}); err != nil {
				return errors.Errorf("save %s v%d: %w", v.FeatureID, v.Version, err)
			}
		}
		if len(changes.Versions) > 0 || changes.HighestFeature > ids.HighestFeatureNum {
			if err := raiseSpecIDs(ctx, q, ids, changes.HighestFeature, changes.HighestReqs, now); err != nil {
				return err
			}
		}
		for _, st := range changes.States {
			if err := upsertSpecRequirementState(ctx, q, st); err != nil {
				return err
			}
		}
		for _, id := range changes.AcceptedProposals {
			if err := decideSpecProposal(ctx, q, id, "accepted", "", now); err != nil {
				return err
			}
		}
		return nil
	})
}

// ListCurrentSpecs returns the current version of every feature spec, ordered by path.
func (s *Store) ListCurrentSpecs(ctx context.Context, projectID domain.ProjectID) ([]SpecVersion, error) {
	return listCurrentSpecs(ctx, s.qr, projectID)
}

// GetCurrentSpec returns the current version of one feature spec.
func (s *Store) GetCurrentSpec(ctx context.Context, projectID domain.ProjectID, featureID string) (SpecVersion, bool, error) {
	row, err := s.qr.GetCurrentSpec(ctx, gen.GetCurrentSpecParams{ProjectID: string(projectID), FeatureID: featureID})
	if errors.Is(err, sql.ErrNoRows) {
		return SpecVersion{}, false, nil
	}
	if err != nil {
		return SpecVersion{}, false, errors.Errorf("get %s: %w", featureID, err)
	}
	return specVersionFromGen(row), true, nil
}

func listCurrentSpecs(ctx context.Context, q *gen.Queries, projectID domain.ProjectID) ([]SpecVersion, error) {
	rows, err := q.ListCurrentSpecs(ctx, string(projectID))
	if err != nil {
		return nil, errors.Errorf("list specs of %s: %w", projectID, err)
	}
	out := make([]SpecVersion, 0, len(rows))
	for _, r := range rows {
		out = append(out, specVersionFromGen(r))
	}
	return out, nil
}

var (
	specTitle   = regexp.MustCompile(`(?m)^title:[ \t]*(.+?)[ \t]*$`)
	specRetired = regexp.MustCompile(`(?m)^status:[ \t]*retired[ \t]*$`)
)

// ListSpecTitles names a project's features like "F-1 Login", by number and without the retired ones.
func (s *Store) ListSpecTitles(ctx context.Context, projectID domain.ProjectID) ([]string, error) {
	specs, err := s.ListCurrentSpecs(ctx, projectID)
	if err != nil {
		return nil, err
	}
	sort.SliceStable(specs, func(i, j int) bool {
		a, b := specs[i].FeatureID, specs[j].FeatureID
		return len(a) < len(b) || len(a) == len(b) && a < b
	})
	out := make([]string, 0, len(specs))
	for _, spec := range specs {
		front, _, _ := strings.Cut(strings.TrimPrefix(spec.Content, "---"), "\n---")
		title := specTitle.FindStringSubmatch(front)
		if title == nil || specRetired.MatchString(front) {
			continue
		}
		out = append(out, spec.FeatureID+" "+strings.Trim(title[1], `"'`))
	}
	return out, nil
}

// ListSpecVersions returns a spec's versions without their text, newest first.
func (s *Store) ListSpecVersions(ctx context.Context, projectID domain.ProjectID, relPath string) ([]SpecVersion, error) {
	rows, err := s.qr.ListSpecVersionsByPath(ctx, gen.ListSpecVersionsByPathParams{ProjectID: string(projectID), RelPath: relPath})
	if err != nil {
		return nil, errors.Errorf("list versions of %s: %w", relPath, err)
	}
	out := make([]SpecVersion, 0, len(rows))
	for _, r := range rows {
		out = append(out, SpecVersion{
			ProjectID: projectID,
			RelPath:   relPath,
			Version:   int(r.Version),
			Summary:   r.Summary,
			Author:    r.Author,
			CreatedAt: parseCrewTime(r.CreatedAt),
		})
	}
	return out, nil
}

// GetSpecVersion returns one version of the spec at relPath; version 0 is the current one.
func (s *Store) GetSpecVersion(ctx context.Context, projectID domain.ProjectID, relPath string, version int) (SpecVersion, bool, error) {
	row, err := s.qr.GetSpecVersionByPath(ctx, gen.GetSpecVersionByPathParams{
		ProjectID: string(projectID),
		RelPath:   relPath,
		Version:   int64(version),
	})
	if errors.Is(err, sql.ErrNoRows) {
		return SpecVersion{}, false, nil
	}
	if err != nil {
		return SpecVersion{}, false, errors.Errorf("get %s v%d: %w", relPath, version, err)
	}
	return specVersionFromGen(row), true, nil
}

func specVersionFromGen(r gen.SpecVersion) SpecVersion {
	return SpecVersion{
		ProjectID: domain.ProjectID(r.ProjectID),
		FeatureID: r.FeatureID,
		Version:   int(r.Version),
		RelPath:   r.RelPath,
		Content:   r.Content,
		Hash:      r.Hash,
		Summary:   r.Summary,
		Author:    r.Author,
		CreatedAt: parseCrewTime(r.CreatedAt),
	}
}
