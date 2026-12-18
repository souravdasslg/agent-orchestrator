// Fork addition (Plans): persistence for structured plans, features, steps, checks, and revisions.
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

			if err := upsertStructuredPlanRow(ctx, q, plan); err != nil {
				return err
			}
			if err := replaceStructuredPlanChildren(ctx, q, &plan); err != nil {
				return err
			}

			payload, err := json.Marshal(plan)
			if err != nil {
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
			payload, err := json.Marshal(proposed)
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

			cur := structuredPlanRowToDomain(existingRow)
			cur.PendingChangeRevision = nextRev
			cur.UpdatedAt = recordedAt
			if err := upsertStructuredPlanRow(ctx, q, cur); err != nil {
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

// UpdateStructuredPlanMeta implements the UpdateStructuredPlanMeta operation.
func (s *Store) UpdateStructuredPlanMeta(ctx context.Context, plan domain.StructuredPlan) error {
	err := func() error {
		s.writeMu.Lock()
		defer s.writeMu.Unlock()
		return s.inTx(ctx, "update structured plan "+plan.ID, func(q *gen.Queries) error {
			if plan.UpdatedAt.IsZero() {
				plan.UpdatedAt = time.Now().UTC()
			}
			return upsertStructuredPlanRow(ctx, q, plan)
		})
	}()
	if err != nil {
		return err
	}
	s.notifyStructuredPlan(plan.ID)
	return nil
}

// UpdateStructuredPlanStep implements the UpdateStructuredPlanStep operation.
func (s *Store) UpdateStructuredPlanStep(ctx context.Context, planID string, step domain.StructuredPlanStep, updatedAt time.Time) error {
	if updatedAt.IsZero() {
		updatedAt = time.Now().UTC()
	} else {
		updatedAt = updatedAt.UTC()
	}
	err := func() error {
		s.writeMu.Lock()
		defer s.writeMu.Unlock()
		return s.inTx(ctx, "update structured plan step "+step.ID, func(q *gen.Queries) error {
			var tfa int64
			if step.TimeFromFirstActivity {
				tfa = 1
			}
			tries := step.Tries
			if tries < 1 {
				tries = 1
			}
			if err := q.UpdateStructuredPlanStep(ctx, gen.UpdateStructuredPlanStepParams{
				State:                 string(step.State),
				StartedAt:             formatOptionalCrewTime(step.StartedAt),
				RanAt:                 formatOptionalCrewTime(step.RanAt),
				CheckedAt:             formatOptionalCrewTime(step.CheckedAt),
				TimeFromFirstActivity: tfa,
				Tries:                 int64(tries),
				Note:                  step.Note,
				PlanID:                planID,
				StepID:                step.ID,
			}); err != nil {
				return err
			}
			row, err := q.GetStructuredPlan(ctx, planID)
			if err != nil {
				return err
			}
			meta := structuredPlanRowToDomain(row)
			meta.UpdatedAt = updatedAt
			return upsertStructuredPlanRow(ctx, q, meta)
		})
	}()
	if err != nil {
		return err
	}
	s.notifyStructuredPlan(planID)
	return nil
}

// UpdateStructuredPlanCheck implements the UpdateStructuredPlanCheck operation.
func (s *Store) UpdateStructuredPlanCheck(ctx context.Context, check domain.StructuredPlanCheck, updatedAt time.Time) error {
	if updatedAt.IsZero() {
		updatedAt = time.Now().UTC()
	} else {
		updatedAt = updatedAt.UTC()
	}
	err := func() error {
		s.writeMu.Lock()
		defer s.writeMu.Unlock()
		return s.inTx(ctx, "update structured plan check "+check.ID, func(q *gen.Queries) error {
			evJSON := "{}"
			if check.Evidence != nil {
				raw, err := json.Marshal(check.Evidence)
				if err != nil {
					return err
				}
				evJSON = string(raw)
			}
			if err := q.UpdateStructuredPlanCheck(ctx, gen.UpdateStructuredPlanCheckParams{
				State:        string(check.State),
				EvidenceJson: evJSON,
				DecidedBy:    check.DecidedBy,
				DecidedAt:    formatOptionalCrewTime(check.DecidedAt),
				ID:           check.ID,
			}); err != nil {
				return err
			}
			if check.PlanID != "" {
				row, err := q.GetStructuredPlan(ctx, check.PlanID)
				if err == nil {
					meta := structuredPlanRowToDomain(row)
					meta.UpdatedAt = updatedAt
					if err := upsertStructuredPlanRow(ctx, q, meta); err != nil {
						return err
					}
				}
			}
			return nil
		})
	}()
	if err != nil {
		return err
	}
	s.notifyStructuredPlan(check.PlanID)
	return nil
}

// GetStructuredPlanCheck implements the GetStructuredPlanCheck operation.
func (s *Store) GetStructuredPlanCheck(ctx context.Context, checkID string) (domain.StructuredPlanCheck, bool, error) {
	row, err := s.qr.GetStructuredPlanCheck(ctx, checkID)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.StructuredPlanCheck{}, false, nil
	}
	if err != nil {
		return domain.StructuredPlanCheck{}, false, errors.Errorf("get structured plan check %s: %w", checkID, err)
	}
	return structuredPlanCheckFromGen(row), true, nil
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
	plan, err := s.hydrateStructuredPlan(ctx, row)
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
	plan, err := s.hydrateStructuredPlan(ctx, row)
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
	plan, err := s.hydrateStructuredPlan(ctx, row)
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
		plan, err := s.hydrateStructuredPlan(ctx, row)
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

func (s *Store) hydrateStructuredPlan(ctx context.Context, row gen.PlanvizPlan) (domain.StructuredPlan, error) {
	plan := structuredPlanRowToDomain(row)

	featRows, err := s.qr.ListStructuredPlanFeatures(ctx, plan.ID)
	if err != nil {
		return domain.StructuredPlan{}, errors.Errorf("list structured plan features %s: %w", plan.ID, err)
	}
	plan.Features = make([]domain.StructuredPlanFeature, 0, len(featRows))
	for _, fr := range featRows {
		plan.Features = append(plan.Features, domain.StructuredPlanFeature{
			PlanID:    fr.PlanID,
			FeatureID: fr.FeatureID,
			Position:  int(fr.Position),
			Relation:  domain.StructuredPlanFeatureRelation(fr.Relation),
			Draft:     fr.Draft,
			Area:      fr.Area,
			Slug:      fr.Slug,
			Path:      fr.Path,
		})
	}

	stepRows, err := s.qr.ListStructuredPlanSteps(ctx, plan.ID)
	if err != nil {
		return domain.StructuredPlan{}, errors.Errorf("list structured plan steps %s: %w", plan.ID, err)
	}
	checkRows, err := s.qr.ListStructuredPlanChecks(ctx, plan.ID)
	if err != nil {
		return domain.StructuredPlan{}, errors.Errorf("list structured plan checks %s: %w", plan.ID, err)
	}
	checksByStep := make(map[string][]domain.StructuredPlanCheck, len(stepRows))
	for _, cr := range checkRows {
		checksByStep[cr.StepID] = append(checksByStep[cr.StepID], structuredPlanCheckFromGen(cr))
	}

	plan.Steps = make([]domain.StructuredPlanStep, 0, len(stepRows))
	for _, sr := range stepRows {
		var needs []string
		_ = json.Unmarshal([]byte(sr.NeedsJson), &needs)
		var reqs []string
		_ = json.Unmarshal([]byte(sr.RequirementsJson), &reqs)
		checks := checksByStep[sr.StepID]
		if checks == nil {
			checks = []domain.StructuredPlanCheck{}
		}
		plan.Steps = append(plan.Steps, domain.StructuredPlanStep{
			PlanID:                sr.PlanID,
			ID:                    sr.StepID,
			Position:              int(sr.Position),
			Title:                 sr.Title,
			Owner:                 sr.Owner,
			Needs:                 nonNilSlice(needs),
			Requirements:          nonNilSlice(reqs),
			State:                 domain.StructuredPlanStepState(sr.State),
			StartedAt:             parseOptionalCrewTime(sr.StartedAt),
			RanAt:                 parseOptionalCrewTime(sr.RanAt),
			CheckedAt:             parseOptionalCrewTime(sr.CheckedAt),
			TimeFromFirstActivity: sr.TimeFromFirstActivity != 0,
			Tries:                 int(sr.Tries),
			Note:                  sr.Note,
			Checks:                checks,
		})
	}
	return plan, nil
}

func upsertStructuredPlanRow(ctx context.Context, q *gen.Queries, plan domain.StructuredPlan) error {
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
		CreatedAt:             formatCrewTime(plan.CreatedAt),
		UpdatedAt:             formatCrewTime(plan.UpdatedAt),
	})
}

