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

type crewModelFactsReader interface {
	ListSessionModelFacts(ctx context.Context, projectID domain.ProjectID) (map[domain.SessionID]domain.SessionModelFacts, error)
}

type seatHydrationContext struct {
	sessionsByID map[domain.SessionID]domain.SessionRecord
	factsByID    map[domain.SessionID]domain.SessionModelFacts
	crewByID     map[string]domain.CrewMember
	projectCfg   domain.ProjectConfig
}

func (s *Service) loadSeatHydrationContext(ctx context.Context, projectID domain.ProjectID, batchSessions bool) seatHydrationContext {
	var hctx seatHydrationContext
	if batchSessions {
		if reader, ok := s.store.(crewSessionBatchReader); ok {
			if list, err := reader.ListSessions(ctx, projectID); err == nil {
				hctx.sessionsByID = make(map[domain.SessionID]domain.SessionRecord, len(list))
				for _, rec := range list {
					hctx.sessionsByID[rec.ID] = rec
				}
			}
		}
	}
	if reader, ok := s.store.(crewModelFactsReader); ok {
		if facts, err := reader.ListSessionModelFacts(ctx, projectID); err == nil {
			hctx.factsByID = facts
		}
	}
	if saved, err := s.store.CrewMembers(ctx, projectID); err == nil {
		crew := domain.CrewOrDefaults(saved)
		hctx.crewByID = make(map[string]domain.CrewMember, len(crew))
		for _, m := range crew {
			hctx.crewByID[m.ID] = m
		}
	}
	if proj, found, err := s.store.GetProject(ctx, string(projectID)); err == nil && found {
		hctx.projectCfg = proj.Config
	}
	return hctx
}

// hydrateDerivedJobs batch-loads project sessions and model facts once so
// ListJobs and ProjectStatuses avoid N+1 queries across seats and jobs.
func (s *Service) hydrateDerivedJobs(ctx context.Context, projectID domain.ProjectID, jobs []domain.CrewJob) {
	if len(jobs) == 0 {
		return
	}
	hctx := s.loadSeatHydrationContext(ctx, projectID, true)
	for i := range jobs {
		s.hydrateDerivedJobSeatsWithContext(ctx, &jobs[i], hctx)
	}
}

func (s *Service) hydrateDerivedJobSeats(ctx context.Context, job *domain.CrewJob) {
	hctx := s.loadSeatHydrationContext(ctx, job.ProjectID, false)
	s.hydrateDerivedJobSeatsWithContext(ctx, job, hctx)
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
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
	projWorkerHarness := hctx.projectCfg.Worker.Harness
	projWorkerModel := firstNonEmpty(hctx.projectCfg.Worker.AgentConfig.Model, hctx.projectCfg.AgentConfig.Model)
	projWorkerEffort := firstNonEmpty(hctx.projectCfg.Worker.AgentConfig.Effort, hctx.projectCfg.AgentConfig.Effort)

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
		seat.Doing = inProgressTaskByMember[seat.MemberID]

		member := hctx.crewByID[seat.MemberID]
		harness := member.Harness
		if hasSession && rec.Harness != "" {
			harness = rec.Harness
		}
		if harness == "" {
			harness = projWorkerHarness
		}
		seat.Harness = harness

		facts := hctx.factsByID[seat.SessionID]
		obsModel, obsEffort := domain.ResolveObservedModel(facts.Observed, facts.ModelReroute, facts.UsageModel)
		seat.ObservedModel = obsModel
		seat.ObservedEffort = obsEffort
		seat.ConfiguredModel = firstNonEmpty(facts.ConfiguredModel, member.Model, projWorkerModel)
		seat.ConfiguredEffort = firstNonEmpty(facts.ConfiguredEffort, member.Effort, projWorkerEffort)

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
