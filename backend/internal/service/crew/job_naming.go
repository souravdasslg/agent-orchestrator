// Fork addition (Crew). Asynchronous short title and contextual branch naming
// for new crew jobs, reusing session_manager's background task runner, prompt,
// parser, and shared-checkout branch rename.
package crew

import (
	"context"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	sessionmanager "github.com/aoagents/agent-orchestrator/backend/internal/session_manager"
)

// TaskNamer executes a short-lived background model call on an existing session.
type TaskNamer interface {
	RunBackgroundTask(ctx context.Context, id domain.SessionID, systemPrompt, prompt string) (string, error)
}

// BranchRenamer renames a crew job's shared checkout branch once a contextual slug arrives.
type BranchRenamer interface {
	RenameCrewJobBranch(ctx context.Context, ownerSessionID domain.SessionID, oldBranch, slug string, seatSessionIDs []domain.SessionID) (string, error)
}

// WithTaskNamer enables automatic short naming for newly created crew jobs.
func WithTaskNamer(namer TaskNamer) Option {
	return func(s *Service) { s.namer = namer }
}

// WithBranchRenamer enables contextual git branch renaming once async job naming settles.
func WithBranchRenamer(renamer BranchRenamer) Option {
	return func(s *Service) { s.branchRenamer = renamer }
}

// WithBackgroundContext bounds asynchronous crew job naming to the daemon lifetime.
func WithBackgroundContext(ctx context.Context) Option {
	return func(s *Service) {
		if ctx != nil {
			s.bgCtx = ctx
		}
	}
}

const jobNamingWriteTimeout = 10 * time.Second

func (s *Service) startJobNaming(jobID, inputText, fallbackTitle, initialBranch string, captainSessionID domain.SessionID) {
	if s.namer == nil {
		return
	}
	baseCtx := s.bgCtx
	if baseCtx == nil {
		baseCtx = context.Background()
	}
	prompt := domain.WithoutRelayHeader(inputText)
	s.namingWG.Add(1)
	go func() {
		defer s.namingWG.Done()
		nextTitle := fallbackTitle
		nextSource := domain.CrewJobTitleInput
		var generatedSlug string
		if captainSessionID != "" {
			callCtx, cancel := context.WithTimeout(baseCtx, sessionmanager.CrewJobNamingTimeout)
			raw, err := s.namer.RunBackgroundTask(callCtx, captainSessionID, sessionmanager.CrewJobNamingSystemPrompt, prompt)
			cancel()
			if err == nil {
				parsedTitle, parsedSlug := sessionmanager.ParseCrewJobName(raw)
				if clamped := clampCrewJobTitle(parsedTitle); clamped != "" {
					nextTitle = clamped
					nextSource = domain.CrewJobTitleNamed
				}
				generatedSlug = strings.TrimSpace(parsedSlug)
			}
		}
		writeCtx, cancelWrite := context.WithTimeout(context.WithoutCancel(baseCtx), jobNamingWriteTimeout)
		defer cancelWrite()
		_, _ = s.store.ApplyCrewJobGeneratedTitle(writeCtx, jobID, nextTitle, nextSource, s.now())

		if generatedSlug == "" || initialBranch == "" || s.branchRenamer == nil {
			return
		}
		currentJob, found, err := s.store.GetCrewJob(writeCtx, jobID)
		if err != nil || !found || !domain.IsOpenCrewJob(currentJob.Phase) || currentJob.PRURL != "" || currentJob.Branch != initialBranch {
			return
		}
		ownerID := currentJob.OwnerSessionID
		if ownerID == "" {
			ownerID = captainSessionID
		}
		if ownerID == "" {
			return
		}
		seatSessionIDs := make([]domain.SessionID, 0, len(currentJob.Seats))
		for _, seat := range currentJob.Seats {
			if seat.SessionID != "" && seat.SplitBranch == "" {
				seatSessionIDs = append(seatSessionIDs, seat.SessionID)
			}
		}
		renamed, err := s.branchRenamer.RenameCrewJobBranch(baseCtx, ownerID, initialBranch, generatedSlug, seatSessionIDs)
		if err != nil || renamed == "" || renamed == initialBranch {
			return
		}
		branchCtx, cancelBranch := context.WithTimeout(context.WithoutCancel(baseCtx), jobNamingWriteTimeout)
		defer cancelBranch()
		_, _ = s.store.UpdateCrewJobBranch(branchCtx, jobID, initialBranch, renamed, s.now())
	}()
}

// WaitForJobNaming waits for all in-flight asynchronous job naming calls to finish (for tests).
func (s *Service) WaitForJobNaming() {
	s.namingWG.Wait()
}

func clampCrewJobTitle(title string) string {
	title = strings.TrimSpace(title)
	if title == "" {
		return ""
	}
	if utf8.RuneCountInString(title) > domain.MaxCrewJobTitleLength {
		return strings.TrimSpace(string([]rune(title)[:domain.MaxCrewJobTitleLength]))
	}
	return title
}
