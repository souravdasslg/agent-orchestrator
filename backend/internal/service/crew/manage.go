// Fork addition (Crew). Service operations for per-project crew rules,
// pinned context, crew memory notes, and copying crew configuration between projects.
package crew

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

// CrewCopyPart selects which parts of a source project's crew to copy.
type CrewCopyPart string

// Supported parts for CopyCrew. Memory is intentionally excluded.
const (
	CrewCopyMembers CrewCopyPart = "members"
	CrewCopyRules   CrewCopyPart = "rules"
	CrewCopyContext CrewCopyPart = "context"
)

// CreateMemoryInput creates one crew memory note (by the user or the PM seat).
type CreateMemoryInput struct {
	Text           string
	SourceRecordID string
	JobID          string
	Pinned         bool
	CallerSession  domain.SessionID
}

// UpdateMemoryInput patches mutable fields on an existing crew memory note.
type UpdateMemoryInput struct {
	Text     *string
	Pinned   *bool
	Archived *bool
}

// CopyCrewInput names the source project and parts to copy into the target project.
type CopyCrewInput struct {
	FromProjectID domain.ProjectID
	Parts         []CrewCopyPart
}

// CopyCrewResult returns the destination project's resulting members and profile.
type CopyCrewResult struct {
	Members []domain.CrewMember
	Profile domain.CrewProfile
}

// GetProfile reads a project's crew rules and pinned context.
func (s *Service) GetProfile(ctx context.Context, projectID domain.ProjectID) (domain.CrewProfile, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return domain.CrewProfile{}, err
	}
	return s.store.GetCrewProfile(ctx, projectID)
}

// PutProfile validates and replaces a project's crew rules and pinned context.
func (s *Service) PutProfile(ctx context.Context, projectID domain.ProjectID, input domain.CrewProfile) (domain.CrewProfile, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return domain.CrewProfile{}, err
	}
	normalized, err := domain.NormalizeAndValidateCrewProfile(input)
	if err != nil {
		var invalid *domain.CrewError
		if errors.As(err, &invalid) {
			return domain.CrewProfile{}, apierr.Invalid("CREW_INVALID", invalid.Reason, nil)
		}
		return domain.CrewProfile{}, err
	}
	normalized.UpdatedAt = s.now()
	return s.store.PutCrewProfile(ctx, projectID, normalized)
}

// ListMemory returns a project's crew memory notes (pinned first, newest M-n first).
func (s *Service) ListMemory(ctx context.Context, projectID domain.ProjectID, includeArchived bool) ([]domain.CrewMemoryNote, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return nil, err
	}
	return s.store.ListCrewMemory(ctx, projectID, includeArchived)
}

// CreateMemory adds one numbered memory note (M-n) written by the user or the PM seat.
func (s *Service) CreateMemory(ctx context.Context, projectID domain.ProjectID, input CreateMemoryInput) (domain.CrewMemoryNote, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return domain.CrewMemoryNote{}, err
	}
	if err := s.requirePMOrUser(ctx, input.CallerSession); err != nil {
		return domain.CrewMemoryNote{}, err
	}
	count, err := s.store.CountCrewMemory(ctx, projectID)
	if err != nil {
		return domain.CrewMemoryNote{}, err
	}
	if count >= domain.MaxCrewMemoryNotes {
		return domain.CrewMemoryNote{}, apierr.Invalid("CREW_INVALID", fmt.Sprintf("crew memory holds at most %d notes", domain.MaxCrewMemoryNotes), nil)
	}
	text, err := domain.ValidateCrewMemoryText(input.Text)
	if err != nil {
		var invalid *domain.CrewError
		if errors.As(err, &invalid) {
			return domain.CrewMemoryNote{}, apierr.Invalid("CREW_INVALID", invalid.Reason, nil)
		}
		return domain.CrewMemoryNote{}, err
	}

	source := domain.CrewMemorySourceUser
	jobID := strings.TrimSpace(input.JobID)
	if input.CallerSession != "" {
		source = domain.CrewMemorySourcePM
		if jobID == "" {
			if _, seatJobID, found, seatErr := s.store.CrewSeatDetails(ctx, input.CallerSession); seatErr == nil && found {
				jobID = seatJobID
			}
		}
	}
	if jobID != "" {
		job, found, jobErr := s.store.GetCrewJob(ctx, jobID)
		if jobErr != nil {
			return domain.CrewMemoryNote{}, jobErr
		}
		if !found || job.ProjectID != projectID {
			return domain.CrewMemoryNote{}, apierr.Invalid("CREW_INVALID", "referenced job does not belong to this project", nil)
		}
	}

	sourceRecordID, err := s.resolveMemorySourceRecord(ctx, projectID, input.SourceRecordID)
	if err != nil {
		return domain.CrewMemoryNote{}, err
	}

	now := s.now()
	return s.store.CreateCrewMemory(ctx, domain.CrewMemoryNote{
		ID:             s.newID("mem"),
		ProjectID:      projectID,
		Text:           text,
		Source:         source,
		SourceRecordID: sourceRecordID,
		JobID:          jobID,
		Pinned:         input.Pinned,
		Archived:       false,
		CreatedAt:      now,
		UpdatedAt:      now,
	})
}

