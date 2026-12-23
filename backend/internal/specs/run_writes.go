// Fork addition (Specs): reserving ids for a run of agents and saving what it wrote.
package specs

import (
	"context"
	"fmt"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

// NewFeature is a feature that needs an id and a path.
type NewFeature struct {
	Title string
	Area  string
}

// ReservedFeature is an id and path nothing else can take any more.
type ReservedFeature struct {
	FeatureID string
	Area      string
	RelPath   string
}

// RunSpec is one spec a run wrote. An empty BaseHash means a new feature.
type RunSpec struct {
	FeatureID string
	RelPath   string
	Content   string
	BaseHash  string
}

// ReserveFeatures gives every feature the next free id and a free path. taken are paths that are spoken for.
func (s *Service) ReserveFeatures(ctx context.Context, projectID string, features []NewFeature, taken []string) ([]ReservedFeature, error) {
	var out []ReservedFeature
	err := s.write(ctx, projectID, func(w *specWrite) error {
		used := make(map[string]bool, len(w.specs)+len(taken))
		for _, spec := range w.specs {
			used[spec.RelPath] = true
		}
		for _, path := range taken {
			used[path] = true
		}
		highest := w.ids.HighestFeatureNum
		out = make([]ReservedFeature, 0, len(features))
		for _, f := range features {
			highest++
			path := defaultFeaturePath(f.Area, "", f.Title)
			for n := 2; used[path]; n++ {
				path = defaultFeaturePath(f.Area, fmt.Sprintf("%s-%d", f.Title, n), "")
			}
			used[path] = true
			area, _, pathErr := ValidateFeaturePath(path)
			if pathErr != nil {
				return pathErr
			}
			out = append(out, ReservedFeature{FeatureID: FormatFeatureID(highest), Area: area, RelPath: path})
		}
		w.changes.HighestFeature = highest
		return nil
	})
	return out, err
}

// ReleaseFeatures gives back the ids above base that a run reserved, when they are still the newest.
func (s *Service) ReleaseFeatures(ctx context.Context, projectID string, base, reserved int) error {
	return s.store.ReleaseSpecFeatureIDs(ctx, domain.ProjectID(projectID), base, reserved)
}

// HighestFeature is the highest feature number the project has used.
func (s *Service) HighestFeature(ctx context.Context, projectID string) (int, error) {
	ids, err := s.store.GetSpecIDs(ctx, domain.ProjectID(projectID))
	return ids.HighestFeatureNum, err
}

// SaveRun saves what the user kept of a run, all or none.
func (s *Service) SaveRun(ctx context.Context, projectID string, kept []RunSpec, summary, secret string) error {
	if !s.VerifyApprovalSecret(secret) {
		return apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can save specs", nil)
	}
	return s.write(ctx, projectID, func(w *specWrite) error {
		for _, spec := range kept {
			doc, err := Parse(spec.Content)
			if err != nil {
				return parseErrToAPI(err)
			}
			if spec.BaseHash == "" {
				if _, err := w.insert(spec.RelPath, spec.Content, summary, "agents", doc); err != nil {
					return err
				}
				continue
			}
			current, ok := findSpec(w.specs, spec.FeatureID)
			if !ok || current.Hash != spec.BaseHash {
				return apierr.New(apierr.KindConflict, "SPEC_STALE", fmt.Sprintf("%s changed while its short version was written. Leave it out, or run it again.", spec.FeatureID), nil)
			}
			if _, err := w.edit(spec.FeatureID, spec.Content, summary, "agents"); err != nil {
				return err
			}
		}
		return nil
	})
}

// CurrentSpec is the text of a spec as it is now.
type CurrentSpec struct {
	FeatureID string
	RelPath   string
	Area      string
	Hash      string
	Content   string
	Doc       *SpecDoc
}

// CurrentSpecs returns every spec of a project as it is now.
func (s *Service) CurrentSpecs(ctx context.Context, projectID string) ([]CurrentSpec, error) {
	specs, err := s.currentSpecs(ctx, domain.ProjectID(projectID))
	if err != nil {
		return nil, err
	}
	out := make([]CurrentSpec, 0, len(specs))
	for _, spec := range specs {
		area, _, _ := ValidateFeaturePath(spec.RelPath)
		out = append(out, CurrentSpec{FeatureID: spec.FeatureID, RelPath: spec.RelPath, Area: area, Hash: spec.Hash, Content: spec.Content, Doc: spec.doc})
	}
	return out, nil
}
