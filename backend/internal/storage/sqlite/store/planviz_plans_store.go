// Fork addition (Plans): persistence for structured plans (single JSON payload) and revision history.
package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// DefaultMaxStructuredPlanRevisions caps stored revision history per structured plan.
const DefaultMaxStructuredPlanRevisions = 200

var structuredPlanNotifiers sync.Map

// SetPlanvizPlanNotifier implements the SetPlanvizPlanNotifier operation.
func (s *Store) SetPlanvizPlanNotifier(fn func(planID string)) {
	if s == nil {
		return
	}
	if fn == nil {
		structuredPlanNotifiers.Delete(s)
		return
	}
	structuredPlanNotifiers.Store(s, fn)
}

func (s *Store) notifyStructuredPlan(planID string) {
	if s == nil || planID == "" {
		return
	}
	if raw, ok := structuredPlanNotifiers.Load(s); ok {
		if fn, ok := raw.(func(string)); ok && fn != nil {
			fn(planID)
		}
	}
}

// SaveStructuredPlan implements the SaveStructuredPlan operation.
func (s *Store) SaveStructuredPlan(
	ctx context.Context,
	plan domain.StructuredPlan,
	revState domain.StructuredPlanRevisionState,
	maxRevisions int,
) (domain.StructuredPlan, error) {
	if maxRevisions <= 0 {
		maxRevisions = DefaultMaxStructuredPlanRevisions
	}
	if revState == "" {
		revState = domain.PlanRevisionProposed
	}

	var saved domain.StructuredPlan
	err := func() error {
		s.writeMu.Lock()
		defer s.writeMu.Unlock()
		return s.inTx(ctx, "save structured plan "+plan.ID, func(q *gen.Queries) error {
			now := plan.UpdatedAt.UTC()
			if now.IsZero() {
				now = time.Now().UTC()
			}
			createdAt := plan.CreatedAt.UTC()
			if createdAt.IsZero() {
				createdAt = now
			}

			nextRev := plan.Revision
			latestRow, err := q.LatestStructuredPlanRevision(ctx, plan.ID)
			switch {
			case err == nil:
				if nextRev <= int(latestRow.Revision) {
					nextRev = int(latestRow.Revision) + 1
				}
			case errors.Is(err, sql.ErrNoRows):
				if nextRev < 1 {
					nextRev = 1
				}
			default:
				return err
			}

			plan.Revision = nextRev
			plan.CreatedAt = createdAt
			plan.UpdatedAt = now
			if revState == domain.PlanRevisionApproved {
				plan.ApprovedRevision = nextRev
			}
			normalizeStructuredPlan(&plan)

			payload, err := marshalStoredStructuredPlan(plan)
			if err != nil {
				return err
			}
			if err := upsertStructuredPlanRow(ctx, q, plan, string(payload)); err != nil {
				return err
			}
			if err := q.InsertStructuredPlanRevision(ctx, gen.InsertStructuredPlanRevisionParams{
				PlanID:     plan.ID,
				Revision:   int64(nextRev),
				State:      string(revState),
				PlanJson:   string(payload),
				RecordedAt: formatCrewTime(now),
			}); err != nil {
				return err
			}
			if maxRevisions >= 2 && nextRev > maxRevisions {
				if err := q.PruneStructuredPlanRevisions(ctx, gen.PruneStructuredPlanRevisionsParams{
					PlanID:   plan.ID,
					KeepTail: int64(maxRevisions - 1),
				}); err != nil {
					return err
				}
			}

			saved = plan
			return nil
		})
	}()
	if err != nil {
		return domain.StructuredPlan{}, err
	}
	s.notifyStructuredPlan(saved.ID)
	return saved, nil
}

