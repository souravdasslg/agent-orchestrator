// Fork addition (Plans): revision history storage for AO session plans and crew job plans.
package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// PlanvizRevisionRow is one stored plan snapshot with its revision number and timestamp.
type PlanvizRevisionRow struct {
	Revision   int
	PlanJSON   string
	RecordedAt time.Time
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

type revisionTableOps struct {
	what   string
	latest func(q *gen.Queries) (rev int64, planJSON string, err error)
	insert func(q *gen.Queries, rev int64, planJSON, recordedAt string) error
	prune  func(q *gen.Queries, keepTail int64) error
}

func (s *Store) appendPlanvizRow(
	ctx context.Context,
	planJSON string,
	recordedAt time.Time,
	maxRevisions int,
	isSame func(prevJSON string) bool,
	ops revisionTableOps,
) (int, bool, error) {
	var revNum int
	var recorded bool
	err := s.withPlanvizTx(ctx, ops.what, func(q *gen.Queries) error {
		latestRev, latestJSON, err := ops.latest(q)
		switch {
		case err == nil:
			if isSame != nil && isSame(latestJSON) {
				revNum = int(latestRev)
				return nil
			}
			revNum = int(latestRev) + 1
		case errors.Is(err, sql.ErrNoRows):
			revNum = 1
		default:
			return err
		}

		if err := ops.insert(q, int64(revNum), planJSON, formatCrewTime(recordedAt)); err != nil {
			return err
		}
		recorded = true

		if maxRevisions >= 2 && revNum > maxRevisions {
			if err := ops.prune(q, int64(maxRevisions-1)); err != nil {
				return err
			}
		}
		return nil
	})
	return revNum, recorded, err
}

// AppendPlanvizRevision records a new revision for a conversation turn when isSame
// reports that the plan changed since the latest stored revision.
func (s *Store) AppendPlanvizRevision(
	ctx context.Context,
	conversationID, providerTurnID, planJSON string,
	recordedAt time.Time,
	maxRevisions int,
	isSame func(prevJSON string) bool,
) (int, bool, error) {
	return s.appendPlanvizRow(ctx, planJSON, recordedAt, maxRevisions, isSame, revisionTableOps{
		what: "append planviz revision",
		latest: func(q *gen.Queries) (int64, string, error) {
			row, err := q.LatestPlanvizRevision(ctx, gen.LatestPlanvizRevisionParams{
				ConversationID: conversationID,
				ProviderTurnID: providerTurnID,
			})
			return row.Revision, row.PlanJson, err
		},
		insert: func(q *gen.Queries, rev int64, body, ts string) error {
			return q.InsertPlanvizRevision(ctx, gen.InsertPlanvizRevisionParams{
				ConversationID: conversationID,
				ProviderTurnID: providerTurnID,
				Revision:       rev,
				PlanJson:       body,
				RecordedAt:     ts,
			})
		},
		prune: func(q *gen.Queries, keepTail int64) error {
			return q.PrunePlanvizRevisions(ctx, gen.PrunePlanvizRevisionsParams{
				ConversationID: conversationID,
				ProviderTurnID: providerTurnID,
				KeepTail:       keepTail,
			})
		},
	})
}

func mapRevisionRows[T any](rows []T, extract func(T) (int64, string, string)) []PlanvizRevisionRow {
	out := make([]PlanvizRevisionRow, 0, len(rows))
	for _, r := range rows {
		rev, body, ts := extract(r)
		out = append(out, PlanvizRevisionRow{
			Revision:   int(rev),
			PlanJSON:   body,
			RecordedAt: parseCrewTime(ts),
		})
	}
	return out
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
	return mapRevisionRows(rows, func(r gen.PlanvizRevision) (int64, string, string) {
		return r.Revision, r.PlanJson, r.RecordedAt
	}), nil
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
	return s.appendPlanvizRow(ctx, planJSON, recordedAt, maxRevisions, isSame, revisionTableOps{
		what: "append planviz crew revision",
		latest: func(q *gen.Queries) (int64, string, error) {
			row, err := q.LatestPlanvizCrewRevision(ctx, crewJobID)
			return row.Revision, row.PlanJson, err
		},
		insert: func(q *gen.Queries, rev int64, body, ts string) error {
			return q.InsertPlanvizCrewRevision(ctx, gen.InsertPlanvizCrewRevisionParams{
				CrewJobID:  crewJobID,
				Revision:   rev,
				PlanJson:   body,
				RecordedAt: ts,
			})
		},
		prune: func(q *gen.Queries, keepTail int64) error {
			return q.PrunePlanvizCrewRevisions(ctx, gen.PrunePlanvizCrewRevisionsParams{
				CrewJobID: crewJobID,
				KeepTail:  keepTail,
			})
		},
	})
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

func mapLatestPlanvizSessionRow(
	conversationID string,
	sessionID *domain.SessionID,
	providerTurnID string,
	revision int64,
	planJSON, recordedAt string,
	startedAtRaw interface{},
) PlanvizSessionLatestRow {
	var sid string
	if sessionID != nil {
		sid = string(*sessionID)
	}
	var startedAt time.Time
	switch v := startedAtRaw.(type) {
	case string:
		startedAt = parseCrewTime(v)
	case []byte:
		startedAt = parseCrewTime(string(v))
	}
	return PlanvizSessionLatestRow{
		ConversationID: conversationID,
		SessionID:      sid,
		ProviderTurnID: providerTurnID,
		Revision:       int(revision),
		PlanJSON:       planJSON,
		RecordedAt:     parseCrewTime(recordedAt),
		StartedAt:      startedAt,
	}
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
		out = append(out, mapLatestPlanvizSessionRow(
			r.ConversationID, r.SessionID, r.ProviderTurnID,
			r.Revision, r.PlanJson, r.RecordedAt, r.StartedAt,
		))
	}
	return out, nil
}

// ListLatestPlanvizSessionRevisionsByProject returns the newest stored plan revision
// for conversations belonging to one project.
func (s *Store) ListLatestPlanvizSessionRevisionsByProject(ctx context.Context, projectID domain.ProjectID) ([]PlanvizSessionLatestRow, error) {
	pid := projectID
	rows, err := s.conversationReader(ctx).ListLatestPlanvizSessionRevisionsByProject(ctx, &pid)
	if err != nil {
		return nil, errors.Errorf("list latest planviz session revisions for %s: %w", projectID, err)
	}
	out := make([]PlanvizSessionLatestRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, mapLatestPlanvizSessionRow(
			r.ConversationID, r.SessionID, r.ProviderTurnID,
			r.Revision, r.PlanJson, r.RecordedAt, r.StartedAt,
		))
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

// ListLatestTurnEnds returns when each of the sessions last finished a turn. Unlike the session's activity time, a daemon restart does not move it.
func (s *Store) ListLatestTurnEnds(ctx context.Context, sessions []domain.SessionID) (map[domain.SessionID]time.Time, error) {
	encoded, err := json.Marshal(sessions)
	if err != nil {
		return nil, errors.Errorf("encode turn end sessions: %w", err)
	}
	rows, err := s.conversationReader(ctx).ListLatestTurnEnds(ctx, string(encoded))
	if err != nil {
		return nil, errors.Errorf("list latest turn ends: %w", err)
	}
	out := make(map[domain.SessionID]time.Time, len(rows))
	for _, r := range rows {
		at := parseCrewTime(r.EndedAt)
		if at.IsZero() {
			at, _ = time.Parse(turnTimeLayout, r.EndedAt)
		}
		if !at.IsZero() {
			out[domain.SessionID(r.SessionID)] = at.UTC()
		}
	}
	return out, nil
}

const turnTimeLayout = "2006-01-02 15:04:05.999999999 -0700 MST"

// ListPlanvizCrewRevisions returns all stored revisions for a crew job in revision order.
func (s *Store) ListPlanvizCrewRevisions(ctx context.Context, crewJobID string) ([]PlanvizRevisionRow, error) {
	rows, err := s.conversationReader(ctx).ListPlanvizCrewRevisions(ctx, crewJobID)
	if err != nil {
		return nil, errors.Errorf("list planviz crew revisions for %s: %w", crewJobID, err)
	}
	return mapRevisionRows(rows, func(r gen.PlanvizCrewRevision) (int64, string, string) {
		return r.Revision, r.PlanJson, r.RecordedAt
	}), nil
}

// PlanvizSessionApprovalRow holds one approval activity for read-side plan-mode join.
type PlanvizSessionApprovalRow struct {
	ID             string
	ConversationID string
	Status         string
	Summary        string
	DetailJSON     string
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

// ListSessionApprovalActivities returns recent approval activities for a session.
func (s *Store) ListSessionApprovalActivities(ctx context.Context, sessionID domain.SessionID) ([]PlanvizSessionApprovalRow, error) {
	sid := sessionID
	rows, err := s.conversationReader(ctx).ListSessionApprovalActivities(ctx, &sid)
	if err != nil {
		return nil, errors.Errorf("list approval activities for %s: %w", sessionID, err)
	}
	out := make([]PlanvizSessionApprovalRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, PlanvizSessionApprovalRow{
			ID:             r.ID,
			ConversationID: r.ConversationID,
			Status:         string(r.Status),
			Summary:        r.Summary,
			DetailJSON:     r.DetailJson,
			CreatedAt:      r.CreatedAt.UTC(),
			UpdatedAt:      r.UpdatedAt.UTC(),
		})
	}
	return out, nil
}
