// Fork addition (Crew). One PR per job: executed inside the daemon so the
// Captain stays strictly read-only in both Claude Code and Codex while opening
// the job's single pull request from the shared job branch.
package crew

import (
	"context"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/process"
)

// OpenJobPRInput requests opening or recording the job's single pull request.
type OpenJobPRInput struct {
	Title         string
	Body          string
	Draft         bool
	PRURL         string
	CallerSession domain.SessionID
}

// PRRunner pushes the job branch and creates a PR from a worktree. Tests inject
// a stub so no network or real `gh` binary is required.
type PRRunner interface {
	IsWorktreeDirty(ctx context.Context, worktreePath string) (bool, error)
	PushAndCreatePR(ctx context.Context, worktreePath, branch, title, body string, draft bool) (prURL string, prNumber int, err error)
}

// PRClaimer attaches the opened PR to the Captain's session (service/session.ClaimPR).
type PRClaimer interface {
	ClaimCrewPR(ctx context.Context, sessionID domain.SessionID, prURL string) error
}

// WithPRRunner overrides the git/gh PR runner (used in tests).
func WithPRRunner(runner PRRunner) Option {
	return func(s *Service) { s.prRunner = runner }
}

// WithPRClaimer wires optional session PR claiming after the Captain opens a job PR.
func WithPRClaimer(claimer PRClaimer) Option {
	return func(s *Service) { s.prClaimer = claimer }
}

var prNumberPattern = regexp.MustCompile(`/(?:pull|merge_requests)/(\d+)(?:$|[/?#])`)

func (s *Service) effectivePRRunner() PRRunner {
	if s.prRunner != nil {
		return s.prRunner
	}
	return defaultPRRunner{}
}

func (s *Service) jobWorktreePath(ctx context.Context, job domain.CrewJob) string {
	if job.OwnerSessionID == "" {
		return ""
	}
	rec, ok, err := s.store.GetSession(ctx, job.OwnerSessionID)
	if err != nil || !ok {
		return ""
	}
	return strings.TrimSpace(rec.Metadata.WorkspacePath)
}

func (s *Service) isWorktreeDirty(ctx context.Context, worktreePath string) (bool, error) {
	return s.effectivePRRunner().IsWorktreeDirty(ctx, worktreePath)
}

func parsePRNumber(prURL string) int {
	m := prNumberPattern.FindStringSubmatch(prURL)
	if len(m) < 2 {
		return 0
	}
	n, _ := strconv.Atoi(m[1])
	return n
}

