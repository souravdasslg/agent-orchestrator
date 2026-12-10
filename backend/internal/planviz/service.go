package planviz

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// Service aggregates AO session plans, crew job plans, and Claude Code plans,
// and streams live change notifications through Hub.
type Service struct {
	store    *store.Store
	recorder *Recorder
	hub      *Hub
	claude   *ClaudeWatcher
	now      func() time.Time
}

// ServiceOption configures optional Service settings (primarily for tests).
type ServiceOption func(*Service)

// WithServiceClock overrides the clock used for today/active checks.
func WithServiceClock(now func() time.Time) ServiceOption {
	return func(s *Service) {
		if now != nil {
			s.now = now
		}
	}
}

// WithClaudeWatcher injects a preconfigured ClaudeWatcher (used in tests).
func WithClaudeWatcher(w *ClaudeWatcher) ServiceOption {
	return func(s *Service) {
		s.claude = w
	}
}

// NewService constructs a Plans service backed by store and recorder.
// It links recorder and claude watcher changes into one SSE hub.
func NewService(s *store.Store, recorder *Recorder, opts ...ServiceOption) *Service {
	svc := &Service{
		store:    s,
		recorder: recorder,
		now:      func() time.Time { return time.Now().UTC() },
	}
	for _, opt := range opts {
		if opt != nil {
			opt(svc)
		}
	}

	var hub *Hub
	if svc.claude == nil {
		root, enabled := ResolveClaudeDir()
		svc.claude = NewClaudeWatcher(root, enabled, func(ids []string) {
			for _, id := range ids {
				hub.Notify(id)
			}
		})
	} else {
		svc.claude.onChange = func(ids []string) {
			for _, id := range ids {
				hub.Notify(id)
			}
		}
	}

	hub = NewHub(
		func() { svc.claude.AcquireStream() },
		func() { svc.claude.ReleaseStream() },
	)
	svc.hub = hub
	if svc.recorder != nil {
		svc.recorder.SetNotifier(hub)
	}
	return svc
}

// Close shuts down background watchers cleanly.
func (s *Service) Close() {
	if s != nil && s.claude != nil {
		s.claude.Stop()
	}
}

// Hub returns the plan change hub.
func (s *Service) Hub() *Hub {
	return s.hub
}

// Source scope values for List and Subscribe.
const (
	SourceScopeAO  = "ao"
	SourceScopeAll = "all"
)

// Subscribe registers an SSE subscriber for live plan change events.
// When includeExternal is true, external readers (Claude Code) stay active for the stream's lifetime.
func (s *Service) Subscribe(includeExternal bool) (<-chan Event, func()) {
	return s.hub.SubscribeWithExternal(includeExternal)
}

// List returns active plans across AO sessions, crew jobs, and (unless source is "ao"
// or projectID is non-empty) Claude Code.
func (s *Service) List(ctx context.Context, projectID string, includeOlder bool, source string) ([]PlanSummary, error) {
	projectID = strings.TrimSpace(projectID)
	var out []PlanSummary

	if s.store != nil {
		projects, err := s.store.ListProjects(ctx)
		if err != nil {
			return nil, err
		}
		projectNames := make(map[string]string, len(projects))
		for _, p := range projects {
			projectNames[p.ID] = projectDisplayName(p)
		}

		// 1. AO session plans.
		var sessions []domain.SessionRecord
		if projectID == "" {
			sessions, err = s.store.ListAllSessions(ctx)
		} else {
			sessions, err = s.store.ListSessions(ctx, domain.ProjectID(projectID))
		}
		if err != nil {
			return nil, err
		}
		for _, sess := range sessions {
			if sess.IsTerminated {
				continue
			}
			detail, ok, err := s.buildSessionPlan(ctx, sess, projectNames[string(sess.ProjectID)], false)
			if err != nil || !ok {
				continue
			}
			if detail.State == StateFinished && !s.isFinishedToday(detail.UpdatedAt) {
				continue
			}
			out = append(out, detail.PlanSummary)
		}

		// 2. Crew job plans.
		for _, p := range projects {
			if projectID != "" && p.ID != projectID {
				continue
			}
			pid := domain.ProjectID(p.ID)
			jobs, err := s.store.ListCrewJobs(ctx, pid)
			if err != nil {
				continue
			}
			if len(jobs) == 0 {
				continue
			}
			savedMembers, err := s.store.CrewMembers(ctx, pid)
			if err != nil {
				continue
			}
			members := domain.CrewOrDefaults(savedMembers)
			for _, job := range jobs {
				if job.Phase == domain.CrewJobPhaseCancelled {
					continue
				}
				if job.Phase == domain.CrewJobPhasePlanning && (job.Plan == nil || len(job.Plan.Steps) == 0) && len(job.Tasks) == 0 {
					continue
				}
				detail, err := s.buildCrewJobDetail(ctx, job, projectNames[p.ID], members)
				if err != nil {
					continue
				}
				if detail.State == StateFinished && !s.isFinishedToday(detail.UpdatedAt) {
					continue
				}
				out = append(out, detail.PlanSummary)
			}
		}
	}

	// 3. Claude Code plans (included only when unfiltered by project and not AO-only).
	if projectID == "" && strings.TrimSpace(source) != SourceScopeAO && s.claude != nil {
		out = append(out, s.claude.List(includeOlder)...)
	}

	slices.SortStableFunc(out, comparePlanSummaries)
	return out, nil
}