// ProposeStructuredPlanChange implements the ProposeStructuredPlanChange operation.
func (s *Store) ProposeStructuredPlanChange(
	ctx context.Context,
	planID string,
	proposed domain.StructuredPlan,
	recordedAt time.Time,
	maxRevisions int,
) (domain.StructuredPlanRevision, error) {
	if maxRevisions <= 0 {
		maxRevisions = DefaultMaxStructuredPlanRevisions
	}
	if recordedAt.IsZero() {
		recordedAt = time.Now().UTC()
	} else {
		recordedAt = recordedAt.UTC()
	}

	var rev domain.StructuredPlanRevision
	err := func() error {
		s.writeMu.Lock()
		defer s.writeMu.Unlock()
		return s.inTx(ctx, "propose structured plan change "+planID, func(q *gen.Queries) error {
			existingRow, err := q.GetStructuredPlan(ctx, planID)
			if err != nil {
				return err
			}
			latestRow, err := q.LatestStructuredPlanRevision(ctx, planID)
			nextRev := int(existingRow.Revision) + 1
			if err == nil && int(latestRow.Revision)+1 > nextRev {
				nextRev = int(latestRow.Revision) + 1
			} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}

			proposed.ID = planID
			proposed.ProjectID = domain.ProjectID(existingRow.ProjectID)
			proposed.Revision = nextRev
			proposed.UpdatedAt = recordedAt
			normalizeStructuredPlan(&proposed)
			payload, err := marshalStoredStructuredPlan(proposed)
			if err != nil {
				return err
			}

			if err := q.InsertStructuredPlanRevision(ctx, gen.InsertStructuredPlanRevisionParams{
				PlanID:     planID,
				Revision:   int64(nextRev),
				State:      string(domain.PlanRevisionChangeProposed),
				PlanJson:   string(payload),
				RecordedAt: formatCrewTime(recordedAt),
			}); err != nil {
				return err
			}
			if maxRevisions >= 2 && nextRev > maxRevisions {
				if err := q.PruneStructuredPlanRevisions(ctx, gen.PruneStructuredPlanRevisionsParams{
					PlanID:   planID,
					KeepTail: int64(maxRevisions - 1),
				}); err != nil {
					return err
				}
			}

			cur, err := structuredPlanFromRow(existingRow)
			if err != nil {
				return err
			}
			cur.PendingChangeRevision = nextRev
			cur.UpdatedAt = recordedAt
			curPayload, err := marshalStoredStructuredPlan(cur)
			if err != nil {
				return err
			}
			if err := upsertStructuredPlanRow(ctx, q, cur, string(curPayload)); err != nil {
				return err
			}

			rev = domain.StructuredPlanRevision{
				PlanID:     planID,
				Revision:   nextRev,
				State:      domain.PlanRevisionChangeProposed,
				PlanJSON:   string(payload),
				RecordedAt: recordedAt,
			}
			return nil
		})
	}()
	if err != nil {
		return domain.StructuredPlanRevision{}, err
	}
	s.notifyStructuredPlan(planID)
	return rev, nil
}

// MutateStructuredPlan loads a structured plan, applies fn atomically inside a
// single transaction, persists the updated JSON payload, and notifies listeners.
func (s *Store) MutateStructuredPlan(
	ctx context.Context,
	planID string,
	fn func(*domain.StructuredPlan) error,
) (domain.StructuredPlan, bool, error) {
	var saved domain.StructuredPlan
	var found bool
	err := func() error {
		s.writeMu.Lock()
		defer s.writeMu.Unlock()
		return s.inTx(ctx, "mutate structured plan "+planID, func(q *gen.Queries) error {
			row, err := q.GetStructuredPlan(ctx, planID)
			if errors.Is(err, sql.ErrNoRows) {
				return nil
			}
			if err != nil {
				return err
			}
			plan, err := structuredPlanFromRow(row)
			if err != nil {
				return err
			}
			found = true
			prevUpdated := plan.UpdatedAt
			if err := fn(&plan); err != nil {
				return err
			}
			if plan.UpdatedAt.IsZero() || plan.UpdatedAt.Equal(prevUpdated) {
				plan.UpdatedAt = time.Now().UTC()
			} else {
				plan.UpdatedAt = plan.UpdatedAt.UTC()
			}
			normalizeStructuredPlan(&plan)
			payload, err := marshalStoredStructuredPlan(plan)
			if err != nil {
				return err
			}
			if err := upsertStructuredPlanRow(ctx, q, plan, string(payload)); err != nil {
				return err
			}
			saved = plan
			return nil
		})
	}()
	if err != nil || !found {
		return domain.StructuredPlan{}, found, err
	}
	s.notifyStructuredPlan(saved.ID)
	return saved, true, nil
}

// GetStructuredPlan implements the GetStructuredPlan operation.
func (s *Store) GetStructuredPlan(ctx context.Context, planID string) (domain.StructuredPlan, bool, error) {
	row, err := s.qr.GetStructuredPlan(ctx, planID)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.StructuredPlan{}, false, nil
	}
	if err != nil {
		return domain.StructuredPlan{}, false, errors.Errorf("get structured plan %s: %w", planID, err)
	}
	plan, err := structuredPlanFromRow(row)
	if err != nil {
		return domain.StructuredPlan{}, false, err
	}
	return plan, true, nil
}

