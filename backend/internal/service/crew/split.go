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
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return MergeSplitsResult{}, err
	}
	if job.Phase != domain.CrewJobPhaseRunning {
		return MergeSplitsResult{}, apierr.Conflict("CREW_JOB_PHASE_INVALID", fmt.Sprintf("Cannot merge splits while job is %s", job.Phase), nil)
	}
	if err := s.requireCaptainOrUser(ctx, job.ID, callerSession, "Only the Captain or user can merge split branches"); err != nil {
		return MergeSplitsResult{}, err
	}
	if err := refuseAgentWhilePaused(job, callerSession); err != nil {
		return MergeSplitsResult{}, err
	}

	worktreePath := s.jobWorktreePath(ctx, job)
	if worktreePath == "" {
		return MergeSplitsResult{}, apierr.Conflict("CREW_NO_WORKSPACE", "Job has no shared worktree path to merge into", nil)
	}

	dirty, err := s.isWorktreeDirty(ctx, worktreePath)
	if err != nil {
		return MergeSplitsResult{}, errors.Errorf("check worktree before merge-splits: %w", err)
	}
	if dirty {
		return MergeSplitsResult{}, apierr.Conflict("CREW_WORKTREE_DIRTY", "Commit or discard uncommitted changes on the job branch before merging splits", nil)
	}
	if job.Pen != "" && s.penHolderAlive(ctx, job, job.Pen) {
		if penSeat, ok := job.SeatFor(job.Pen); ok && penSeat.State == domain.CrewSeatWorking {
			return MergeSplitsResult{}, apierr.Conflict("CREW_PEN_ACTIVE", fmt.Sprintf("Wait for %s to finish editing before merging splits", job.Pen), nil)
		}
	}
	for _, seat := range job.Seats {
		if seat.SplitBranch == "" || seat.SplitMerged || strings.TrimSpace(seat.SplitWorktreePath) == "" {
			continue
		}
		splitDirty, splitErr := s.isWorktreeDirty(ctx, seat.SplitWorktreePath)
		if splitErr == nil && splitDirty {
			return MergeSplitsResult{}, apierr.Conflict("CREW_SPLIT_WORKTREE_DIRTY", fmt.Sprintf("Split worktree for %s (%s) has uncommitted changes; commit them before merging splits", seat.MemberID, seat.SplitBranch), nil)
		}
	}

	res := MergeSplitsResult{Merged: []string{}}
	now := s.now()
	for _, seat := range job.Seats {
		if seat.SplitBranch == "" || seat.SplitMerged {
			continue
		}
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
				s.deliverRoomMessage(ctx, projectID, job, crew, conflictMsg, "System", callerSession, callerSession == "")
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