// Get returns the full detail for one plan by its URL-safe ID.
func (s *Service) Get(ctx context.Context, planID string) (PlanDetail, bool, error) {
	switch {
	case strings.HasPrefix(planID, "session."):
		if s.store == nil {
			return PlanDetail{}, false, nil
		}
		sessID := domain.SessionID(strings.TrimPrefix(planID, "session."))
		sess, found, err := s.store.GetSession(ctx, sessID)
		if err != nil || !found {
			return PlanDetail{}, false, err
		}
		projName := string(sess.ProjectID)
		if proj, ok, _ := s.store.GetProject(ctx, string(sess.ProjectID)); ok {
			projName = projectDisplayName(proj)
		}
		detail, ok, err := s.buildSessionPlan(ctx, sess, projName, true)
		return detail, ok, err

	case strings.HasPrefix(planID, "crew."):
		if s.store == nil {
			return PlanDetail{}, false, nil
		}
		jobID := strings.TrimPrefix(planID, "crew.")
		job, found, err := s.store.GetCrewJob(ctx, jobID)
		if err != nil || !found {
			return PlanDetail{}, false, err
		}
		projName := string(job.ProjectID)
		if proj, ok, _ := s.store.GetProject(ctx, string(job.ProjectID)); ok {
			projName = projectDisplayName(proj)
		}
		savedMembers, err := s.store.CrewMembers(ctx, job.ProjectID)
		if err != nil {
			return PlanDetail{}, false, err
		}
		detail, err := s.buildCrewJobDetail(ctx, job, projName, domain.CrewOrDefaults(savedMembers))
		if err != nil {
			return PlanDetail{}, false, err
		}
		return detail, true, nil

	case strings.HasPrefix(planID, "cplan."), strings.HasPrefix(planID, "ctasks."):
		if s.claude == nil {
			return PlanDetail{}, false, nil
		}
		d, ok := s.claude.Get(planID)
		return d, ok, nil

	default:
		return PlanDetail{}, false, nil
	}
}

func (s *Service) buildCrewJobDetail(
	ctx context.Context,
	job domain.CrewJob,
	projectName string,
	members []domain.CrewMember,
) (PlanDetail, error) {
	rows, err := s.store.ListPlanvizCrewRevisions(ctx, job.ID)
	if err != nil {
		return PlanDetail{}, err
	}
	msgs, err := s.store.ListCrewMessagesAfter(ctx, job.ID, 0)
	if err != nil {
		return PlanDetail{}, err
	}
	return BuildCrewPlan(job, projectName, members, msgs, DecodeRevisions(rows)), nil
}