// UpdateMemory edits text, pin, or archive status on an existing memory note.
func (s *Service) UpdateMemory(ctx context.Context, projectID domain.ProjectID, noteID string, input UpdateMemoryInput) (domain.CrewMemoryNote, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return domain.CrewMemoryNote{}, err
	}
	existing, found, err := s.store.GetCrewMemory(ctx, projectID, noteID)
	if err != nil {
		return domain.CrewMemoryNote{}, err
	}
	if !found {
		return domain.CrewMemoryNote{}, apierr.NotFound("CREW_MEMORY_NOT_FOUND", "crew memory note was not found")
	}
	if input.Text != nil {
		text, verr := domain.ValidateCrewMemoryText(*input.Text)
		if verr != nil {
			var invalid *domain.CrewError
			if errors.As(verr, &invalid) {
				return domain.CrewMemoryNote{}, apierr.Invalid("CREW_INVALID", invalid.Reason, nil)
			}
			return domain.CrewMemoryNote{}, verr
		}
		existing.Text = text
	}
	if input.Pinned != nil {
		existing.Pinned = *input.Pinned
	}
	if input.Archived != nil {
		existing.Archived = *input.Archived
	}
	existing.UpdatedAt = s.now()
	ok, err := s.store.UpdateCrewMemory(ctx, existing)
	if err != nil {
		return domain.CrewMemoryNote{}, err
	}
	if !ok {
		return domain.CrewMemoryNote{}, apierr.NotFound("CREW_MEMORY_NOT_FOUND", "crew memory note was not found")
	}
	return existing, nil
}

// DeleteMemory removes one crew memory note permanently.
func (s *Service) DeleteMemory(ctx context.Context, projectID domain.ProjectID, noteID string) error {
	if _, err := s.project(ctx, projectID); err != nil {
		return err
	}
	ok, err := s.store.DeleteCrewMemory(ctx, projectID, noteID)
	if err != nil {
		return err
	}
	if !ok {
		return apierr.NotFound("CREW_MEMORY_NOT_FOUND", "crew memory note was not found")
	}
	return nil
}

