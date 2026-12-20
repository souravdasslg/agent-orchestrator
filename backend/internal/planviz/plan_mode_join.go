// Fork addition (Plans): read-side join between structured plans and chat plan-mode switch_mode approvals.
package planviz

import (
	"context"
	"encoding/json"
	"strings"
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

// recentAcceptedSwitchMode checks the fallback path: when an agent could not call
// plan_propose inside plan mode and proposes immediately after the user accepted
// the plan-mode approval, that accept approves the new proposal automatically.
func (s *Service) recentAcceptedSwitchMode(ctx context.Context, sessionID domain.SessionID, now time.Time) (time.Time, bool) {
	if s.store == nil || sessionID == "" {
		return time.Time{}, false
	}
	rows, err := s.store.ListSessionApprovalActivities(ctx, sessionID)
	if err != nil {
		return time.Time{}, false
	}
	for _, row := range rows {
		outcome, ts, ok := inspectSwitchModeApproval(row)
		if !ok {
			continue
		}
		if outcome == switchModeAccepted && !ts.IsZero() && now.Sub(ts) <= fallbackAcceptWindow && ts.Sub(now) <= time.Minute {
			return ts, true
		}
		// Stop at the latest switch_mode approval so an older accept cannot approve a later rejected cycle.
		return time.Time{}, false
	}
	return time.Time{}, false
}

// reconcilePlanModeApproval performs the read-side join for a session's proposed
// structured plan against any switch_mode approval activity in its conversation.
// Nothing is hooked into the chat projection (which holds writeMu).
func (s *Service) reconcilePlanModeApproval(ctx context.Context, sp domain.StructuredPlan) domain.StructuredPlan {
	if s.store == nil || sp.CrewJobID != "" || sp.SessionID == "" || sp.State != domain.StructuredPlanProposed {
		return sp
	}
	rows, err := s.store.ListSessionApprovalActivities(ctx, sp.SessionID)
	if err != nil {
		return sp
	}
	for _, row := range rows {
		outcome, ts, ok := inspectSwitchModeApproval(row)
		if !ok {
			continue
		}
		// Only resolve against a switch_mode approval created or updated around/after the plan proposal.
		if !ts.IsZero() && ts.Before(sp.CreatedAt.Add(-time.Second)) {
			return sp
		}
		switch outcome {
		case switchModeAccepted:
			approvedAt := ts
			if approvedAt.IsZero() {
				approvedAt = s.now().UTC()
			}
			sp.State = domain.StructuredPlanApproved
			sp.ApprovedAt = &approvedAt
			sp.UpdatedAt = approvedAt
			if s.onPlanApproved != nil {
				_ = s.onPlanApproved(ctx, sp)
			}
			if saved, err := s.store.SaveStructuredPlan(ctx, sp, domain.PlanRevisionApproved, store.DefaultMaxStructuredPlanRevisions); err == nil {
				return saved
			}
			return sp
		case switchModeRejected:
			now := s.now().UTC()
			if updated, ok, err := s.store.MutateStructuredPlan(ctx, sp.ID, func(p *domain.StructuredPlan) error {
				p.State = domain.StructuredPlanCancelled
				p.UpdatedAt = now
				return nil
			}); err == nil && ok {
				return updated
			}
			sp.State = domain.StructuredPlanCancelled
			sp.UpdatedAt = now
			return sp
		case switchModePending:
			return sp
		}
	}
	return sp
}