func (s *Service) buildSessionPlan(
	ctx context.Context,
	sess domain.SessionRecord,
	projectName string,
	includeEmpty bool,
) (PlanDetail, bool, error) {
	conv, err := s.store.ConversationForSession(ctx, sess.ID)
	if err != nil {
		if errors.Is(err, store.ErrConversationNotFound) {
			if includeEmpty {
				return emptySessionPlan(sess, projectName), true, nil
			}
			return PlanDetail{}, false, nil
		}
		return PlanDetail{}, false, err
	}
	snap, err := s.store.LoadConversationSnapshot(ctx, conv.ID)
	if err != nil {
		return PlanDetail{}, false, err
	}

	// Check for a pending switch_mode (ExitPlanMode) approval waiting on the user.
	proposalText, waitingApproval, approvalTime := findPendingSwitchModeApproval(snap.Activities)

	// Find the latest non-superseded turn with a plan.
	var latestTurn *domain.ConversationTurn
	for i := len(snap.Turns) - 1; i >= 0; i-- {
		turn := &snap.Turns[i]
		if turn.Plan == nil || turn.Plan.Superseded || len(turn.Plan.Steps) == 0 {
			continue
		}
		latestTurn = turn
		break
	}

	if latestTurn == nil && !waitingApproval {
		if includeEmpty {
			return emptySessionPlan(sess, projectName), true, nil
		}
		return PlanDetail{}, false, nil
	}

	var timed StepTimesResult
	if latestTurn != nil {
		turnKey := latestTurn.ProviderTurnID
		if latestTurn.Plan.SpansTurns {
			turnKey = SpanningTurnKey
		}
		var revs []Revision
		if turnKey != "" {
			if rows, rErr := s.store.ListPlanvizRevisions(ctx, conv.ID, turnKey); rErr == nil {
				revs = DecodeRevisions(rows)
			}
		}
		if len(revs) == 0 {
			ts := latestTurn.RequestedAt
			if latestTurn.StartedAt != nil {
				ts = *latestTurn.StartedAt
			}
			if ts.IsZero() {
				ts = sess.UpdatedAt
			}
			snaps := make([]StepSnapshot, 0, len(latestTurn.Plan.Steps))
			for _, st := range latestTurn.Plan.Steps {
				snaps = append(snaps, StepSnapshot{
					Text:   st.Text,
					Status: StepStatus(st.Status),
					Worked: st.Worked,
				})
			}
			revs = []Revision{{
				Revision:    1,
				RecordedAt:  ts,
				Explanation: latestTurn.Plan.Explanation,
				Steps:       snaps,
			}}
		}
		timed = StepTimes(revs)
	}

	done, total := 0, 0
	currentText := ""
	hasInProgress := false
	stepStates := make([]StepStatus, 0, len(timed.Steps))
	for _, st := range timed.Steps {
		if st.Dropped {
			continue
		}
		total++
		stepStates = append(stepStates, st.Status)
		switch st.Status {
		case StepCompleted:
			done++
		case StepInProgress:
			hasInProgress = true
			if currentText == "" {
				currentText = st.Text
			}
		}
	}

	agentWorking := sess.Activity.State == domain.ActivityActive
	turnOpen := latestTurn != nil && (latestTurn.State == domain.TurnStateRunning || latestTurn.State == domain.TurnStateQueued)

	state := StateIdle
	switch {
	case waitingApproval:
		state = StateWaiting
	case total > 0 && done == total:
		state = StateFinished
	case latestTurn != nil && !latestTurn.Plan.SpansTurns && !turnOpen:
		state = StateFinished
	case latestTurn != nil && latestTurn.Plan.SpansTurns:
		if agentWorking || turnOpen {
			state = StateRunning
		} else {
			state = StateIdle
		}
	case hasInProgress || turnOpen || total > 0:
		state = StateRunning
	}

	startedAt := timed.StartedAt
	updatedAt := timed.UpdatedAt
	if waitingApproval && approvalTime != nil {
		if startedAt == nil {
			startedAt = approvalTime
		}
		if updatedAt == nil || approvalTime.After(*updatedAt) {
			updatedAt = approvalTime
		}
	}
	if updatedAt == nil && !sess.UpdatedAt.IsZero() {
		ts := sess.UpdatedAt
		updatedAt = &ts
	}

	title := sessionDisplayTitle(sess)
	explanation := timed.Explanation
	if explanation == "" && latestTurn != nil && latestTurn.Plan != nil {
		explanation = latestTurn.Plan.Explanation
	}

	return PlanDetail{
		PlanSummary: PlanSummary{
			ID:          SessionPlanID(sess.ID),
			Source:      SourceSession,
			Title:       title,
			ProjectID:   string(sess.ProjectID),
			ProjectName: projectName,
			SessionID:   string(sess.ID),
			Harness:     string(sess.Harness),
			State:       state,
			Current:     currentText,
			Done:        done,
			Total:       total,
			StartedAt:   startedAt,
			UpdatedAt:   updatedAt,
			StepStates:  stepStates,
		},
		Explanation:  explanation,
		ProposalText: proposalText,
		Steps:        timed.Steps,
		Revision:     timed.Revision,
		Revisions:    timed.Revisions,
	}, true, nil
}

