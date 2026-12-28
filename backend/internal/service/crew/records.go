// Fork addition (Crew). PM records service: decisions (D-n), changes (C-n),
// features (F-n), user-source enforcement, and explicit export to <project>/docs/crew/.
package crew

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

// CreateRecordInput creates a new decision, change, or feature record.
type CreateRecordInput struct {
	Kind            domain.CrewRecordKind
	Title           string
	Status          string
	Body            string
	Rationale       string
	Rejected        []string
	DoneWhen        []string
	DecidedBy       domain.CrewDecidedBy
	SourceMessageID string
	JobID           string
	PRURL           string
	FeatureRefs     []string
	CallerSession   domain.SessionID
}

// UpdateRecordInput updates an existing PM record.
type UpdateRecordInput struct {
	Title           *string
	Status          *string
	Body            *string
	Rationale       *string
	Rejected        []string
	DoneWhen        []string
	DecidedBy       *domain.CrewDecidedBy
	SourceMessageID *string
	PRURL           *string
	FeatureRefs     []string
	SupersededBy    *string
	CallerSession   domain.SessionID
}

// ListRecords returns a project's PM records, optionally filtered by kind and status.
func (s *Service) ListRecords(ctx context.Context, projectID domain.ProjectID, kind domain.CrewRecordKind, status string) ([]domain.CrewRecord, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return nil, err
	}
	return s.store.ListCrewRecords(ctx, projectID, kind, strings.TrimSpace(status))
}

// CreateRecord creates a D-n, C-n, or F-n record, enforcing PM/user caller rules
// and requiring a user-authored or approval room message for user-decided decisions.
func (s *Service) CreateRecord(ctx context.Context, projectID domain.ProjectID, input CreateRecordInput) (domain.CrewRecord, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return domain.CrewRecord{}, err
	}
	if err := s.requirePMOrUser(ctx, projectID, input.CallerSession); err != nil {
		return domain.CrewRecord{}, err
	}
	if err := s.refuseMovedFeature(ctx, projectID, input.Kind); err != nil {
		return domain.CrewRecord{}, err
	}
	now := s.now()
	status := strings.TrimSpace(input.Status)
	if status == "" {
		status = defaultRecordStatus(input.Kind, input.DecidedBy)
	}
	rec := domain.CrewRecord{
		ID:              s.newID("rec"),
		ProjectID:       projectID,
		Kind:            input.Kind,
		Title:           strings.TrimSpace(input.Title),
		Status:          status,
		Body:            strings.TrimSpace(input.Body),
		Rationale:       strings.TrimSpace(input.Rationale),
		Rejected:        cleanStrings(input.Rejected),
		DoneWhen:        cleanStrings(input.DoneWhen),
		DecidedBy:       input.DecidedBy,
		SourceMessageID: strings.TrimSpace(input.SourceMessageID),
		JobID:           strings.TrimSpace(input.JobID),
		PRURL:           strings.TrimSpace(input.PRURL),
		FeatureRefs:     cleanStrings(input.FeatureRefs),
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	if err := s.validateRecordAndSource(ctx, projectID, rec); err != nil {
		return domain.CrewRecord{}, err
	}
	return s.store.CreateCrewRecord(ctx, rec)
}

func (s *Service) refuseMovedFeature(ctx context.Context, projectID domain.ProjectID, kind domain.CrewRecordKind) error {
	if kind != domain.CrewRecordFeature || s.featuresMovedToSpecs == nil || !s.featuresMovedToSpecs(ctx, projectID) {
		return nil
	}
	return apierr.Conflict("CREW_FEATURES_MOVED_TO_SPECS", "Feature records have moved to the Specs tab; propose changes through spec_propose instead", nil)
}