// GetStructuredPlanBySession implements the GetStructuredPlanBySession operation.
func (s *Store) GetStructuredPlanBySession(ctx context.Context, sessionID domain.SessionID) (domain.StructuredPlan, bool, error) {
	row, err := s.qr.GetStructuredPlanBySession(ctx, nullableString(string(sessionID)))
	if errors.Is(err, sql.ErrNoRows) {
		return domain.StructuredPlan{}, false, nil
	}
	if err != nil {
		return domain.StructuredPlan{}, false, errors.Errorf("get structured plan for session %s: %w", sessionID, err)
	}
	plan, err := structuredPlanFromRow(row)
	if err != nil {
		return domain.StructuredPlan{}, false, err
	}
	return plan, true, nil
}

// GetStructuredPlanByCrewJob implements the GetStructuredPlanByCrewJob operation.
func (s *Store) GetStructuredPlanByCrewJob(ctx context.Context, crewJobID string) (domain.StructuredPlan, bool, error) {
	row, err := s.qr.GetStructuredPlanByCrewJob(ctx, nullableString(crewJobID))
	if errors.Is(err, sql.ErrNoRows) {
		return domain.StructuredPlan{}, false, nil
	}
	if err != nil {
		return domain.StructuredPlan{}, false, errors.Errorf("get structured plan for crew job %s: %w", crewJobID, err)
	}
	plan, err := structuredPlanFromRow(row)
	if err != nil {
		return domain.StructuredPlan{}, false, err
	}
	return plan, true, nil
}

// ListStructuredPlans implements the ListStructuredPlans operation.
func (s *Store) ListStructuredPlans(ctx context.Context, projectID domain.ProjectID) ([]domain.StructuredPlan, error) {
	rows, err := s.qr.ListStructuredPlans(ctx, string(projectID))
	if err != nil {
		return nil, errors.Errorf("list structured plans: %w", err)
	}
	out := make([]domain.StructuredPlan, 0, len(rows))
	for _, row := range rows {
		plan, err := structuredPlanFromRow(row)
		if err != nil {
			return nil, err
		}
		out = append(out, plan)
	}
	return out, nil
}

// ListStructuredPlanRevisions implements the ListStructuredPlanRevisions operation.
func (s *Store) ListStructuredPlanRevisions(ctx context.Context, planID string) ([]domain.StructuredPlanRevision, error) {
	rows, err := s.qr.ListStructuredPlanRevisions(ctx, planID)
	if err != nil {
		return nil, errors.Errorf("list structured plan revisions %s: %w", planID, err)
	}
	out := make([]domain.StructuredPlanRevision, 0, len(rows))
	for _, row := range rows {
		out = append(out, domain.StructuredPlanRevision{
			PlanID:     row.PlanID,
			Revision:   int(row.Revision),
			State:      domain.StructuredPlanRevisionState(row.State),
			PlanJSON:   row.PlanJson,
			RecordedAt: parseCrewTime(row.RecordedAt),
		})
	}
	return out, nil
}

// GetStructuredPlanRevision implements the GetStructuredPlanRevision operation.
func (s *Store) GetStructuredPlanRevision(ctx context.Context, planID string, revision int) (domain.StructuredPlanRevision, bool, error) {
	row, err := s.qr.GetStructuredPlanRevision(ctx, gen.GetStructuredPlanRevisionParams{
		PlanID:   planID,
		Revision: int64(revision),
	})
	if errors.Is(err, sql.ErrNoRows) {
		return domain.StructuredPlanRevision{}, false, nil
	}
	if err != nil {
		return domain.StructuredPlanRevision{}, false, errors.Errorf("get structured plan revision %s#%d: %w", planID, revision, err)
	}
	return domain.StructuredPlanRevision{
		PlanID:     row.PlanID,
		Revision:   int(row.Revision),
		State:      domain.StructuredPlanRevisionState(row.State),
		PlanJSON:   row.PlanJson,
		RecordedAt: parseCrewTime(row.RecordedAt),
	}, true, nil
}

// DeleteStructuredPlan implements the DeleteStructuredPlan operation.
func (s *Store) DeleteStructuredPlan(ctx context.Context, planID string) error {
	err := func() error {
		s.writeMu.Lock()
		defer s.writeMu.Unlock()
		return s.qw.DeleteStructuredPlan(ctx, planID)
	}()
	if err != nil {
		return err
	}
	s.notifyStructuredPlan(planID)
	return nil
}