func emptySessionPlan(sess domain.SessionRecord, projectName string) PlanDetail {
	ts := sess.UpdatedAt
	return PlanDetail{
		PlanSummary: PlanSummary{
			ID:          SessionPlanID(sess.ID),
			Source:      SourceSession,
			Title:       sessionDisplayTitle(sess),
			ProjectID:   string(sess.ProjectID),
			ProjectName: projectName,
			SessionID:   string(sess.ID),
			Harness:     string(sess.Harness),
			State:       StateIdle,
			UpdatedAt:   &ts,
		},
	}
}

func sessionDisplayTitle(sess domain.SessionRecord) string {
	if t := strings.TrimSpace(sess.DisplayName); t != "" {
		return t
	}
	if t := strings.TrimSpace(sess.Metadata.Branch); t != "" {
		return t
	}
	return string(sess.ID)
}

func projectDisplayName(p domain.ProjectRecord) string {
	if p.Path != "" {
		if base := filepath.Base(p.Path); base != "" && base != "." && base != "/" {
			return base
		}
	}
	return p.ID
}

func findPendingSwitchModeApproval(activities []domain.ConversationActivity) (proposalText string, waiting bool, at *time.Time) {
	for i := len(activities) - 1; i >= 0; i-- {
		act := activities[i]
		if act.Kind != domain.ActivityKindApproval || act.Status != domain.ActivityStatusPending {
			continue
		}
		if len(act.Detail) == 0 {
			continue
		}
		var detail map[string]any
		if json.Unmarshal(act.Detail, &detail) != nil {
			continue
		}
		toolKind, _ := detail["toolKind"].(string)
		if toolKind != "switch_mode" {
			continue
		}
		ts := act.UpdatedAt
		if ts.IsZero() {
			ts = act.CreatedAt
		}
		text := extractProposalText(detail, act.Summary)
		return text, true, &ts
	}
	return "", false, nil
}

func extractProposalText(detail map[string]any, fallbackSummary string) string {
	if rawInput, ok := detail["input"]; ok {
		switch v := rawInput.(type) {
		case string:
			if s := strings.TrimSpace(v); s != "" {
				return s
			}
		case map[string]any:
			for _, key := range []string{"plan", "text", "summary", "proposal"} {
				if s, ok := v[key].(string); ok && strings.TrimSpace(s) != "" {
					return strings.TrimSpace(s)
				}
			}
		}
	}
	return strings.TrimSpace(fallbackSummary)
}

func (s *Service) isFinishedToday(updatedAt *time.Time) bool {
	if updatedAt == nil || updatedAt.IsZero() {
		return false
	}
	return s.now().Sub(*updatedAt) <= 24*time.Hour
}

func stateRank(st PlanState) int {
	switch st {
	case StateWaiting:
		return 0
	case StateRunning:
		return 1
	case StateFinished:
		return 2
	default:
		return 3
	}
}

func comparePlanSummaries(a, b PlanSummary) int {
	if ra, rb := stateRank(a.State), stateRank(b.State); ra != rb {
		return ra - rb
	}
	var ta, tb time.Time
	if a.UpdatedAt != nil {
		ta = *a.UpdatedAt
	}
	if b.UpdatedAt != nil {
		tb = *b.UpdatedAt
	}
	if !ta.Equal(tb) {
		if ta.After(tb) {
			return -1
		}
		return 1
	}
	return strings.Compare(a.ID, b.ID)
}