func replaceStructuredPlanChildren(ctx context.Context, q *gen.Queries, plan *domain.StructuredPlan) error {
	if err := q.DeleteStructuredPlanChecks(ctx, plan.ID); err != nil {
		return err
	}
	if err := q.DeleteStructuredPlanSteps(ctx, plan.ID); err != nil {
		return err
	}
	if err := q.DeleteStructuredPlanFeatures(ctx, plan.ID); err != nil {
		return err
	}

	for idx := range plan.Features {
		f := &plan.Features[idx]
		f.PlanID = plan.ID
		f.Position = idx
		if err := q.InsertStructuredPlanFeature(ctx, gen.InsertStructuredPlanFeatureParams{
			PlanID:    plan.ID,
			FeatureID: f.FeatureID,
			Position:  int64(idx),
			Relation:  string(f.Relation),
			Draft:     f.Draft,
			Area:      f.Area,
			Slug:      f.Slug,
			Path:      f.Path,
		}); err != nil {
			return err
		}
	}

	for sIdx := range plan.Steps {
		step := &plan.Steps[sIdx]
		step.PlanID = plan.ID
		step.Position = sIdx
		step.Needs = nonNilSlice(step.Needs)
		step.Requirements = nonNilSlice(step.Requirements)
		if step.State == "" {
			step.State = domain.StructuredStepPending
		}
		if step.Tries < 1 {
			step.Tries = 1
		}
		needsJSON, err := json.Marshal(step.Needs)
		if err != nil {
			return err
		}
		reqsJSON, err := json.Marshal(step.Requirements)
		if err != nil {
			return err
		}
		var tfa int64
		if step.TimeFromFirstActivity {
			tfa = 1
		}
		if err := q.InsertStructuredPlanStep(ctx, gen.InsertStructuredPlanStepParams{
			PlanID:                plan.ID,
			StepID:                step.ID,
			Position:              int64(sIdx),
			Title:                 step.Title,
			Owner:                 step.Owner,
			NeedsJson:             string(needsJSON),
			RequirementsJson:      string(reqsJSON),
			State:                 string(step.State),
			StartedAt:             formatOptionalCrewTime(step.StartedAt),
			RanAt:                 formatOptionalCrewTime(step.RanAt),
			CheckedAt:             formatOptionalCrewTime(step.CheckedAt),
			TimeFromFirstActivity: tfa,
			Tries:                 int64(step.Tries),
			Note:                  step.Note,
		}); err != nil {
			return err
		}
		for cIdx := range step.Checks {
			ck := &step.Checks[cIdx]
			ck.PlanID = plan.ID
			ck.StepID = step.ID
			ck.Position = cIdx
			if ck.State == "" {
				ck.State = domain.PlanCheckPending
			}
			evJSON := "{}"
			if ck.Evidence != nil {
				raw, err := json.Marshal(ck.Evidence)
				if err != nil {
					return err
				}
				evJSON = string(raw)
			}
			if err := q.InsertStructuredPlanCheck(ctx, gen.InsertStructuredPlanCheckParams{
				ID:           ck.ID,
				PlanID:       plan.ID,
				StepID:       step.ID,
				Position:     int64(cIdx),
				Text:         ck.Text,
				Requirement:  ck.Requirement,
				LimitText:    ck.Limit,
				Kind:         string(ck.Kind),
				Proof:        ck.Proof,
				State:        string(ck.State),
				EvidenceJson: evJSON,
				DecidedBy:    ck.DecidedBy,
				DecidedAt:    formatOptionalCrewTime(ck.DecidedAt),
			}); err != nil {
				return err
			}
		}
	}
	return nil
}