// UpdateRecord updates an existing PM record.
func (s *Service) UpdateRecord(ctx context.Context, projectID domain.ProjectID, recordID string, input UpdateRecordInput) (domain.CrewRecord, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return domain.CrewRecord{}, err
	}
	if err := s.requirePMOrUser(ctx, projectID, input.CallerSession); err != nil {
		return domain.CrewRecord{}, err
	}
	rec, found, err := s.store.GetCrewRecord(ctx, recordID)
	if err != nil {
		return domain.CrewRecord{}, err
	}
	if !found || rec.ProjectID != projectID {
		return domain.CrewRecord{}, apierr.NotFound("CREW_RECORD_NOT_FOUND", fmt.Sprintf("Unknown crew record %q", recordID))
	}
	if err := s.refuseMovedFeature(ctx, projectID, rec.Kind); err != nil {
		return domain.CrewRecord{}, err
	}
	if input.Title != nil {
		rec.Title = strings.TrimSpace(*input.Title)
	}
	if input.Status != nil {
		rec.Status = strings.TrimSpace(*input.Status)
	}
	if input.Body != nil {
		rec.Body = strings.TrimSpace(*input.Body)
	}
	if input.Rationale != nil {
		rec.Rationale = strings.TrimSpace(*input.Rationale)
	}
	if input.Rejected != nil {
		rec.Rejected = cleanStrings(input.Rejected)
	}
	if input.DoneWhen != nil {
		rec.DoneWhen = cleanStrings(input.DoneWhen)
	}
	if input.DecidedBy != nil {
		rec.DecidedBy = *input.DecidedBy
	}
	if input.SourceMessageID != nil {
		rec.SourceMessageID = strings.TrimSpace(*input.SourceMessageID)
	}
	if input.PRURL != nil {
		rec.PRURL = strings.TrimSpace(*input.PRURL)
	}
	if input.FeatureRefs != nil {
		rec.FeatureRefs = cleanStrings(input.FeatureRefs)
	}
	if input.SupersededBy != nil {
		rec.SupersededBy = strings.TrimSpace(*input.SupersededBy)
	}
	rec.UpdatedAt = s.now()
	if err := s.validateRecordAndSource(ctx, projectID, rec); err != nil {
		return domain.CrewRecord{}, err
	}
	if err := s.store.UpdateCrewRecord(ctx, rec); err != nil {
		return domain.CrewRecord{}, err
	}
	return rec, nil
}

// ExportRecords writes decisions.md, changes.md, and features.md under
// <project>/docs/crew/ only when explicitly requested by the user.
func (s *Service) ExportRecords(ctx context.Context, projectID domain.ProjectID) ([]string, error) {
	project, err := s.project(ctx, projectID)
	if err != nil {
		return nil, err
	}
	outDir := filepath.Join(project.Path, "docs", "crew")
	if err := os.MkdirAll(outDir, 0o750); err != nil {
		return nil, errors.Errorf("create %s: %w", outDir, err)
	}
	kinds := []struct {
		kind domain.CrewRecordKind
		file string
		head string
	}{
		{domain.CrewRecordDecision, "decisions.md", "# Decisions\n"},
		{domain.CrewRecordChange, "changes.md", "# Changes\n"},
		{domain.CrewRecordFeature, "features.md", "# Features\n"},
	}
	written := make([]string, 0, len(kinds))
	for _, spec := range kinds {
		recs, err := s.store.ListCrewRecords(ctx, projectID, spec.kind, "")
		if err != nil {
			return nil, err
		}
		var b strings.Builder
		b.WriteString(spec.head)
		for _, rec := range recs {
			fmt.Fprintf(&b, "\n## %s: %s (%s)\n", domain.CrewRecordCode(rec.Kind, rec.Number), rec.Title, rec.Status)
			if rec.Rationale != "" {
				fmt.Fprintf(&b, "- Why: %s\n", rec.Rationale)
			}
			if rec.DecidedBy != "" {
				fmt.Fprintf(&b, "- Decided by: %s\n", rec.DecidedBy)
			}
			if rec.SourceMessageID != "" {
				fmt.Fprintf(&b, "- Source message: %s\n", rec.SourceMessageID)
			}
			if len(rec.Rejected) > 0 {
				fmt.Fprintf(&b, "- Options turned down: %s\n", strings.Join(rec.Rejected, "; "))
			}
			if len(rec.DoneWhen) > 0 {
				b.WriteString("- Done when:\n")
				for _, check := range rec.DoneWhen {
					fmt.Fprintf(&b, "  - %s\n", check)
				}
			}
			if rec.PRURL != "" {
				fmt.Fprintf(&b, "- PR: %s\n", rec.PRURL)
			}
			if rec.Body != "" {
				fmt.Fprintf(&b, "\n%s\n", rec.Body)
			}
		}
		rel := filepath.ToSlash(filepath.Join("docs", "crew", spec.file))
		if err := os.WriteFile(filepath.Join(outDir, spec.file), []byte(b.String()), 0o600); err != nil {
			return nil, errors.Errorf("write %s: %w", rel, err)
		}
		written = append(written, rel)
	}
	return written, nil
}

