// Fork addition (Crew). Pausing and resuming a job's members; the chat service holds their messages meanwhile.
package crew

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

const crewResumedText = "The user resumed the crew job. Review the live seat state and continue active work where it left off."

func refuseWhilePaused(job domain.CrewJob, callerSession domain.SessionID) error {
	if job.PausedAt == nil {
		return nil
	}
	if callerSession == "" {
		return apierr.Conflict("CREW_JOB_PAUSED", "The crew is paused. Resume the crew first", nil)
	}
	return apierr.Conflict("CREW_JOB_PAUSED", "Job is paused; wait for the user to resume", nil)
}

// refuseAgentWhilePaused refuses a member's own call on a paused job; the user's still works.
func refuseAgentWhilePaused(job domain.CrewJob, callerSession domain.SessionID) error {
	if callerSession == "" {
		return nil
	}
	return refuseWhilePaused(job, callerSession)
}

// userAskedSince reports whether the user messaged memberID, in its chat or the room, since at.
func (s *Service) userAskedSince(ctx context.Context, jobID, memberID string, sessionID domain.SessionID, at time.Time) (bool, error) {
	if asked, err := s.store.SessionAskedSince(ctx, sessionID, at); err != nil || asked {
		return asked, err
	}
	posts, err := s.store.ListRecentCrewMessagesByAuthor(ctx, jobID, domain.CrewAuthorUser, "", at)
	if err != nil {
		return false, err
	}
	return slices.ContainsFunc(posts, func(msg domain.CrewRoomMessage) bool {
		return slices.Contains(msg.Mentions, memberID)
	}), nil
}

// lockPause makes a job's pauses and resumes wait for each other. It is always taken before the pen's and a member's start lock.
func (s *Service) lockPause(jobID string) (unlock func()) {
	lk := s.keyedLock(s.pauseLocks, jobID)
	lk.Lock()
	return lk.Unlock
}

// PauseJob stops every member and holds their queued messages until ResumeJob. Pausing again stops whoever still runs.
func (s *Service) PauseJob(ctx context.Context, projectID domain.ProjectID, jobID string) (domain.CrewJob, error) {
	defer s.lockPause(jobID)()
	job, err := s.loadJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !domain.IsOpenCrewJob(job.Phase) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_CLOSED", "Closed jobs cannot be paused", nil)
	}
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	ctx = context.WithoutCancel(ctx)
	pausedBefore := job.PausedAt != nil
	if !pausedBefore {
		now := s.now()
		if err := s.store.UpdateCrewJobPausedAt(ctx, job.ID, &now, now); err != nil {
			return domain.CrewJob{}, err
		}
		s.postSystemMessage(ctx, job.ID, "Crew paused.", now)
		// A member that started meanwhile has its seat only in a fresh read.
		if job, err = s.loadJob(ctx, projectID, job.ID); err != nil {
			return domain.CrewJob{}, err
		}
	}
	stopped, running := s.pauseSeats(ctx, job, crew)
	if pausedBefore && len(stopped) > 0 {
		s.postSystemMessage(ctx, job.ID, fmt.Sprintf("Stopped %s. Work continues when the crew resumes.", strings.Join(stopped, ", ")), s.now())
	}
	if len(running) > 0 {
		return domain.CrewJob{}, apierr.Conflict("CREW_PAUSE_INCOMPLETE", fmt.Sprintf("The crew is paused, but AO could not stop %s. Click Pause again.", strings.Join(running, ", ")), nil)
	}
	return s.GetJob(ctx, projectID, job.ID)
}

// pauseSeats returns the names of the members it stopped and of those it could not.
func (s *Service) pauseSeats(ctx context.Context, job domain.CrewJob, crew []domain.CrewMember) (stopped, running []string) {
	var wg sync.WaitGroup
	var mu sync.Mutex
	for _, seat := range job.Seats {
		wg.Go(func() {
			wasRunning, err := s.stopMember(ctx, seat)
			mu.Lock()
			defer mu.Unlock()
			name := "@" + crewMemberName(crew, seat.MemberID)
			if err != nil {
				running = append(running, name)
			} else if wasRunning {
				stopped = append(stopped, name)
			}
		})
	}
	wg.Wait()
	slices.Sort(stopped)
	slices.Sort(running)
	return stopped, running
}

// stopMember stops a member for a pause and records it, so that the resume wakes the member.
func (s *Service) stopMember(ctx context.Context, seat domain.CrewJobSeat) (stopped bool, err error) {
	stopped, err = s.stopTurn(ctx, seat)
	if stopped || err != nil {
		s.logFailure("record stopped member", seat.JobID, s.store.SetCrewJobSeatStopped(ctx, seat.JobID, seat.MemberID))
	}
	return stopped, err
}

