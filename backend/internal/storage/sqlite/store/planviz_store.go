// Fork addition (Plans): revision history storage for AO session plans and crew job plans.
package store

import (
	"context"
	"database/sql"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// PlanvizRevisionRow is one stored plan snapshot with its revision number and timestamp.
type PlanvizRevisionRow struct {
	Revision   int
	PlanJSON   string
	RecordedAt time.Time
}

func parsePlanvizTime(raw string) time.Time {
	if t, err := time.Parse(time.RFC3339Nano, raw); err == nil {
		return t
	}
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return t
	}
	return time.Time{}
}

// InProjectionTx reports whether ctx carries an active provider-event projection transaction.
func InProjectionTx(ctx context.Context) bool {
	q, ok := ctx.Value(conversationProjectionTxKey{}).(*gen.Queries)
	return ok && q != nil
}

// withPlanvizTx runs fn inside the active projection transaction when ctx already carries
// one (avoiding re-taking writeMu on the same goroutine), or acquires writeMu and opens
// a standalone write transaction otherwise.
func (s *Store) withPlanvizTx(ctx context.Context, what string, fn func(*gen.Queries) error) error {
	if InProjectionTx(ctx) {
		return s.inTx(ctx, what, fn)
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, what, fn)
}

// AppendPlanvizRevision records a new revision for a conversation turn when isSame
// reports that the plan changed since the latest stored revision. When the revision
// count exceeds maxRevisions (>= 2), oldest middle revisions are pruned while the
// first and trailing revisions are preserved.
func (s *Store) AppendPlanvizRevision(
	ctx context.Context,
	conversationID, providerTurnID, planJSON string,
	recordedAt time.Time,
	maxRevisions int,
	isSame func(prevJSON string) bool,
) (int, bool, error) {
	var revNum int
	var recorded bool
	err := s.withPlanvizTx(ctx, "append planviz revision", func(q *gen.Queries) error {
		latest, err := q.LatestPlanvizRevision(ctx, gen.LatestPlanvizRevisionParams{
			ConversationID: conversationID,
			ProviderTurnID: providerTurnID,
		})
		switch {
		case err == nil:
			if isSame != nil && isSame(latest.PlanJson) {
				revNum = int(latest.Revision)
				return nil
			}
			revNum = int(latest.Revision) + 1
		case errors.Is(err, sql.ErrNoRows):
			revNum = 1
		default:
			return err
		}

		if err := q.InsertPlanvizRevision(ctx, gen.InsertPlanvizRevisionParams{
			ConversationID: conversationID,
			ProviderTurnID: providerTurnID,
			Revision:       int64(revNum),
			PlanJson:       planJSON,
			RecordedAt:     recordedAt.UTC().Format(time.RFC3339Nano),
		}); err != nil {
			return err
		}
		recorded = true

		if maxRevisions >= 2 {
			count, err := q.CountPlanvizRevisions(ctx, gen.CountPlanvizRevisionsParams{
				ConversationID: conversationID,
				ProviderTurnID: providerTurnID,
			})
			if err != nil {
				return err
			}
			if count > int64(maxRevisions) {
				first, err := q.FirstPlanvizRevision(ctx, gen.FirstPlanvizRevisionParams{
					ConversationID: conversationID,
					ProviderTurnID: providerTurnID,
				})
				if err != nil {
					return err
				}
				cutoff, err := q.CutoffPlanvizRevision(ctx, gen.CutoffPlanvizRevisionParams{
					ConversationID: conversationID,
					ProviderTurnID: providerTurnID,
					Offset:         int64(maxRevisions - 2),
				})
				if err != nil {
					return err
				}
				if err := q.DeletePlanvizMiddleRevisions(ctx, gen.DeletePlanvizMiddleRevisionsParams{
					ConversationID: conversationID,
					ProviderTurnID: providerTurnID,
					Revision:       first,
					Revision_2:     cutoff,
				}); err != nil {
					return err
				}
			}
		}
		return nil
	})
	return revNum, recorded, err
}

