package planviz

import (
	"context"
	"encoding/json"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// SpanningTurnKey is the provider_turn_id key used for plans that span turns
// (such as Claude's task list) so revisions chain continuously across turns.
const SpanningTurnKey = "__spanning__"

// RevisionStore persists and reads plan revisions.
type RevisionStore interface {
	AppendPlanvizRevision(
		ctx context.Context,
		conversationID, providerTurnID, planJSON string,
		recordedAt time.Time,
		maxRevisions int,
		isSame func(prevJSON string) bool,
	) (int, bool, error)
	ListPlanvizRevisions(ctx context.Context, conversationID, providerTurnID string) ([]store.PlanvizRevisionRow, error)
	LatestPlanvizTurnForConversation(ctx context.Context, conversationID string) (string, bool, error)
	AppendPlanvizCrewRevision(
		ctx context.Context,
		crewJobID, planJSON string,
		recordedAt time.Time,
		maxRevisions int,
		isSame func(prevJSON string) bool,
	) (int, bool, error)
	ListPlanvizCrewRevisions(ctx context.Context, crewJobID string) ([]store.PlanvizRevisionRow, error)
}

// ChangeNotifier receives plan IDs whenever a recorded plan revision changes.
type ChangeNotifier interface {
	Notify(planID string)
}

type storedPlanPayload struct {
	Explanation string         `json:"explanation,omitempty"`
	Steps       []StepSnapshot `json:"steps"`
}

// Recorder writes deduplicated plan revisions to RevisionStore and emits change notifications.
type Recorder struct {
	store    RevisionStore
	notifier ChangeNotifier
	now      func() time.Time
	maxRevs  int
}

// NewRecorder builds a Recorder backed by store with an optional ChangeNotifier.
func NewRecorder(s RevisionStore, notifier ChangeNotifier) *Recorder {
	return &Recorder{
		store:    s,
		notifier: notifier,
		now:      func() time.Time { return time.Now().UTC() },
		maxRevs:  MaxRevisionsPerTurn,
	}
}

// WithClock overrides the clock used for RecordedAt timestamps (used in tests).
func (r *Recorder) WithClock(now func() time.Time) *Recorder {
	if now != nil {
		r.now = now
	}
	return r
}

// WithMaxRevisions overrides the per-turn revision cap (used in tests).
func (r *Recorder) WithMaxRevisions(limit int) *Recorder {
	if limit >= 2 {
		r.maxRevs = limit
	}
	return r
}

// SetNotifier updates the change notifier once the SSE hub is constructed.
func (r *Recorder) SetNotifier(notifier ChangeNotifier) {
	r.notifier = notifier
}

// SessionPlanID returns the URL-safe plan identifier for an AO session.
func SessionPlanID(sessionID domain.SessionID) string {
	return "session." + string(sessionID)
}

// CrewPlanID returns the URL-safe plan identifier for a crew job.
func CrewPlanID(jobID string) string {
	return "crew." + jobID
}

// Notify sends a plan-change notice to the configured notifier, if any.
func (r *Recorder) Notify(planID string) {
	if r == nil || r.notifier == nil || planID == "" {
		return
	}
	r.notifier.Notify(planID)
}

// NotifyDeferred schedules a coalesced delayed plan-change notice when the caller
// is inside an outer transaction whose commit boundary it cannot observe directly.
func (r *Recorder) NotifyDeferred(planID string) {
	if r == nil || r.notifier == nil || planID == "" {
		return
	}
	if delayed, ok := r.notifier.(interface{ NotifyDelayed(string, time.Duration) }); ok {
		delayed.NotifyDelayed(planID, 50*time.Millisecond)
		return
	}
	r.notifier.Notify(planID)
}

// RecordSessionPlan stores a new revision when the session plan's steps changed
// and immediately emits a change notice when recorded.
func (r *Recorder) RecordSessionPlan(
	ctx context.Context,
	conversationID, providerTurnID string,
	plan domain.ConversationPlan,
) (bool, error) {
	planID, recorded, err := r.RecordSessionPlanPending(ctx, conversationID, providerTurnID, plan)
	if err != nil {
		return false, err
	}
	if recorded && planID != "" {
		r.Notify(planID)
	}
	return recorded, nil
}

// RecordSessionPlanPending stores a new revision when the session plan's steps changed
// and returns the resolved plan ID without sending a change notice yet, so a caller
// inside a projection transaction can emit the notice only after commit.
func (r *Recorder) RecordSessionPlanPending(
	ctx context.Context,
	conversationID, providerTurnID string,
	plan domain.ConversationPlan,
) (string, bool, error) {
	if r == nil || r.store == nil || conversationID == "" || providerTurnID == "" || len(plan.Steps) == 0 {
		return "", false, nil
	}
	turnKey := providerTurnID
	if plan.SpansTurns {
		turnKey = SpanningTurnKey
	}

	steps := make([]StepSnapshot, 0, len(plan.Steps))
	for _, s := range plan.Steps {
		steps = append(steps, StepSnapshot{
			Text:   s.Text,
			Status: StepStatus(s.Status),
			Worked: s.Worked,
		})
	}
	payload := storedPlanPayload{
		Explanation: plan.Explanation,
		Steps:       steps,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", false, err
	}

	_, recorded, err := r.store.AppendPlanvizRevision(
		ctx,
		conversationID,
		turnKey,
		string(raw),
		r.now(),
		r.maxRevs,
		func(prevJSON string) bool {
			var prev storedPlanPayload
			if json.Unmarshal([]byte(prevJSON), &prev) != nil {
				return false
			}
			return StepsEqual(prev.Steps, steps)
		},
	)
	if err != nil {
		return "", false, err
	}
	if !recorded {
		return "", false, nil
	}
	planID := "conv." + conversationID
	if lookup, ok := r.store.(interface {
		PlanvizConversationSessionID(context.Context, string) (string, bool, error)
	}); ok {
		if sid, found, err := lookup.PlanvizConversationSessionID(ctx, conversationID); err == nil && found {
			planID = SessionPlanID(domain.SessionID(sid))
		}
	}
	return planID, true, nil
}

// RecordCrewPlan stores a new revision when a crew job's task snapshot changed.
func (r *Recorder) RecordCrewPlan(
	ctx context.Context,
	jobID string,
	explanation string,
	steps []StepSnapshot,
) (bool, error) {
	if r == nil || r.store == nil || jobID == "" || len(steps) == 0 {
		return false, nil
	}
	payload := storedPlanPayload{
		Explanation: explanation,
		Steps:       steps,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return false, err
	}
	_, recorded, err := r.store.AppendPlanvizCrewRevision(
		ctx,
		jobID,
		string(raw),
		r.now(),
		r.maxRevs,
		func(prevJSON string) bool {
			var prev storedPlanPayload
			if json.Unmarshal([]byte(prevJSON), &prev) != nil {
				return false
			}
			return StepsEqual(prev.Steps, steps)
		},
	)
	if err != nil {
		return false, err
	}
	if recorded && r.notifier != nil {
		r.notifier.Notify(CrewPlanID(jobID))
	}
	return recorded, nil
}

// DecodeRevisions converts raw store revision rows into planviz Revision values.
func DecodeRevisions(rows []store.PlanvizRevisionRow) []Revision {
	out := make([]Revision, 0, len(rows))
	for _, row := range rows {
		var payload storedPlanPayload
		if json.Unmarshal([]byte(row.PlanJSON), &payload) != nil {
			continue
		}
		out = append(out, Revision{
			Revision:    row.Revision,
			RecordedAt:  row.RecordedAt,
			Explanation: payload.Explanation,
			Steps:       payload.Steps,
		})
	}
	return out
}