// stopTurn ends a member's running turn, reporting whether there was one.
func (s *Service) stopTurn(ctx context.Context, seat domain.CrewJobSeat) (bool, error) {
	if !s.seatCanRun(ctx, seat) {
		return false, nil
	}
	if s.terminals != nil && s.inTerminal(ctx, seat) {
		return s.terminals.StopCrewTerminal(ctx, seat.SessionID)
	}
	if s.pauser == nil {
		return false, nil
	}
	return s.pauser.PauseSession(ctx, seat.SessionID)
}

func (s *Service) inTerminal(ctx context.Context, seat domain.CrewJobSeat) bool {
	rec, found, err := s.store.GetSession(ctx, seat.SessionID)
	return err == nil && found && domain.NormalizeSessionMode(rec.Mode) != domain.SessionModeChat
}

func (s *Service) seatCanRun(ctx context.Context, seat domain.CrewJobSeat) bool {
	if seat.SessionID == "" {
		return false
	}
	rec, found, err := s.store.GetSession(ctx, seat.SessionID)
	return err != nil || (found && !rec.IsTerminated)
}

// ResumeJob sends the held messages and wakes the pen holder, the Captain, budget-blocked members and everyone a pause stopped.
// Whom to wake is stored first, so a resume that was cut short can be repeated.
func (s *Service) ResumeJob(ctx context.Context, projectID domain.ProjectID, jobID string) (domain.CrewJob, error) {
	defer s.lockPause(jobID)()
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	job, err := s.loadJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !domain.IsOpenCrewJob(job.Phase) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_CLOSED", "Closed jobs cannot be resumed", nil)
	}
	blocked := s.budgetBlockedMembers(job.ID)
	outOfBudget := job.AgentMsgBudget > 0 && (job.AgentMsgCount >= job.AgentMsgBudget || len(blocked) > 0)
	var stopped []string
	for _, seat := range job.Seats {
		if seat.StoppedByPause {
			stopped = append(stopped, seat.MemberID)
		}
	}
	if job.PausedAt == nil && !outOfBudget && len(blocked) == 0 && len(stopped) == 0 {
		return s.GetJob(ctx, projectID, job.ID)
	}

	ctx = context.WithoutCancel(ctx)
	var targets []string
	if job.Phase == domain.CrewJobPhaseRunning {
		targets = appendActiveSeats(targets, job, job.Pen)
	}
	targets = appendActiveSeats(targets, job, domain.CrewCaptainID)
	targets = appendActiveSeats(targets, job, blocked...)
	targets = appendActiveSeats(targets, job, stopped...)
	holding, err := s.store.CrewSessionsWithHeldTurns(ctx, projectID, job.ID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	for _, memberID := range targets {
		if err := s.store.SetCrewJobSeatStopped(ctx, job.ID, memberID); err != nil {
			return domain.CrewJob{}, err
		}
	}
	now := s.now()
	if job.PausedAt != nil {
		if err := s.store.UpdateCrewJobPausedAt(ctx, job.ID, nil, now); err != nil {
			return domain.CrewJob{}, err
		}
		job.PausedAt = nil
	}
	s.clearBudgetBlocked(job.ID)
	s.clearStalled(job.ID)
	budgetDelta := 0
	if outOfBudget {
		budgetDelta = domain.CrewUserBudgetBump
	}

	msg := domain.CrewRoomMessage{
		ID:         s.newID("msg"),
		JobID:      job.ID,
		AuthorKind: domain.CrewAuthorSystem,
		Kind:       domain.CrewMessagePost,
		Text:       "Crew resumed.",
		Mentions:   targets,
		CreatedAt:  now,
	}
	// The job already runs again, so a room write that fails must not stop the members from waking.
	if saved, err := s.store.AppendCrewMessage(ctx, msg, 0, budgetDelta); err == nil {
		msg = saved
		job.AgentMsgBudget += budgetDelta
	} else {
		s.logFailure("post resume", job.ID, err)
	}

	for _, seat := range job.Seats {
		if seat.SessionID != "" && (slices.Contains(targets, seat.MemberID) || slices.Contains(holding, seat.SessionID)) {
			s.resumeIfExited(ctx, seat.SessionID)
		}
	}
	msg.Text = crewResumedText
	s.deliverRoomMessage(ctx, job, crew, msg, "User", "", true)

	var stuck []string
	for _, seat := range job.Seats {
		if s.pauser == nil || !s.seatCanRun(ctx, seat) || s.inTerminal(ctx, seat) {
			continue
		}
		if err := s.pauser.ResumeSession(ctx, seat.SessionID); err != nil {
			stuck = append(stuck, "@"+crewMemberName(crew, seat.MemberID))
		}
	}
	s.settlePen(ctx, job.ID, crew, targets...)
	if len(stuck) > 0 {
		s.postSystemMessage(ctx, job.ID, fmt.Sprintf("Could not deliver the messages held for %s. Message them to continue.", strings.Join(stuck, ", ")), s.now())
	}
	s.logFailure("forget stopped members", job.ID, s.store.ClearCrewJobSeatsStopped(ctx, job.ID))
	return s.GetJob(ctx, projectID, job.ID)
}