// OpenJobPR verifies Captain ownership, clean worktree, and merged splits, then
// pushes the job branch and opens (or idempotently returns) the job's one PR.
func (s *Service) OpenJobPR(ctx context.Context, projectID domain.ProjectID, jobID string, input OpenJobPRInput) (domain.CrewJob, error) {
	job, err := s.loadJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if job.Phase != domain.CrewJobPhaseRunning && job.Phase != domain.CrewJobPhaseDone {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_PHASE_INVALID", fmt.Sprintf("Cannot open a PR while job is %s", job.Phase), nil)
	}
	if err := s.requireCaptainOrUser(ctx, job, input.CallerSession, "Only the Captain or user can open the job's pull request"); err != nil {
		return domain.CrewJob{}, err
	}
	if err := refuseAgentWhilePaused(job, input.CallerSession); err != nil {
		return domain.CrewJob{}, err
	}

	// Refuse if any approved parallel split branch has not yet been merged back.
	var unmerged []string
	worktreePath := s.jobWorktreePath(ctx, job)
	for _, seat := range job.Seats {
		if splitUnmerged(ctx, worktreePath, seat) {
			unmerged = append(unmerged, seat.SplitBranch)
		}
	}
	if len(unmerged) > 0 {
		return domain.CrewJob{}, apierr.Conflict("CREW_SPLITS_UNMERGED", fmt.Sprintf("Merge parallel split branches before opening the PR: %s", strings.Join(unmerged, ", ")), map[string]any{"branches": unmerged})
	}

	explicitURL := strings.TrimSpace(input.PRURL)
	if explicitURL != "" {
		parsed, parseErr := url.Parse(explicitURL)
		if parseErr != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || strings.TrimSpace(parsed.Host) == "" {
			return domain.CrewJob{}, apierr.Invalid("CREW_PR_URL_INVALID", "PR URL must be a valid http or https URL", nil)
		}
	}
	// Idempotent: if a PR is already recorded and matches (or none supplied), return as-is;
	// refuse silently overwriting an already-recorded PR with a different URL.
	if job.PRURL != "" {
		if explicitURL == "" || explicitURL == job.PRURL {
			return s.GetJob(ctx, projectID, job.ID)
		}
		return domain.CrewJob{}, apierr.Conflict("CREW_PR_ALREADY_SET", fmt.Sprintf("Job already has pull request %s", job.PRURL), nil)
	}

	var prURL string
	var prNum int
	if explicitURL != "" {
		prURL = explicitURL
		prNum = parsePRNumber(prURL)
	} else {
		if worktreePath == "" {
			return domain.CrewJob{}, apierr.Conflict("CREW_NO_WORKSPACE", "Job has no shared worktree path to push from", nil)
		}
		dirty, err := s.isWorktreeDirty(ctx, worktreePath)
		if err != nil {
			return domain.CrewJob{}, errors.Errorf("check crew worktree status: %w", err)
		}
		if dirty {
			return domain.CrewJob{}, apierr.Conflict("CREW_WORKTREE_DIRTY", "Commit or discard uncommitted changes on the job branch before opening the PR", nil)
		}
		title := strings.TrimSpace(input.Title)
		if title == "" {
			title = job.Title
		}
		prURL, prNum, err = s.effectivePRRunner().PushAndCreatePR(ctx, worktreePath, job.Branch, title, strings.TrimSpace(input.Body), input.Draft)
		if err != nil {
			return domain.CrewJob{}, err
		}
		if prNum == 0 {
			prNum = parsePRNumber(prURL)
		}
	}

	now := s.now()
	if err := s.store.UpdateCrewJobPR(ctx, job.ID, prURL, prNum, now); err != nil {
		return domain.CrewJob{}, err
	}
	if s.prClaimer != nil && job.OwnerSessionID != "" && prURL != "" {
		_ = s.prClaimer.ClaimCrewPR(ctx, job.OwnerSessionID, prURL)
	}

	authorKind := domain.CrewAuthorUser
	authorID := ""
	if input.CallerSession != "" {
		authorKind = domain.CrewAuthorMember
		authorID = domain.CrewCaptainID
	}
	_, _ = s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:         s.newID("msg"),
		JobID:      job.ID,
		AuthorKind: authorKind,
		AuthorID:   authorID,
		Kind:       domain.CrewMessagePost,
		Text:       fmt.Sprintf("Opened pull request %s from %s.", prURL, job.Branch),
		CreatedAt:  now,
	}, 0, 0)

	return s.GetJob(ctx, projectID, job.ID)
}

type defaultPRRunner struct{}

func (defaultPRRunner) IsWorktreeDirty(ctx context.Context, worktreePath string) (bool, error) {
	cmd := process.CommandContext(ctx, "git", "-C", worktreePath, "--no-optional-locks", "status", "--porcelain")
	out, err := cmd.CombinedOutput()
	if err != nil {
		return false, errors.Errorf("git status: %w: %s", err, strings.TrimSpace(string(out)))
	}
	return strings.TrimSpace(string(out)) != "", nil
}

func (defaultPRRunner) PushAndCreatePR(ctx context.Context, worktreePath, branch, title, body string, draft bool) (string, int, error) {
	pushCmd := process.CommandContext(ctx, "git", "-C", worktreePath, "push", "-u", "origin", branch)
	if out, err := pushCmd.CombinedOutput(); err != nil {
		return "", 0, errors.Errorf("git push %s: %w: %s", branch, err, strings.TrimSpace(string(out)))
	}
	args := []string{"pr", "create", "--head", branch, "--title", title, "--body", body}
	if draft {
		args = append(args, "--draft")
	}
	ghCmd := process.CommandContext(ctx, "gh", args...)
	ghCmd.Dir = worktreePath
	out, err := ghCmd.CombinedOutput()
	if err != nil {
		return "", 0, errors.Errorf("gh pr create: %w: %s", err, strings.TrimSpace(string(out)))
	}
	prURL := strings.TrimSpace(string(out))
	// gh prints the PR URL on the last non-empty line.
	for _, line := range strings.Split(prURL, "\n") {
		if trimmed := strings.TrimSpace(line); strings.HasPrefix(trimmed, "http://") || strings.HasPrefix(trimmed, "https://") {
			prURL = trimmed
		}
	}
	return prURL, parsePRNumber(prURL), nil
}