func normalizeStructuredPlan(plan *domain.StructuredPlan) {
	if plan.Features == nil {
		plan.Features = []domain.StructuredPlanFeature{}
	}
	for i := range plan.Features {
		plan.Features[i].PlanID = plan.ID
		plan.Features[i].Position = i
	}
	if plan.Steps == nil {
		plan.Steps = []domain.StructuredPlanStep{}
	}
	for i := range plan.Steps {
		step := &plan.Steps[i]
		step.PlanID = plan.ID
		step.Position = i
		step.Needs = nonNilSlice(step.Needs)
		step.Requirements = nonNilSlice(step.Requirements)
		if step.State == "" {
			step.State = domain.StructuredStepPending
		}
		if step.Tries < 1 {
			step.Tries = 1
		}
		if step.Checks == nil {
			step.Checks = []domain.StructuredPlanCheck{}
		}
		for c := range step.Checks {
			ck := &step.Checks[c]
			ck.PlanID = plan.ID
			ck.StepID = step.ID
			ck.Position = c
			if ck.State == "" {
				ck.State = domain.PlanCheckPending
			}
		}
	}
}

type storedStructuredPlan struct {
	domain.StructuredPlan
	ProposedAt          *time.Time `json:"proposedAt,omitempty"`
	ConsumedApprovalIDs []string   `json:"consumedApprovalIds,omitempty"`
}

func marshalStoredStructuredPlan(plan domain.StructuredPlan) ([]byte, error) {
	return json.Marshal(storedStructuredPlan{
		StructuredPlan:      plan,
		ProposedAt:          plan.ProposedAt,
		ConsumedApprovalIDs: plan.ConsumedApprovalIDs,
	})
}

func structuredPlanFromRow(row gen.PlanvizPlan) (domain.StructuredPlan, error) {
	var raw storedStructuredPlan
	if row.PlanJson != "" && row.PlanJson != "{}" {
		if err := json.Unmarshal([]byte(row.PlanJson), &raw); err != nil {
			return domain.StructuredPlan{}, errors.Errorf("decode structured plan %s json: %w", row.ID, err)
		}
	}
	plan := raw.StructuredPlan
	plan.ProposedAt = raw.ProposedAt
	plan.ConsumedApprovalIDs = raw.ConsumedApprovalIDs
	plan.ID = row.ID
	plan.ProjectID = domain.ProjectID(row.ProjectID)
	plan.SessionID = domain.SessionID(row.SessionID.String)
	plan.ConversationID = row.ConversationID.String
	plan.CrewJobID = row.CrewJobID.String
	plan.Title = row.Title
	plan.Why = row.Why
	plan.State = domain.StructuredPlanState(row.State)
	plan.Revision = int(row.Revision)
	plan.ApprovedRevision = int(row.ApprovedRevision)
	plan.PendingChangeRevision = int(row.PendingChangeRevision)
	plan.ProposedBy = row.ProposedBy
	plan.ApprovedAt = parseOptionalCrewTime(row.ApprovedAt)
	plan.FinishedAt = parseOptionalCrewTime(row.FinishedAt)
	plan.CreatedAt = parseCrewTime(row.CreatedAt)
	plan.UpdatedAt = parseCrewTime(row.UpdatedAt)
	normalizeStructuredPlan(&plan)
	return plan, nil
}

func upsertStructuredPlanRow(ctx context.Context, q *gen.Queries, plan domain.StructuredPlan, planJSON string) error {
	return q.UpsertStructuredPlan(ctx, gen.UpsertStructuredPlanParams{
		ID:                    plan.ID,
		ProjectID:             string(plan.ProjectID),
		SessionID:             nullableString(string(plan.SessionID)),
		ConversationID:        nullableString(plan.ConversationID),
		CrewJobID:             nullableString(plan.CrewJobID),
		Title:                 plan.Title,
		Why:                   plan.Why,
		State:                 string(plan.State),
		Revision:              int64(plan.Revision),
		ApprovedRevision:      int64(plan.ApprovedRevision),
		PendingChangeRevision: int64(plan.PendingChangeRevision),
		ProposedBy:            plan.ProposedBy,
		ApprovedAt:            formatOptionalCrewTime(plan.ApprovedAt),
		FinishedAt:            formatOptionalCrewTime(plan.FinishedAt),
		PlanJson:              planJSON,
		CreatedAt:             formatCrewTime(plan.CreatedAt),
		UpdatedAt:             formatCrewTime(plan.UpdatedAt),
	})
}

func formatOptionalCrewTime(ts *time.Time) string {
	if ts == nil || ts.IsZero() {
		return ""
	}
	return formatCrewTime(*ts)
}

func nullableCrewTime(ts *time.Time) sql.NullString {
	return nullableString(formatOptionalCrewTime(ts))
}

func parseOptionalCrewTime(raw string) *time.Time {
	if raw == "" {
		return nil
	}
	ts := parseCrewTime(raw)
	if ts.IsZero() {
		return nil
	}
	return &ts
}
