// Fork addition (Crew). Opt-in parallel split merge-back: merges approved split
// branches back into the job's shared checkout branch before the Captain opens
// the job's single PR, aborting cleanly on conflict so job.Branch never keeps a
// dirty MERGE_HEAD.
package crew

import (
	"context"
	"fmt"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/process"
)

// SplitConflict describes one split branch that could not merge cleanly.
type SplitConflict struct {
	MemberID string   `json:"memberId"`
	Branch   string   `json:"branch"`
	Files    []string `json:"files"`
}

// MergeSplitsResult reports which split branches merged and which conflicted.
type MergeSplitsResult struct {
	Merged    []string        `json:"merged"`
	Conflicts []SplitConflict `json:"conflicts,omitempty"`
}

// MergeSplits merges every unmerged split branch on jobID into job.Branch
// inside the job's shared worktree.
func (s *Service) MergeSplits(ctx context.Context, projectID domain.ProjectID, jobID string, callerSession domain.SessionID) (MergeSplitsResult, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return MergeSplitsResult{}, err
	}
	job, err := s.loadJob(ctx, projectID, jobID)
	if err != nil {
		return MergeSplitsResult{}, err
	}
	if job.Phase != domain.CrewJobPhaseRunning {
		return MergeSplitsResult{}, apierr.Conflict("CREW_JOB_PHASE_INVALID", fmt.Sprintf("Cannot merge splits while job is %s", job.Phase), nil)
	}
	if err := s.requireCaptainOrUser(ctx, job, callerSession, "Only the Captain or user can merge split branches"); err != nil {
		return MergeSplitsResult{}, err
	}
	if err := refuseAgentWhilePaused(job, callerSession); err != nil {
		return MergeSplitsResult{}, err
	}

	worktreePath := s.jobWorktreePath(ctx, job)
	if worktreePath == "" {
		return MergeSplitsResult{}, apierr.Conflict("CREW_NO_WORKSPACE", "Job has no shared worktree path to merge into", nil)
	}

	// Nobody starts to edit the shared checkout while the merge changes it.
	var unblock func()
	job, err = s.editPen(ctx, jobID, func(*domain.CrewJob) error {
		var free bool
		if unblock, free = s.claimBusy(jobID, ""); !free {
			return errPenChanging
		}
		return nil
	})
	if err != nil {
		return MergeSplitsResult{}, err
	}
	defer func() {
		unblock()
		s.sendHeldTurns(ctx, job, crew)
		s.settlePen(ctx, job.ID, crew)
	}()
	busy, err := s.penHolderBusy(ctx, job)
	if err != nil {
		return MergeSplitsResult{}, err
	}
	if busy {
		return MergeSplitsResult{}, apierr.Conflict("CREW_PEN_ACTIVE", fmt.Sprintf("Wait for %s to finish editing before merging splits", job.Pen), nil)
	}
	dirty, err := s.isWorktreeDirty(ctx, worktreePath)
	if err != nil {
		return MergeSplitsResult{}, errors.Errorf("check worktree before merge-splits: %w", err)
	}
	if dirty {
		return MergeSplitsResult{}, apierr.Conflict("CREW_WORKTREE_DIRTY", "Commit or discard uncommitted changes on the job branch before merging splits", nil)
	}
	var splits []domain.CrewJobSeat
	for _, seat := range job.Seats {
		if !splitUnmerged(ctx, worktreePath, seat) {
			continue
		}
		splits = append(splits, seat)
		if strings.TrimSpace(seat.SplitWorktreePath) == "" {
			continue
		}
		splitDirty, splitErr := s.isWorktreeDirty(ctx, seat.SplitWorktreePath)
		if splitErr == nil && splitDirty {
			return MergeSplitsResult{}, apierr.Conflict("CREW_SPLIT_WORKTREE_DIRTY", fmt.Sprintf("Split worktree for %s (%s) has uncommitted changes; commit them before merging splits", seat.MemberID, seat.SplitBranch), nil)
		}
	}

	res := MergeSplitsResult{Merged: []string{}}
	now := s.now()
	ctx = context.WithoutCancel(ctx)
	for _, seat := range splits {
		mergeCmd := process.CommandContext(ctx, "git", "-C", worktreePath, "merge", "--no-ff", "--no-edit", seat.SplitBranch)
		if out, mergeErr := mergeCmd.CombinedOutput(); mergeErr != nil {
			// Inspect conflicting files, then abort immediately so job.Branch stays clean.
			filesOut, _ := process.CommandContext(ctx, "git", "-C", worktreePath, "diff", "--name-only", "--diff-filter=U").CombinedOutput()
			var conflictFiles []string
			for _, line := range strings.Split(strings.TrimSpace(string(filesOut)), "\n") {
				if trimmed := strings.TrimSpace(line); trimmed != "" {
					conflictFiles = append(conflictFiles, trimmed)
				}
			}
			_, _ = process.CommandContext(ctx, "git", "-C", worktreePath, "merge", "--abort").CombinedOutput()
			if len(conflictFiles) == 0 {
				conflictFiles = []string{strings.TrimSpace(string(out))}
			}
			res.Conflicts = append(res.Conflicts, SplitConflict{
				MemberID: seat.MemberID,
				Branch:   seat.SplitBranch,
				Files:    conflictFiles,
			})
			conflictMsg, appendErr := s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
				ID:         s.newID("msg"),
				JobID:      job.ID,
				AuthorKind: domain.CrewAuthorSystem,
				Kind:       domain.CrewMessagePost,
				Text:       fmt.Sprintf("Split merge conflict merging `%s` into `%s` (@%s): %s. Merge aborted cleanly; resolve and retry `ao crew merge-splits`.", seat.SplitBranch, job.Branch, crewMemberName(crew, seat.MemberID), strings.Join(conflictFiles, ", ")),
				Mentions:   []string{seat.MemberID},
				CreatedAt:  now,
			}, 0, 0)
			if appendErr == nil {
				s.deliverRoomMessage(ctx, job, crew, conflictMsg, "System", callerSession, callerSession == "")
			}
			continue
		}
		seat.SplitMerged = true
		if err := s.store.UpsertCrewJobSeat(ctx, seat); err != nil {
			return res, err
		}
		res.Merged = append(res.Merged, seat.SplitBranch)
	}

	if len(res.Merged) > 0 {
		s.postSystemMessage(ctx, job.ID, fmt.Sprintf("Merged split branches into `%s`: %s.", job.Branch, strings.Join(res.Merged, ", ")), now)
	}
	return res, nil
}

