package planviz

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
	"sync"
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
	PlanvizConversationSessionID(ctx context.Context, conversationID string) (string, bool, error)
	AppendPlanvizCrewRevision(
		ctx context.Context,
		crewJobID, planJSON string,
		recordedAt time.Time,
		maxRevisions int,
		isSame func(prevJSON string) bool,
	) (int, bool, error)
	ListPlanvizCrewRevisions(ctx context.Context, crewJobID string) ([]store.PlanvizRevisionRow, error)
}

func turnKeyFor(providerTurnID string, spansTurns bool) string {
	if spansTurns {
		return SpanningTurnKey
	}
	return providerTurnID
}

func sessionSnapshots(steps []domain.ConversationPlanStep) []StepSnapshot {
	out := make([]StepSnapshot, 0, len(steps))
	for _, s := range steps {
		out = append(out, StepSnapshot{
			Text:   s.Text,
			Status: StepStatus(s.Status),
			Worked: s.Worked,
		})
	}
	return out
}

func encodePlan(explanation string, steps []StepSnapshot) (string, error) {
	raw, err := json.Marshal(storedPlanPayload{
		Explanation: explanation,
		Steps:       steps,
	})
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

func singleRevision(ts time.Time, explanation string, steps []StepSnapshot) []Revision {
	return []Revision{{
		Revision:    1,
		RecordedAt:  ts,
		Explanation: explanation,
		Steps:       steps,
	}}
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
// It caches the last step digest per turn/job and conversation->session IDs in memory
// so unchanged re-sends skip SQLite entirely.
type Recorder struct {
	store    RevisionStore
	notifier ChangeNotifier
	now      func() time.Time
	maxRevs  int

	cacheMu     sync.Mutex
	lastDigest  map[string]string
	convSession map[string]string
}

// NewRecorder builds a Recorder backed by store with an optional ChangeNotifier.
func NewRecorder(s RevisionStore, notifier ChangeNotifier) *Recorder {
	return &Recorder{
		store:       s,
		notifier:    notifier,
		now:         func() time.Time { return time.Now().UTC() },
		maxRevs:     MaxRevisionsPerTurn,
		lastDigest:  make(map[string]string),
		convSession: make(map[string]string),
	}
}

// PruneConversation removes cached digests and session mappings for an ended or deleted conversation.
func (r *Recorder) PruneConversation(conversationID string) {
	if r == nil || conversationID == "" {
		return
	}
	prefix := "s:" + conversationID + "\x00"
	r.cacheMu.Lock()
	delete(r.convSession, conversationID)
	for k := range r.lastDigest {
		if strings.HasPrefix(k, prefix) {
			delete(r.lastDigest, k)
		}
	}
	r.cacheMu.Unlock()
}

func stepsDigest(steps []StepSnapshot) string {
	h := sha256.New()
	for _, s := range steps {
		_, _ = h.Write([]byte(s.ID))
		_, _ = h.Write([]byte{0})
		_, _ = h.Write([]byte(strings.TrimSpace(s.Text)))
		_, _ = h.Write([]byte{0})
		_, _ = h.Write([]byte(s.Status))
		_, _ = h.Write([]byte{0})
		_, _ = h.Write([]byte(s.OwnerID))
		_, _ = h.Write([]byte{'\n'})
	}
	return hex.EncodeToString(h.Sum(nil))
}

// WithClock overrides the clock used for RecordedAt timestamps (used in tests).
func (r *Recorder) WithClock(now func() time.Time) *Recorder {
	if now != nil {
		r.now = now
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

const claudeTasksPrefix = "ctasks."

func claudeTasksPlanID(listID string) string {
	return claudeTasksPrefix + sanitizePlanSegment(listID)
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
	turnKey := turnKeyFor(providerTurnID, plan.SpansTurns)
	steps := sessionSnapshots(plan.Steps)
	cacheKey := "s:" + conversationID + "\x00" + turnKey
	digest := stepsDigest(steps)

	// Inside a projection transaction that might roll back, skip the in-memory shortcut
	// only if we aren't already certain the digest is committed; if already committed
	// with the same digest, we can safely skip hitting SQLite at all.
	r.cacheMu.Lock()
	if r.lastDigest[cacheKey] == digest {
		r.cacheMu.Unlock()
		return "", false, nil
	}
	r.cacheMu.Unlock()

	raw, err := encodePlan(plan.Explanation, steps)
	if err != nil {
		return "", false, err
	}

	_, recorded, err := r.store.AppendPlanvizRevision(
		ctx,
		conversationID,
		turnKey,
		raw,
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
	if !store.InProjectionTx(ctx) {
		r.cacheMu.Lock()
		r.lastDigest[cacheKey] = digest
		r.cacheMu.Unlock()
	}
	if !recorded {
		return "", false, nil
	}
	// Resolve the owning session ID (cached); if unknown, skip emitting an unusable planId.
	r.cacheMu.Lock()
	cachedSID, hasCached := r.convSession[conversationID]
	r.cacheMu.Unlock()
	if hasCached && cachedSID != "" {
		return SessionPlanID(domain.SessionID(cachedSID)), true, nil
	}
	if sid, found, err := r.store.PlanvizConversationSessionID(ctx, conversationID); err == nil && found && sid != "" {
		r.cacheMu.Lock()
		r.convSession[conversationID] = sid
		r.cacheMu.Unlock()
		return SessionPlanID(domain.SessionID(sid)), true, nil
	}
	return "", true, nil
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
	cacheKey := "c:" + jobID
	digest := stepsDigest(steps)
	r.cacheMu.Lock()
	if r.lastDigest[cacheKey] == digest {
		r.cacheMu.Unlock()
		return false, nil
	}
	r.cacheMu.Unlock()

	raw, err := encodePlan(explanation, steps)
	if err != nil {
		return false, err
	}
	_, recorded, err := r.store.AppendPlanvizCrewRevision(
		ctx,
		jobID,
		raw,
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
	r.cacheMu.Lock()
	r.lastDigest[cacheKey] = digest
	r.cacheMu.Unlock()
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
