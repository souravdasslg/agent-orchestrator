// Fork addition (Specs): one-time move of crew F-n feature records into feature specs.
package specs

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

// MoveCrewFeaturesResult defines the MoveCrewFeaturesResult type.
type MoveCrewFeaturesResult struct {
	ProjectID    string   `json:"projectId"`
	MovedCount   int      `json:"movedCount"`
	Paths        []string `json:"paths"`
	AlreadyMoved bool     `json:"alreadyMoved,omitempty"`
}

// HasMovedCrewFeatures reports whether a project ever had feature specs, imported here or not.
func (s *Service) HasMovedCrewFeatures(ctx context.Context, projectID domain.ProjectID) bool {
	if s.store == nil {
		return false
	}
	ids, err := s.store.GetSpecIDs(ctx, projectID)
	return err == nil && ids.HighestFeatureNum > 0
}

// MoveCrewFeatures implements the MoveCrewFeatures operation.
func (s *Service) MoveCrewFeatures(ctx context.Context, projectID, secret string) (MoveCrewFeaturesResult, error) {
	if !s.VerifyApprovalSecret(secret) {
		return MoveCrewFeaturesResult{}, apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can move crew feature records to specs", nil)
	}
	if _, err := s.requireProject(ctx, projectID); err != nil {
		return MoveCrewFeaturesResult{}, err
	}
	pid := domain.ProjectID(projectID)

	records, err := s.store.ListCrewRecords(ctx, pid, domain.CrewRecordFeature, "")
	if err != nil {
		return MoveCrewFeaturesResult{}, err
	}
	if len(records) == 0 {
		return MoveCrewFeaturesResult{
			ProjectID:    projectID,
			MovedCount:   0,
			Paths:        []string{},
			AlreadyMoved: s.HasMovedCrewFeatures(ctx, pid),
		}, nil
	}

	slices.SortFunc(records, func(a, b domain.CrewRecord) int {
		return a.Number - b.Number
	})
	paths := []string{}
	err = s.write(ctx, projectID, func(w *specWrite) error {
		if len(w.specs) == 0 && w.ids.HighestFeatureNum > 0 {
			return apierr.New(apierr.KindConflict, "SPEC_NOT_IMPORTED", "This project already has specs that are not imported yet; import them from the Specs tab first", nil)
		}
		for _, rec := range records {
			fid := FormatFeatureID(rec.Number)
			if w.find(fid) >= 0 {
				continue
			}
			doc := crewFeatureDoc(fid, rec)
			relPath := freeCrewPath(w.specs, Slugify(doc.Title), rec.Number)
			content := Format(doc)
			doc, err := Parse(content)
			if err != nil {
				return parseErrToAPI(err)
			}
			if _, err := w.insert(relPath, content, "", domain.CrewPMID, doc); err != nil {
				return err
			}
			paths = append(paths, relPath)
		}
		return nil
	})
	if err != nil {
		return MoveCrewFeaturesResult{}, err
	}
	return MoveCrewFeaturesResult{
		ProjectID:    projectID,
		MovedCount:   len(paths),
		Paths:        paths,
		AlreadyMoved: len(paths) == 0,
	}, nil
}

func freeCrewPath(specs []currentSpec, slug string, number int) string {
	for suffix := 0; ; suffix++ {
		candidate := slug
		if suffix > 0 {
			candidate = fmt.Sprintf("%s-%d", slug, number)
		}
		if suffix > 1 {
			candidate = fmt.Sprintf("%s-%d", candidate, suffix)
		}
		if relPath, err := requireFreePath(FeatureFilePath("general", candidate), specs); err == nil {
			return relPath
		}
	}
}

func crewFeatureDoc(featureID string, rec domain.CrewRecord) *SpecDoc {
	title := strings.TrimSpace(rec.Title)
	if title == "" {
		title = featureID
	}
	status := Status(rec.Status)
	if !ValidStatus(rec.Status) {
		status = StatusIdea
	}
	reqs := make([]Requirement, 0, len(rec.DoneWhen))
	for _, line := range rec.DoneWhen {
		if text := strings.TrimSpace(line); text != "" {
			reqs = append(reqs, Requirement{ID: FormatRequirementID(len(reqs) + 1), Text: text})
		}
	}
	return &SpecDoc{
		ID:           featureID,
		Title:        title,
		Status:       status,
		Owner:        domain.CrewPMID,
		Why:          strings.TrimSpace(rec.Body),
		Requirements: reqs,
	}
}
