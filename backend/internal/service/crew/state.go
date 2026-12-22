// Fork addition (Crew). Read-time derivation of per-seat live state from real
// session records, job phase, and tasks. Derived state is never stored.
package crew

import (
	"context"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

type crewSessionBatchReader interface {
	ListSessions(ctx context.Context, project domain.ProjectID) ([]domain.SessionRecord, error)
}

// hydrateDerivedJobs batch-loads project sessions once so ListJobs and
// ProjectStatuses avoid N+1 GetSession queries across seats and jobs.
func (s *Service) hydrateDerivedJobs(ctx context.Context, projectID domain.ProjectID, jobs []domain.CrewJob) {
	if len(jobs) == 0 {
		return
	}
	var sessionsByID map[domain.SessionID]domain.SessionRecord
	if reader, ok := s.store.(crewSessionBatchReader); ok {
		if list, err := reader.ListSessions(ctx, projectID); err == nil {
			sessionsByID = make(map[domain.SessionID]domain.SessionRecord, len(list))
			for _, rec := range list {
				sessionsByID[rec.ID] = rec
			}
		}
	}
	for i := range jobs {
		s.hydrateDerivedJobSeatsWithMap(ctx, &jobs[i], sessionsByID)
	}
}

func (s *Service) hydrateDerivedJobSeats(ctx context.Context, job *domain.CrewJob) {
	s.hydrateDerivedJobSeatsWithMap(ctx, job, nil)
}

func (s *Service) hydrateDerivedJobSeatsWithMap(ctx context.Context, job *domain.CrewJob, sessionsByID map[domain.SessionID]domain.SessionRecord) {
	inProgressTaskByMember := make(map[string]string, len(job.Tasks))
	for _, task := range job.Tasks {
		if task.State == domain.CrewTaskInProgress && task.AssigneeID != "" {
			if _, exists := inProgressTaskByMember[task.AssigneeID]; !exists {
				inProgressTaskByMember[task.AssigneeID] = task.Title
			}
		}
	}
	for i := range job.Seats {
		seat := &job.Seats[i]
		var rec domain.SessionRecord
		var hasSession bool
		if seat.SessionID != "" {
			if sessionsByID != nil {
				rec, hasSession = sessionsByID[seat.SessionID]
			} else if loaded, ok, err := s.store.GetSession(ctx, seat.SessionID); err == nil && ok {
				rec = loaded
				hasSession = true
			}
		}
		seat.State, seat.Waiting = deriveSeatState(*job, *seat, rec, hasSession)
		seat.Doing = inProgressTaskByMember[seat.MemberID]
		if hasSession {
			if !rec.Activity.LastActivityAt.IsZero() {
				ts := rec.Activity.LastActivityAt.UTC()
				seat.LastActivityAt = &ts
			} else if !rec.UpdatedAt.IsZero() {
				ts := rec.UpdatedAt.UTC()
				seat.LastActivityAt = &ts
			}
		}
	}
	if blocked := s.budgetBlockedMembers(job.ID); len(blocked) > 0 {
		job.BudgetBlocked = blocked
	}
}

// deriveSeatState computes a seat's state and structured waiting reason purely
// from durable facts (job phase, seat fields, live session activity).
func deriveSeatState(job domain.CrewJob, seat domain.CrewJobSeat, rec domain.SessionRecord, hasSession bool) (domain.CrewSeatState, *domain.CrewSeatWait) {
	if job.Phase == domain.CrewJobPhaseDone || seat.CompletedAt != nil {
		return domain.CrewSeatDone, nil
	}
	if job.Phase == domain.CrewJobPhaseCancelled {
		return domain.CrewSeatIdle, nil
	}

	// Captain awaiting explicit desktop approval needs the user.
	if job.Phase == domain.CrewJobPhaseAwaitingApproval && seat.MemberID == domain.CrewCaptainID {
		return domain.CrewSeatNeedsYou, &domain.CrewSeatWait{Kind: domain.CrewWaitApproval}
	}

	// Standby seats stay waiting until called.
	if seat.Standby && !hasSession {
		return domain.CrewSeatWaiting, &domain.CrewSeatWait{Kind: domain.CrewWaitStandby}
	}

	// Writer queued behind the current pen holder waits for the pen even before its session spawns.
	if job.Phase == domain.CrewJobPhaseRunning && job.Pen != "" && job.Pen != seat.MemberID {
		for _, item := range job.PenQueue {
			if item.MemberID == seat.MemberID {
				return domain.CrewSeatWaiting, &domain.CrewSeatWait{Kind: domain.CrewWaitPen, AfterMemberID: job.Pen}
			}
		}
	}

	// Non-standby seats queued for kickoff after approval.
	if !hasSession {
		if job.Phase == domain.CrewJobPhaseAwaitingApproval || job.Phase == domain.CrewJobPhasePlanning {
			return domain.CrewSeatWaiting, &domain.CrewSeatWait{Kind: domain.CrewWaitStart}
		}
		return domain.CrewSeatIdle, nil
	}

	// Derive from real session record.
	if rec.ProvisionState == domain.SessionProvisionFailed {
		return domain.CrewSeatFailed, nil
	}
	if rec.ProvisionState.IsProvisioning() {
		return domain.CrewSeatWorking, nil
	}
	if rec.IsTerminated {
		if seat.CompletedAt != nil {
			return domain.CrewSeatDone, nil
		}
		return domain.CrewSeatFailed, nil
	}
	if rec.Activity.State.NeedsInput() {
		return domain.CrewSeatNeedsYou, &domain.CrewSeatWait{Kind: domain.CrewWaitInput}
	}
	switch rec.Activity.State {
	case domain.ActivityActive:
		return domain.CrewSeatWorking, nil
	case domain.ActivityExited:
		return domain.CrewSeatFailed, nil
	default:
		return domain.CrewSeatIdle, nil
	}
}