// splitUnmerged reports a split branch to merge, which includes one merged before that has new commits.
func splitUnmerged(ctx context.Context, worktreePath string, seat domain.CrewJobSeat) bool {
	if !seat.SplitMerged {
		return seat.SplitBranch != ""
	}
	if seat.SplitBranch == "" || worktreePath == "" {
		return false
	}
	out, err := process.CommandContext(ctx, "git", "-C", worktreePath, "rev-list", "--count", "HEAD.."+seat.SplitBranch, "--").Output()
	return err == nil && strings.TrimSpace(string(out)) != "0"
}

// penHolderBusy reports a pen holder that is starting or in the middle of a turn.
func (s *Service) penHolderBusy(ctx context.Context, job domain.CrewJob) (bool, error) {
	seat, seated := job.SeatFor(job.Pen)
	if !seated {
		return false, nil
	}
	if s.isBusy(job.ID, job.Pen) {
		return true, nil
	}
	if seat.SessionID == "" {
		return false, nil
	}
	rec, found, err := s.store.GetSession(ctx, seat.SessionID)
	if err != nil || !found || rec.IsTerminated {
		return false, err
	}
	if rec.Activity.State == domain.ActivityActive || rec.ProvisionState.IsProvisioning() {
		return true, nil
	}
	return s.store.SessionHasRunningTurn(ctx, seat.SessionID)
}
