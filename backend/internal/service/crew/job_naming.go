// Fork addition (Crew). Asynchronous short title generation for new crew jobs,
// reusing session_manager's background task runner, prompt, and parser.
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

// WithTaskNamer enables automatic short naming for newly created crew jobs.
func WithTaskNamer(namer TaskNamer) Option {
	return func(s *Service) { s.namer = namer }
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

func (s *Service) startJobNaming(jobID, inputText, fallbackTitle string, captainSessionID domain.SessionID) {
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
		if captainSessionID != "" {
			callCtx, cancel := context.WithTimeout(baseCtx, sessionmanager.CrewJobNamingTimeout)
			raw, err := s.namer.RunBackgroundTask(callCtx, captainSessionID, sessionmanager.CrewJobNamingSystemPrompt, prompt)
			cancel()
			if err == nil {
				if parsed := clampCrewJobTitle(sessionmanager.ParseCrewJobTitle(raw)); parsed != "" {
					nextTitle = parsed
					nextSource = domain.CrewJobTitleNamed
				}
			}
		}
		writeCtx, cancelWrite := context.WithTimeout(context.WithoutCancel(baseCtx), jobNamingWriteTimeout)
		defer cancelWrite()
		_, _ = s.store.ApplyCrewJobGeneratedTitle(writeCtx, jobID, nextTitle, nextSource, s.now())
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