func structuredPlanRowToDomain(row gen.PlanvizPlan) domain.StructuredPlan {
	return domain.StructuredPlan{
		ID:                    row.ID,
		ProjectID:             domain.ProjectID(row.ProjectID),
		SessionID:             domain.SessionID(row.SessionID.String),
		ConversationID:        row.ConversationID.String,
		CrewJobID:             row.CrewJobID.String,
		Title:                 row.Title,
		Why:                   row.Why,
		State:                 domain.StructuredPlanState(row.State),
		Revision:              int(row.Revision),
		ApprovedRevision:      int(row.ApprovedRevision),
		PendingChangeRevision: int(row.PendingChangeRevision),
		ProposedBy:            row.ProposedBy,
		ApprovedAt:            parseOptionalCrewTime(row.ApprovedAt),
		FinishedAt:            parseOptionalCrewTime(row.FinishedAt),
		CreatedAt:             parseCrewTime(row.CreatedAt),
		UpdatedAt:             parseCrewTime(row.UpdatedAt),
		Features:              []domain.StructuredPlanFeature{},
		Steps:                 []domain.StructuredPlanStep{},
	}
}

func structuredPlanCheckFromGen(row gen.PlanvizPlanCheck) domain.StructuredPlanCheck {
	var ev *domain.StructuredPlanCheckEvidence
	if row.EvidenceJson != "" && row.EvidenceJson != "{}" {
		var parsed domain.StructuredPlanCheckEvidence
		if err := json.Unmarshal([]byte(row.EvidenceJson), &parsed); err == nil {
			ev = &parsed
		}
	}
	return domain.StructuredPlanCheck{
		ID:          row.ID,
		PlanID:      row.PlanID,
		StepID:      row.StepID,
		Position:    int(row.Position),
		Text:        row.Text,
		Requirement: row.Requirement,
		Limit:       row.LimitText,
		Kind:        domain.StructuredPlanCheckKind(row.Kind),
		Proof:       row.Proof,
		State:       domain.StructuredPlanCheckState(row.State),
		Evidence:    ev,
		DecidedBy:   row.DecidedBy,
		DecidedAt:   parseOptionalCrewTime(row.DecidedAt),
	}
}

func formatOptionalCrewTime(ts *time.Time) string {
	if ts == nil || ts.IsZero() {
		return ""
	}
	return formatCrewTime(*ts)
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