// ListPlanvizRevisions returns all stored revisions for a conversation turn in revision order.
func (s *Store) ListPlanvizRevisions(ctx context.Context, conversationID, providerTurnID string) ([]PlanvizRevisionRow, error) {
	rows, err := s.conversationReader(ctx).ListPlanvizRevisions(ctx, gen.ListPlanvizRevisionsParams{
		ConversationID: conversationID,
		ProviderTurnID: providerTurnID,
	})
	if err != nil {
		return nil, errors.Errorf("list planviz revisions for %s/%s: %w", conversationID, providerTurnID, err)
	}
	out := make([]PlanvizRevisionRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, PlanvizRevisionRow{
			Revision:   int(r.Revision),
			PlanJSON:   r.PlanJson,
			RecordedAt: parsePlanvizTime(r.RecordedAt),
		})
	}
	return out, nil
}

// LatestPlanvizTurnForConversation returns the most recently recorded turn key for a conversation.
func (s *Store) LatestPlanvizTurnForConversation(ctx context.Context, conversationID string) (string, bool, error) {
	turnID, err := s.conversationReader(ctx).LatestPlanvizTurnForConversation(ctx, conversationID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, errors.Errorf("latest planviz turn for %s: %w", conversationID, err)
	}
	return turnID, true, nil
}

// PlanvizConversationSessionID returns the session ID linked to a conversation, if any.
func (s *Store) PlanvizConversationSessionID(ctx context.Context, conversationID string) (string, bool, error) {
	raw, err := s.conversationReader(ctx).PlanvizConversationSessionID(ctx, conversationID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, errors.Errorf("planviz conversation session id for %s: %w", conversationID, err)
	}
	if raw == nil || *raw == "" {
		return "", false, nil
	}
	return string(*raw), true, nil
}

// AppendPlanvizCrewRevision records a new revision for a crew job when isSame
// reports that the job's task snapshot changed since the latest stored revision.
func (s *Store) AppendPlanvizCrewRevision(
	ctx context.Context,
	crewJobID, planJSON string,
	recordedAt time.Time,
	maxRevisions int,
	isSame func(prevJSON string) bool,
) (int, bool, error) {
	var revNum int
	var recorded bool
	err := s.withPlanvizTx(ctx, "append planviz crew revision", func(q *gen.Queries) error {
		latest, err := q.LatestPlanvizCrewRevision(ctx, crewJobID)
		switch {
		case err == nil:
			if isSame != nil && isSame(latest.PlanJson) {
				revNum = int(latest.Revision)
				return nil
			}
			revNum = int(latest.Revision) + 1
		case errors.Is(err, sql.ErrNoRows):
			revNum = 1
		default:
			return err
		}

		if err := q.InsertPlanvizCrewRevision(ctx, gen.InsertPlanvizCrewRevisionParams{
			CrewJobID:  crewJobID,
			Revision:   int64(revNum),
			PlanJson:   planJSON,
			RecordedAt: recordedAt.UTC().Format(time.RFC3339Nano),
		}); err != nil {
			return err
		}
		recorded = true

		if maxRevisions >= 2 {
			count, err := q.CountPlanvizCrewRevisions(ctx, crewJobID)
			if err != nil {
				return err
			}
			if count > int64(maxRevisions) {
				first, err := q.FirstPlanvizCrewRevision(ctx, crewJobID)
				if err != nil {
					return err
				}
				cutoff, err := q.CutoffPlanvizCrewRevision(ctx, gen.CutoffPlanvizCrewRevisionParams{
					CrewJobID: crewJobID,
					Offset:    int64(maxRevisions - 2),
				})
				if err != nil {
					return err
				}
				if err := q.DeletePlanvizCrewMiddleRevisions(ctx, gen.DeletePlanvizCrewMiddleRevisionsParams{
					CrewJobID:  crewJobID,
					Revision:   first,
					Revision_2: cutoff,
				}); err != nil {
					return err
				}
			}
		}
		return nil
	})
	return revNum, recorded, err
}

// PlanvizSessionLatestRow holds the newest stored plan revision for one conversation.
type PlanvizSessionLatestRow struct {
	ConversationID string
	SessionID      string
	ProviderTurnID string
	Revision       int
	PlanJSON       string
	RecordedAt     time.Time
	StartedAt      time.Time
}

