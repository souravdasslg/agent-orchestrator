// Fork addition (Plans): read-side join between structured plans and chat plan-mode switch_mode approvals.
package planviz

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

type switchModeOutcome string

const (
	switchModeNone     switchModeOutcome = ""
	switchModePending  switchModeOutcome = "pending"
	switchModeAccepted switchModeOutcome = "accepted"
	switchModeRejected switchModeOutcome = "rejected"
)

const fallbackAcceptWindow = 10 * time.Minute

func inspectSwitchModeApproval(row store.PlanvizSessionApprovalRow) (switchModeOutcome, time.Time, bool) {
	if _, ok := parseSwitchModeApproval(row.Summary, []byte(row.DetailJSON)); !ok {
		return switchModeNone, time.Time{}, false
	}
	ts := row.UpdatedAt
	if ts.IsZero() {
		ts = row.CreatedAt
	}
	switch domain.ActivityStatus(row.Status) {
	case domain.ActivityStatusPending:
		return switchModePending, ts, true
	case domain.ActivityStatusCancelled, domain.ActivityStatusFailed:
		return switchModeRejected, ts, true
	case domain.ActivityStatusResolved, domain.ActivityStatusCompleted:
		var detail map[string]any
		if json.Unmarshal([]byte(row.DetailJSON), &detail) == nil {
			for _, key := range []string{"decision", "resolution", "outcome", "status"} {
				if raw, ok := detail[key].(string); ok {
					lower := strings.ToLower(strings.TrimSpace(raw))
					if lower == "deny" || lower == "denied" || lower == "reject" || lower == "rejected" || lower == "cancel" || lower == "cancelled" {
						return switchModeRejected, ts, true
					}
				}
			}
			if approved, ok := detail["approved"].(bool); ok && !approved {
				return switchModeRejected, ts, true
			}
		}
		return switchModeAccepted, ts, true
	default:
		return switchModeNone, ts, false
	}
}

func (s *Service) lockPlanReconcile(planID string) func() {
	s.planReconcileMu.Lock()
	m, ok := s.planLocks[planID]
	if !ok {
		m = &sync.Mutex{}
		s.planLocks[planID] = m
	}
	s.planReconcileMu.Unlock()
	m.Lock()
	return m.Unlock
}

// latestSwitchMode returns the session's newest plan-mode approval. No older one counts, so an old accept cannot approve a later rejected cycle.
func (s *Service) latestSwitchMode(ctx context.Context, sessionID domain.SessionID) (id string, outcome switchModeOutcome, at time.Time, ok bool) {
	rows, err := s.store.ListSessionApprovalActivities(ctx, sessionID)
	if err != nil {
		return "", switchModeNone, time.Time{}, false
	}
	for _, row := range rows {
		if outcome, at, ok := inspectSwitchModeApproval(row); ok {
			return row.ID, outcome, at, true
		}
	}
	return "", switchModeNone, time.Time{}, false
}

// recentAcceptedSwitchMode checks the fallback path: when an agent could not call
// plan_propose inside plan mode and proposes immediately after the user accepted
// the plan-mode approval, that accept approves the new proposal automatically.
func (s *Service) recentAcceptedSwitchMode(ctx context.Context, sessionID domain.SessionID, now time.Time, alreadyConsumed func(string) bool) (string, time.Time, bool) {
	if s.store == nil || sessionID == "" {
		return "", time.Time{}, false
	}
	id, outcome, ts, ok := s.latestSwitchMode(ctx, sessionID)
	if !ok || alreadyConsumed(id) || outcome != switchModeAccepted || ts.IsZero() ||
		now.Sub(ts) > fallbackAcceptWindow || ts.Sub(now) > time.Minute {
		return "", time.Time{}, false
	}
	return id, ts, true
}

// reconcilePlanModeApproval performs the read-side join for a session's proposed
// structured plan against any switch_mode approval activity in its conversation.
// Nothing is hooked into the chat projection (which holds writeMu).
func (s *Service) reconcilePlanModeApproval(ctx context.Context, sp domain.StructuredPlan) domain.StructuredPlan {
	if s.store == nil || sp.CrewJobID != "" || sp.SessionID == "" || sp.State != domain.StructuredPlanProposed {
		return sp
	}

	unlock := s.lockPlanReconcile(sp.ID)
	defer unlock()

	current, ok, err := s.store.GetStructuredPlan(ctx, sp.ID)
	if err != nil || !ok || current.State != domain.StructuredPlanProposed {
		if ok {
			return current
		}
		return sp
	}

	approvalID, outcome, ts, ok := s.latestSwitchMode(ctx, current.SessionID)
	if !ok || current.HasConsumedApproval(approvalID) {
		return current
	}
	proposedAt := current.CreatedAt
	if current.ProposedAt != nil && !current.ProposedAt.IsZero() {
		proposedAt = *current.ProposedAt
	}
	// Only resolve against a switch_mode approval created or updated around/after the plan proposal.
	if !ts.IsZero() && ts.Before(proposedAt.Add(-time.Second)) {
		return current
	}
	switch outcome {
	case switchModeAccepted:
		approvedAt := ts
		if approvedAt.IsZero() {
			approvedAt = s.now().UTC()
		}
		next := current
		next.State = domain.StructuredPlanApproved
		next.ApprovedAt = &approvedAt
		next.UpdatedAt = approvedAt
		next.AddConsumedApproval(approvalID)
		if saved, err := s.approvePlan(ctx, next); err == nil {
			return saved
		}
	case switchModeRejected:
		now := s.now().UTC()
		if updated, ok, err := s.store.MutateStructuredPlan(ctx, current.ID, func(p *domain.StructuredPlan) error {
			if p.State != domain.StructuredPlanProposed {
				return nil
			}
			p.State = domain.StructuredPlanCancelled
			p.AddConsumedApproval(approvalID)
			p.UpdatedAt = now
			return nil
		}); err == nil && ok {
			return updated
		}
	}
	return current
}