func (s *Service) requirePMOrUser(ctx context.Context, projectID domain.ProjectID, callerSession domain.SessionID) error {
	if callerSession == "" {
		return nil
	}
	rec, ok, err := s.store.GetSession(ctx, callerSession)
	if err != nil {
		return err
	}
	if !ok || rec.ProjectID != projectID {
		return apierr.Forbidden("CREW_PM_ONLY", "Only the PM or the user on this project can write crew product records")
	}
	memberID, _, found, err := s.store.CrewSeatDetails(ctx, callerSession)
	if err != nil {
		return err
	}
	if !found || memberID != domain.CrewPMID {
		return apierr.Forbidden("CREW_PM_ONLY", "Only the PM or the user can write crew product records")
	}
	return nil
}

func (s *Service) validateRecordAndSource(ctx context.Context, projectID domain.ProjectID, rec domain.CrewRecord) error {
	var invalid *domain.CrewError
	if errors.As(domain.ValidateCrewRecord(rec), &invalid) {
		if rec.Kind == domain.CrewRecordDecision && rec.DecidedBy == domain.CrewDecidedByUser && rec.SourceMessageID == "" {
			return apierr.Invalid("CREW_DECISION_NEEDS_USER_SOURCE", invalid.Reason, nil)
		}
		return apierr.Invalid("CREW_INVALID", invalid.Reason, nil)
	}
	if rec.JobID != "" {
		job, jobFound, err := s.store.GetCrewJob(ctx, rec.JobID)
		if err != nil {
			return err
		}
		if !jobFound || job.ProjectID != projectID {
			return apierr.Invalid("CREW_INVALID", "Referenced crew job does not belong to this project", nil)
		}
	}
	if rec.Kind == domain.CrewRecordDecision && rec.DecidedBy == domain.CrewDecidedByUser {
		msg, found, err := s.store.GetCrewMessage(ctx, rec.SourceMessageID)
		if err != nil {
			return err
		}
		if !found {
			return apierr.Invalid("CREW_DECISION_NEEDS_USER_SOURCE", "Source message was not found", nil)
		}
		// Ensure source message belongs to a job in the same project.
		job, jobFound, err := s.store.GetCrewJob(ctx, msg.JobID)
		if err != nil {
			return err
		}
		if !jobFound || job.ProjectID != projectID {
			return apierr.Invalid("CREW_DECISION_NEEDS_USER_SOURCE", "Source message belongs to another project", nil)
		}
		if errors.As(domain.ValidateUserDecisionSource(rec, &msg), &invalid) {
			return apierr.Invalid("CREW_DECISION_NEEDS_USER_SOURCE", invalid.Reason, nil)
		}
	}
	return nil
}

func defaultRecordStatus(kind domain.CrewRecordKind, by domain.CrewDecidedBy) string {
	switch kind {
	case domain.CrewRecordDecision:
		if by != domain.CrewDecidedByNone {
			return "decided"
		}
		return "proposed"
	case domain.CrewRecordChange:
		return "changed"
	case domain.CrewRecordFeature:
		return "idea"
	default:
		return ""
	}
}