// PlanvizPendingApprovalRow holds one pending approval activity for a conversation.
type PlanvizPendingApprovalRow struct {
	ConversationID string
	SessionID      string
	Summary        string
	DetailJSON     string
	UpdatedAt      time.Time
}

// PlanvizOpenTurnRow identifies an open (running/queued) turn for a conversation.
type PlanvizOpenTurnRow struct {
	ConversationID string
	ProviderTurnID string
}

// ListLatestPlanvizSessionRevisions returns the newest stored plan revision for every
// conversation that has at least one recorded revision.
func (s *Store) ListLatestPlanvizSessionRevisions(ctx context.Context) ([]PlanvizSessionLatestRow, error) {
	rows, err := s.conversationReader(ctx).ListLatestPlanvizSessionRevisions(ctx)
	if err != nil {
		return nil, errors.Errorf("list latest planviz session revisions: %w", err)
	}
	out := make([]PlanvizSessionLatestRow, 0, len(rows))
	for _, r := range rows {
		var sid string
		if r.SessionID != nil {
			sid = string(*r.SessionID)
		}
		var startedAt time.Time
		switch v := r.StartedAt.(type) {
		case string:
			startedAt = parsePlanvizTime(v)
		case []byte:
			startedAt = parsePlanvizTime(string(v))
		}
		out = append(out, PlanvizSessionLatestRow{
			ConversationID: r.ConversationID,
			SessionID:      sid,
			ProviderTurnID: r.ProviderTurnID,
			Revision:       int(r.Revision),
			PlanJSON:       r.PlanJson,
			RecordedAt:     parsePlanvizTime(r.RecordedAt),
			StartedAt:      startedAt,
		})
	}
	return out, nil
}

// ListPlanvizPendingApprovals returns pending approval activities across conversations.
func (s *Store) ListPlanvizPendingApprovals(ctx context.Context) ([]PlanvizPendingApprovalRow, error) {
	rows, err := s.conversationReader(ctx).ListPlanvizPendingApprovals(ctx)
	if err != nil {
		return nil, errors.Errorf("list planviz pending approvals: %w", err)
	}
	out := make([]PlanvizPendingApprovalRow, 0, len(rows))
	for _, r := range rows {
		var sid string
		if r.SessionID != nil {
			sid = string(*r.SessionID)
		}
		out = append(out, PlanvizPendingApprovalRow{
			ConversationID: r.ConversationID,
			SessionID:      sid,
			Summary:        r.Summary,
			DetailJSON:     r.DetailJson,
			UpdatedAt:      r.UpdatedAt.UTC(),
		})
	}
	return out, nil
}

// ListPlanvizOpenTurnConversations returns conversations that currently have a running or queued turn.
func (s *Store) ListPlanvizOpenTurnConversations(ctx context.Context) ([]PlanvizOpenTurnRow, error) {
	rows, err := s.conversationReader(ctx).ListPlanvizOpenTurnConversations(ctx)
	if err != nil {
		return nil, errors.Errorf("list planviz open turn conversations: %w", err)
	}
	out := make([]PlanvizOpenTurnRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, PlanvizOpenTurnRow{
			ConversationID: r.ConversationID,
			ProviderTurnID: r.ProviderTurnID,
		})
	}
	return out, nil
}

// ListPlanvizCrewRevisions returns all stored revisions for a crew job in revision order.
func (s *Store) ListPlanvizCrewRevisions(ctx context.Context, crewJobID string) ([]PlanvizRevisionRow, error) {
	rows, err := s.conversationReader(ctx).ListPlanvizCrewRevisions(ctx, crewJobID)
	if err != nil {
		return nil, errors.Errorf("list planviz crew revisions for %s: %w", crewJobID, err)
	}
	out := make([]PlanvizRevisionRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, PlanvizRevisionRow{
			Revision:   int(r.Revision),
			PlanJSON:   r.PlanJson,
			RecordedAt: parsePlanvizTime(r.RecordedAt),
		})
	}
	return out, nil
}
