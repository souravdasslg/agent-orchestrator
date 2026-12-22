// Fork addition (Crew). Pausing and resuming a job. The chat service holds a
// paused job's automated messages; this file stops and wakes its members.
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

func errJobPaused() error {
	return apierr.Conflict("CREW_JOB_PAUSED", "Job is paused; wait for the user to resume", nil)
}

func refuseWhilePaused(job domain.CrewJob) error {
	if job.PausedAt != nil {
		return errJobPaused()
	}
	return nil
}

// refuseAgentWhilePaused refuses a member's own call on a paused job; the user's still works.
func refuseAgentWhilePaused(job domain.CrewJob, callerSession domain.SessionID) error {
	if callerSession == "" {
		return nil
	}
	return refuseWhilePaused(job)
}

// userAskedSince reports whether the user messaged memberID in the room since at.
func (s *Service) userAskedSince(ctx context.Context, jobID, memberID string, at time.Time) (bool, error) {
	posts, err := s.store.ListRecentCrewMessagesByAuthor(ctx, jobID, domain.CrewAuthorUser, "", at)
	if err != nil {
		return false, err
	}
	return slices.ContainsFunc(posts, func(msg domain.CrewRoomMessage) bool {
		return slices.Contains(msg.Mentions, memberID)
	}), nil
}

// PauseJob stops every member's running turn and holds their queued messages
// until ResumeJob. Pausing again stops any member still running.
func (s *Service) PauseJob(ctx context.Context, projectID domain.ProjectID, jobID string) (domain.CrewJob, error) {
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !domain.IsOpenCrewJob(job.Phase) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_CLOSED", "Closed jobs cannot be paused", nil)
	}
	if job.PausedAt == nil {
		now := s.now()
		if err := s.store.UpdateCrewJobPausedAt(ctx, job.ID, &now, now); err != nil {
			return domain.CrewJob{}, err
		}
		s.postSystemMessage(ctx, job.ID, "Crew paused.", now)
		if job, err = s.GetJob(ctx, projectID, job.ID); err != nil {
			return domain.CrewJob{}, err
		}
	}
	if running := s.pauseSeats(ctx, job); len(running) > 0 {
		return domain.CrewJob{}, apierr.Conflict("CREW_PAUSE_INCOMPLETE", fmt.Sprintf("The crew is paused, but AO could not stop %s. Click Pause again.", strings.Join(running, ", ")), nil)
	}
	return s.GetJob(ctx, projectID, job.ID)
}

// pauseSeats returns the members it could not stop.
func (s *Service) pauseSeats(ctx context.Context, job domain.CrewJob) []string {
	if s.pauser == nil {
		return nil
	}
	failed := make([]string, len(job.Seats))
	var wg sync.WaitGroup
	for i, seat := range job.Seats {
		if !s.seatCanRun(ctx, seat) {
			continue
		}
		wg.Go(func() {
			if err := s.pauser.PauseSession(ctx, seat.SessionID); err != nil {
				failed[i] = "@" + seat.MemberID
			}
		})
	}
	wg.Wait()
	return slices.DeleteFunc(failed, func(name string) bool { return name == "" })
}

func (s *Service) seatCanRun(ctx context.Context, seat domain.CrewJobSeat) bool {
	if seat.SessionID == "" {
		return false
	}
	rec, found, err := s.store.GetSession(ctx, seat.SessionID)
	return err != nil || (found && !rec.IsTerminated)
}

// ResumeJob lets the job run again: it sends each member's held messages and
// wakes the pen holder, the Captain, budget-blocked members and everyone the
// pause interrupted. It also continues an idle or budget-capped job.
func (s *Service) ResumeJob(ctx context.Context, projectID domain.ProjectID, jobID string) (domain.CrewJob, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !domain.IsOpenCrewJob(job.Phase) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_CLOSED", "Closed jobs cannot be resumed", nil)
	}
	now := s.now()
	var interrupted []string
	if job.PausedAt != nil {
		for _, seat := range job.Seats {
			if seat.SessionID == "" || seat.CompletedAt != nil {
				continue
			}
			stopped, err := s.store.SessionInterruptedSince(ctx, seat.SessionID, *job.PausedAt)
			if err != nil {
				return domain.CrewJob{}, err
			}
			if stopped {
				interrupted = append(interrupted, seat.MemberID)
			}
		}
		if err := s.store.UpdateCrewJobPausedAt(ctx, job.ID, nil, now); err != nil {
			return domain.CrewJob{}, err
		}
		job.PausedAt = nil
	}
	blocked := s.clearBudgetBlocked(job.ID)
	budgetDelta := 0
	if job.AgentMsgBudget > 0 && (job.AgentMsgCount >= job.AgentMsgBudget || len(blocked) > 0) {
		budgetDelta = domain.CrewUserBudgetBump
	}

	var targets []string
	if job.Phase == domain.CrewJobPhaseRunning {
		targets = appendActiveSeats(targets, job, job.Pen)
	}
	targets = appendActiveSeats(targets, job, domain.CrewCaptainID)
	targets = appendActiveSeats(targets, job, blocked...)
	targets = appendActiveSeats(targets, job, interrupted...)

	msg, err := s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:         s.newID("msg"),
		JobID:      job.ID,
		AuthorKind: domain.CrewAuthorSystem,
		Kind:       domain.CrewMessagePost,
		Text:       "Crew resumed.",
		Mentions:   targets,
		CreatedAt:  now,
	}, 0, budgetDelta)
	if err != nil {
		return domain.CrewJob{}, err
	}
	job.AgentMsgBudget += budgetDelta

	for _, seat := range job.Seats {
		if slices.Contains(targets, seat.MemberID) && seat.SessionID != "" {
			s.resumeIfExited(ctx, seat.SessionID)
		}
	}
	resumeMsg := msg
	resumeMsg.Text = "The user resumed the crew job. Review the live seat state and continue active work where it left off."
	s.deliverRoomMessage(ctx, projectID, job, crew, resumeMsg, "User", "", true)

	var stuck []string
	for _, seat := range job.Seats {
		if s.pauser == nil || !s.seatCanRun(ctx, seat) {
			continue
		}
		if err := s.pauser.ResumeSession(ctx, seat.SessionID); err != nil {
			stuck = append(stuck, "@"+seat.MemberID)
		}
	}
	if len(stuck) > 0 {
		s.postSystemMessage(ctx, job.ID, fmt.Sprintf("Could not deliver the messages held for %s. Message them to continue.", strings.Join(stuck, ", ")), s.now())
	}
	return s.GetJob(ctx, projectID, job.ID)
}