// CopyCrew replaces the destination project's selected crew parts (members,
// rules, context) from another project. Memory never copies. Refuses while the
// destination has an open job because seats point at member ids.
func (s *Service) CopyCrew(ctx context.Context, dstProjectID domain.ProjectID, input CopyCrewInput) (CopyCrewResult, error) {
	if _, err := s.project(ctx, dstProjectID); err != nil {
		return CopyCrewResult{}, err
	}
	if input.FromProjectID == "" {
		return CopyCrewResult{}, apierr.Invalid("CREW_INVALID", "source project id is required", nil)
	}
	if input.FromProjectID == dstProjectID {
		return CopyCrewResult{}, apierr.Invalid("CREW_INVALID", "cannot copy a crew onto the same project", nil)
	}
	if _, err := s.project(ctx, input.FromProjectID); err != nil {
		return CopyCrewResult{}, err
	}
	if len(input.Parts) == 0 {
		return CopyCrewResult{}, apierr.Invalid("CREW_INVALID", "pick at least one part to copy (members, rules, context)", nil)
	}

	wantMembers, wantRules, wantContext := false, false, false
	for _, part := range input.Parts {
		switch part {
		case CrewCopyMembers:
			wantMembers = true
		case CrewCopyRules:
			wantRules = true
		case CrewCopyContext:
			wantContext = true
		default:
			return CopyCrewResult{}, apierr.Invalid("CREW_INVALID", fmt.Sprintf("unknown copy part %q (memory stays with each project)", part), nil)
		}
	}

	if wantMembers {
		jobs, err := s.store.ListCrewJobs(ctx, dstProjectID)
		if err != nil {
			return CopyCrewResult{}, err
		}
		for _, job := range jobs {
			if job.Phase == domain.CrewJobPhasePlanning || job.Phase == domain.CrewJobPhaseAwaitingApproval || job.Phase == domain.CrewJobPhaseRunning {
				return CopyCrewResult{}, apierr.Conflict("CREW_JOB_OPEN", "Finish or cancel open crew jobs in the destination project before replacing its members", nil)
			}
		}
	}

	if wantMembers {
		srcMembers, err := s.List(ctx, input.FromProjectID)
		if err != nil {
			return CopyCrewResult{}, err
		}
		if _, err := s.Replace(ctx, dstProjectID, srcMembers); err != nil {
			return CopyCrewResult{}, err
		}
	}

	if wantRules || wantContext {
		srcProf, err := s.store.GetCrewProfile(ctx, input.FromProjectID)
		if err != nil {
			return CopyCrewResult{}, err
		}
		dstProf, err := s.store.GetCrewProfile(ctx, dstProjectID)
		if err != nil {
			return CopyCrewResult{}, err
		}
		if wantRules {
			dstProf.Instructions = srcProf.Instructions
		}
		if wantContext {
			dstProf.Context = srcProf.Context
		}
		if _, err := s.PutProfile(ctx, dstProjectID, dstProf); err != nil {
			return CopyCrewResult{}, err
		}
	}

	members, err := s.List(ctx, dstProjectID)
	if err != nil {
		return CopyCrewResult{}, err
	}
	profile, err := s.store.GetCrewProfile(ctx, dstProjectID)
	if err != nil {
		return CopyCrewResult{}, err
	}
	return CopyCrewResult{Members: members, Profile: profile}, nil
}

// resolveMemorySourceRecord accepts either a record ID or a human code like D-3 / C-14 / F-2.
func (s *Service) resolveMemorySourceRecord(ctx context.Context, projectID domain.ProjectID, ref string) (string, error) {
	trimmed := strings.TrimSpace(ref)
	if trimmed == "" {
		return "", nil
	}
	if rec, found, err := s.store.GetCrewRecord(ctx, trimmed); err != nil {
		return "", err
	} else if found {
		if rec.ProjectID != projectID {
			return "", apierr.Invalid("CREW_INVALID", "referenced record belongs to another project", nil)
		}
		return rec.ID, nil
	}

	kind, num, ok := parseCrewRecordCode(trimmed)
	if !ok {
		return "", apierr.Invalid("CREW_INVALID", fmt.Sprintf("source record %q was not found", trimmed), nil)
	}
	records, err := s.store.ListCrewRecords(ctx, projectID, kind, "")
	if err != nil {
		return "", err
	}
	for _, rec := range records {
		if rec.Number == num {
			return rec.ID, nil
		}
	}
	return "", apierr.Invalid("CREW_INVALID", fmt.Sprintf("source record %q was not found", trimmed), nil)
}

func parseCrewRecordCode(raw string) (domain.CrewRecordKind, int, bool) {
	parts := strings.SplitN(strings.ToUpper(strings.TrimSpace(raw)), "-", 2)
	if len(parts) != 2 {
		return "", 0, false
	}
	num, err := strconv.Atoi(parts[1])
	if err != nil || num <= 0 {
		return "", 0, false
	}
	switch parts[0] {
	case "D":
		return domain.CrewRecordDecision, num, true
	case "C":
		return domain.CrewRecordChange, num, true
	case "F":
		return domain.CrewRecordFeature, num, true
	default:
		return "", 0, false
	}
}
