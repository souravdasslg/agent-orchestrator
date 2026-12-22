// Fork addition (Specs): one-time move of crew F-n feature records into specs/features/.
package specs

import (
	"context"
	"fmt"
	"os"
	"slices"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

// MoveCrewFeaturesResult defines the MoveCrewFeaturesResult type.
type MoveCrewFeaturesResult struct {
	ProjectID    string   `json:"projectId"`
	MovedCount   int      `json:"movedCount"`
	CommitSHA    string   `json:"commitSha,omitempty"`
	Paths        []string `json:"paths"`
	AlreadyMoved bool     `json:"alreadyMoved,omitempty"`
}

// HasMovedCrewFeatures implements the HasMovedCrewFeatures operation.
func (s *Service) HasMovedCrewFeatures(ctx context.Context, projectID domain.ProjectID) bool {
	if s.store == nil {
		return false
	}
	entries, err := s.listIndex(ctx, projectID)
	return err == nil && len(entries) > 0
}

// MoveCrewFeatures implements the MoveCrewFeatures operation.
func (s *Service) MoveCrewFeatures(ctx context.Context, projectID, secret string) (MoveCrewFeaturesResult, error) {
	if !s.VerifyApprovalSecret(secret) {
		return MoveCrewFeaturesResult{}, apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can move crew feature records to specs/", nil)
	}
	root, err := s.resolveProjectRoot(ctx, projectID)
	if err != nil {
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

	unlock := s.lockWorktree(root)
	defer unlock()

	existingEntries, _ := s.ReindexProject(ctx, projectID)
	existingByID := make(map[string]bool, len(existingEntries))
	for _, e := range existingEntries {
		existingByID[e.FeatureID] = true
	}

	files := make(map[string]string)
	paths := make([]string, 0, len(records))
	usedPaths := make(map[string]bool)

	slices.SortFunc(records, func(a, b domain.CrewRecord) int {
		return a.Number - b.Number
	})

	pathAvailable := func(candidate string) bool {
		if usedPaths[candidate] {
			return false
		}
		absCandidate, err := resolveContainedPath(root, candidate)
		if err != nil {
			return false
		}
		_, statErr := os.Stat(absCandidate)
		return os.IsNotExist(statErr)
	}

	for _, rec := range records {
		fid := FormatFeatureID(rec.Number)
		if existingByID[fid] {
			continue
		}
		title := strings.TrimSpace(rec.Title)
		if title == "" {
			title = fid
		}
		slug := Slugify(title)
		relPath := FeatureFilePath("general", slug)
		if !pathAvailable(relPath) {
			baseCandidate := fmt.Sprintf("%s-%d", slug, rec.Number)
			relPath = FeatureFilePath("general", baseCandidate)
			for suffix := 2; !pathAvailable(relPath); suffix++ {
				relPath = FeatureFilePath("general", fmt.Sprintf("%s-%d", baseCandidate, suffix))
			}
		}
		usedPaths[relPath] = true

		status := Status(rec.Status)
		if !ValidStatus(string(status)) {
			status = StatusIdea
		}
		reqs := make([]Requirement, 0, len(rec.DoneWhen))
		reqNum := 0
		for _, line := range rec.DoneWhen {
			trimmed := strings.TrimSpace(line)
			if trimmed == "" {
				continue
			}
			reqNum++
			reqs = append(reqs, Requirement{
				ID:   FormatRequirementID(reqNum),
				Text: trimmed,
			})
		}

		doc := &SpecDoc{
			ID:           fid,
			Title:        title,
			Status:       status,
			Owner:        domain.CrewPMID,
			Why:          strings.TrimSpace(rec.Body),
			Requirements: reqs,
		}
		rendered := Format(doc)
		if _, parseErr := Parse(rendered); parseErr != nil {
			return MoveCrewFeaturesResult{}, parseErrToAPI(parseErr)
		}
		files[relPath] = rendered
		paths = append(paths, relPath)
	}

	if len(files) == 0 {
		return MoveCrewFeaturesResult{
			ProjectID:    projectID,
			MovedCount:   0,
			Paths:        []string{},
			AlreadyMoved: true,
		}, nil
	}

	commitMsg := fmt.Sprintf("spec: move %d feature records to specs/", len(files))
	sha, err := CommitSpecFilesInDir(ctx, root, files, commitMsg)
	if err != nil {
		return MoveCrewFeaturesResult{}, err
	}

	_, _ = s.ReindexProject(ctx, projectID)
	s.publish(projectID)

	return MoveCrewFeaturesResult{
		ProjectID:  projectID,
		MovedCount: len(files),
		CommitSHA:  sha,
		Paths:      paths,
	}, nil
}
