// Fork addition (Crew). Read-time derivation of per-seat live state from real
// session records, job phase, and tasks. Derived state is never stored.
package crew

import (
	"cmp"
	"context"
	"slices"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	sessionmanager "github.com/aoagents/agent-orchestrator/backend/internal/session_manager"
)

type seatHydrationContext struct {
	held         []domain.SessionID
	sessionsByID map[domain.SessionID]domain.SessionRecord
	factsByID    map[domain.SessionID]domain.SessionModelFacts
	crew         []domain.CrewMember
	// project is nil when the caller does not need the seats' models.
	project *domain.ProjectRecord
}

func (s *Service) loadSeatHydrationContext(ctx context.Context, projectID domain.ProjectID, jobID string, crew []domain.CrewMember, project *domain.ProjectRecord) seatHydrationContext {
	hctx := seatHydrationContext{crew: crew, project: project}
	var err error
	hctx.held, err = s.store.CrewSessionsWithHeldTurns(ctx, projectID, jobID)
	s.logFailure("read held messages", jobID, err)
	if jobID == "" {
		if list, err := s.store.ListSessions(ctx, projectID); err == nil {
			hctx.sessionsByID = make(map[domain.SessionID]domain.SessionRecord, len(list))
			for _, rec := range list {
				hctx.sessionsByID[rec.ID] = rec
			}
		}
	}
	if project != nil {
		hctx.factsByID, err = s.store.ListSessionModelFacts(ctx, projectID, jobID)
		s.logFailure("read member models", jobID, err)
	}
	return hctx
}

// hydrateDerivedJobs reads the project's sessions once for all jobs, and their models when project is set.
func (s *Service) hydrateDerivedJobs(ctx context.Context, projectID domain.ProjectID, jobs []domain.CrewJob, crew []domain.CrewMember, project *domain.ProjectRecord) {
	if len(jobs) == 0 {
		return
	}
	hctx := s.loadSeatHydrationContext(ctx, projectID, "", crew, project)
	for i := range jobs {
		s.hydrateDerivedJobSeatsWithContext(ctx, &jobs[i], hctx)
	}
}

// hydrateDerivedJobSeats fills one job's seat states, without their models.
func (s *Service) hydrateDerivedJobSeats(ctx context.Context, job *domain.CrewJob, crew []domain.CrewMember) {
	s.hydrateDerivedJobSeatsWithContext(ctx, job, s.loadSeatHydrationContext(ctx, job.ProjectID, job.ID, crew, nil))
}

func (s *Service) hydrateDerivedJobSeatsWithContext(ctx context.Context, job *domain.CrewJob, hctx seatHydrationContext) {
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
			if hctx.sessionsByID != nil {
				rec, hasSession = hctx.sessionsByID[seat.SessionID]
			} else if loaded, ok, err := s.store.GetSession(ctx, seat.SessionID); err == nil && ok {
				rec = loaded
				hasSession = true
			}
		}
		seat.State, seat.Waiting = deriveSeatState(*job, *seat, rec, hasSession)
		if (seat.State == domain.CrewSeatIdle || seat.State == domain.CrewSeatWaiting) && waitsBehindPen(*job, hctx.crew, seat.MemberID) &&
			(slices.Contains(hctx.held, seat.SessionID) || slices.ContainsFunc(job.PenQueue, func(item domain.CrewPenQueueItem) bool { return item.MemberID == seat.MemberID })) {
			seat.State, seat.Waiting = domain.CrewSeatWaiting, &domain.CrewSeatWait{Kind: domain.CrewWaitPen, AfterMemberID: job.Pen}
		}
		seat.Doing = inProgressTaskByMember[seat.MemberID]

		if hctx.project != nil {
			hctx.hydrateSeatModel(seat, rec)
		}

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
	job.BudgetBlocked = s.budgetBlockedMembers(job.ID)
}

func (h seatHydrationContext) hydrateSeatModel(seat *domain.CrewJobSeat, rec domain.SessionRecord) {
	member, _ := domain.CrewMemberByID(h.crew, seat.MemberID)
	facts := h.factsByID[seat.SessionID]
	startsOn := cmp.Or(member.Harness, h.project.Config.Worker.Harness)
	seat.Harness = cmp.Or(rec.Harness, startsOn)
	if seat.Harness != startsOn {
		member.Model, member.Effort = "", ""
	}
	member.Harness = seat.Harness
	configured := sessionmanager.EffectiveSpawnAgentConfig(memberSpawnConfig("", member, ""), h.project.Config)
	seat.ObservedModel, seat.ObservedEffort = domain.ResolveObservedModel(facts.Observed, facts.ModelReroute, facts.UsageModel)
	seat.ConfiguredModel = cmp.Or(facts.ConfiguredModel, configured.Model)
	seat.ConfiguredEffort = cmp.Or(facts.ConfiguredEffort, configured.Effort)
}

func waitsBehindPen(job domain.CrewJob, crew []domain.CrewMember, memberID string) bool {
	return job.Phase == domain.CrewJobPhaseRunning && job.Pen != "" && job.Pen != memberID && needsPen(job, crew, memberID)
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
