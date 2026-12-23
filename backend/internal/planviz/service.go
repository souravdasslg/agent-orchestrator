package planviz

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/cdc"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// CrewEventFeed delivers live CDC events (satisfied by *cdc.Broadcaster).
type CrewEventFeed interface {
	Subscribe(fn func(cdc.Event)) (unsubscribe func())
}

// ConversationSnapshotReader loads a single conversation's full snapshot for detail views.
type ConversationSnapshotReader interface {
	LoadConversationSnapshot(ctx context.Context, conversationID string) (store.ConversationSnapshot, error)
}

// Service aggregates AO session plans, crew job plans, and Claude Code plans,
// and streams live change notifications through Hub.
type Service struct {
	store           *store.Store
	snapshots       ConversationSnapshotReader
	recorder        *Recorder
	hub             *Hub
	claude          *ClaudeWatcher
	crewFeed        CrewEventFeed
	now             func() time.Time
	approvalSecret  string
	onPlanProposed  func(ctx context.Context, plan domain.StructuredPlan) error
	onPlanApproved  func(ctx context.Context, plan domain.StructuredPlan) error
	onPlanUpdated   func(ctx context.Context, plan domain.StructuredPlan)
	ruleTexts       func(ctx context.Context, projectID domain.ProjectID, refs []string) map[string]string
	onGateNotice    GateOwnerNotifier
	reviewLauncher  PlanReviewLauncher
	crewStop        func()
	crewDone        chan struct{}
	crewStateMu     sync.Mutex
	crewState       map[string]string
	planReconcileMu sync.Mutex
	planLocks       map[string]*sync.Mutex
	ownTasksMu      sync.Mutex
	ownTaskLists    map[string]ownTaskList
	liveMu          sync.Mutex
	listedSessions  map[string]string
	sessionActivity map[string]string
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

// WithSnapshotReader overrides the conversation snapshot loader (used in tests).
func WithSnapshotReader(r ConversationSnapshotReader) ServiceOption {
	return func(s *Service) {
		if r != nil {
			s.snapshots = r
		}
	}
}

// WithCrewFeed subscribes the Plans service to CDC crew_updated events so crew
// plan revisions and SSE notices fire automatically on every job/task/pen/seat/PR change.
func WithCrewFeed(feed CrewEventFeed) ServiceOption {
	return func(s *Service) {
		s.crewFeed = feed
	}
}

// WithApprovalSecret configures the per-launch desktop approval secret for app-only plan routes.
func WithApprovalSecret(secret string) ServiceOption {
	return func(s *Service) {
		s.approvalSecret = strings.TrimSpace(secret)
	}
}

// SetPlanSpecHooks attaches callbacks that sync and commit plan-linked spec proposals.
func (s *Service) SetPlanSpecHooks(
	onProposed func(ctx context.Context, plan domain.StructuredPlan) error,
	onApproved func(ctx context.Context, plan domain.StructuredPlan) error,
) {
	s.onPlanProposed = onProposed
	s.onPlanApproved = onApproved
}

// SetRuleTexts lets started steps and reviews carry the exact rules they are about.
func (s *Service) SetRuleTexts(fn func(ctx context.Context, projectID domain.ProjectID, refs []string) map[string]string) {
	s.ruleTexts = fn
}

// SetOnPlanUpdated attaches a post-update callback (used by specs to propagate checked requirements and shipped status).
func (s *Service) SetOnPlanUpdated(fn func(ctx context.Context, plan domain.StructuredPlan)) {
	s.onPlanUpdated = fn
}

// NewService constructs a Plans service backed by store and recorder.
// It links recorder, crew CDC updates, and claude watcher changes into one SSE hub.
func NewService(s *store.Store, recorder *Recorder, opts ...ServiceOption) *Service {
	svc := &Service{
		store:     s,
		snapshots: s,
		recorder:  recorder,
		now:       func() time.Time { return time.Now().UTC() },
		crewState: make(map[string]string),
		planLocks: make(map[string]*sync.Mutex),

		ownTaskLists:    make(map[string]ownTaskList),
		listedSessions:  make(map[string]string),
		sessionActivity: make(map[string]string),
	}
	for _, opt := range opts {
		if opt != nil {
			opt(svc)
		}
	}

	var hub *Hub
	onClaudeChange := func(ids []string) {
		for _, id := range ids {
			hub.Notify(id)
		}
	}
	if svc.claude == nil {
		root, enabled := ResolveClaudeDir()
		svc.claude = NewClaudeWatcher(root, enabled, onClaudeChange)
	} else {
		svc.claude.onChange = onClaudeChange
	}

	hub = NewHub(
		func() { svc.claude.AcquireStream() },
		func() { svc.claude.ReleaseStream() },
	)
	svc.hub = hub
	if svc.recorder != nil {
		svc.recorder.SetNotifier(hub)
		if svc.store != nil {
			svc.store.SetPlanvizPlanNotifier(svc.recorder.Notify)
		}
	} else if svc.store != nil {
		svc.store.SetPlanvizPlanNotifier(hub.Notify)
	}
	if svc.crewFeed != nil && svc.store != nil {
		svc.startCrewSubscriber()
	}
	return svc
}

func (s *Service) startCrewSubscriber() {
	jobCh := make(chan string, 64)
	stopCh := make(chan struct{})
	doneCh := make(chan struct{})
	var stopOnce sync.Once

	unsub := s.crewFeed.Subscribe(func(ev cdc.Event) {
		if ev.Type == cdc.EventSessionUpdated {
			s.watchSessionActivity(ev)
			return
		}
		if ev.Type != cdc.EventCrewUpdated {
			return
		}
		var payload struct {
			JobID string `json:"jobId"`
		}
		if err := json.Unmarshal(ev.Payload, &payload); err != nil || payload.JobID == "" {
			return
		}
		select {
		case jobCh <- payload.JobID:
		default:
		}
	})

	go func() {
		defer close(doneCh)
		for {
			select {
			case <-stopCh:
				return
			case jobID := <-jobCh:
				s.handleCrewJobChanged(context.Background(), jobID)
			}
		}
	}()

	s.crewDone = doneCh
	s.crewStop = func() {
		stopOnce.Do(func() {
			unsub()
			close(stopCh)
			<-doneCh
		})
	}
}

func crewJobVisibleSignature(job domain.CrewJob, steps []StepSnapshot) string {
	var b strings.Builder
	b.WriteString(string(job.Phase))
	b.WriteByte('|')
	b.WriteString(job.Pen)
	b.WriteByte('|')
	b.WriteString(job.PRURL)
	b.WriteByte('|')
	if job.Plan != nil {
		b.WriteString(job.Plan.Summary)
		if job.Plan.ApprovedAt != nil {
			b.WriteByte('@')
			b.WriteString(job.Plan.ApprovedAt.UTC().Format(time.RFC3339Nano))
		}
	}
	for _, seat := range job.Seats {
		fmt.Fprintf(&b, "|%s:%v", seat.MemberID, seat.Standby)
	}
	b.WriteByte('#')
	b.WriteString(stepsDigest(steps))
	return b.String()
}

func (s *Service) handleCrewJobChanged(ctx context.Context, jobID string) {
	if s.store == nil || jobID == "" {
		return
	}
	job, found, err := s.store.GetCrewJob(ctx, jobID)
	if err != nil {
		return
	}
	if !found {
		s.crewStateMu.Lock()
		_, existed := s.crewState[jobID]
		delete(s.crewState, jobID)
		s.crewStateMu.Unlock()
		if existed && s.hub != nil {
			s.hub.Notify(CrewPlanID(jobID))
		}
		return
	}
	members, err := s.loadCrewMembers(ctx, job.ProjectID)
	if err != nil {
		return
	}
	steps := CrewStepSnapshots(job, members)
	explanation := ""
	if job.Plan != nil {
		explanation = job.Plan.Summary
	}
	var recorded bool
	if s.recorder != nil && len(steps) > 0 {
		recorded, _ = s.recorder.RecordCrewPlan(ctx, job.ID, explanation, steps)
	}
	sig := crewJobVisibleSignature(job, steps)
	s.crewStateMu.Lock()
	prevSig, seen := s.crewState[jobID]
	changed := !seen || prevSig != sig
	s.crewState[jobID] = sig
	s.crewStateMu.Unlock()
	if changed && !recorded && s.hub != nil {
		s.hub.Notify(CrewPlanID(jobID))
	}
}

// Close shuts down background watchers and CDC subscribers cleanly.
func (s *Service) Close() {
	if s == nil {
		return
	}
	if s.crewStop != nil {
		s.crewStop()
	}
	if s.claude != nil {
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
	ownLists := make(map[string]bool)

	if s.store != nil {
		projects, err := s.store.ListProjects(ctx)
		if err != nil {
			return nil, err
		}
		projectNames := make(map[string]string, len(projects))
		for _, p := range projects {
			projectNames[p.ID] = projectDisplayName(p)
		}

		// 1. AO session plans: read summaries directly from latest stored revisions +
		// lightweight pending approvals / open turns (never loading conversation snapshots).
		var sessions []domain.SessionRecord
		if projectID == "" {
			sessions, err = s.store.ListAllSessions(ctx)
		} else {
			sessions, err = s.store.ListSessions(ctx, domain.ProjectID(projectID))
		}
		if err != nil {
			return nil, err
		}
		var latestRevs []store.PlanvizSessionLatestRow
		if projectID != "" {
			latestRevs, err = s.store.ListLatestPlanvizSessionRevisionsByProject(ctx, domain.ProjectID(projectID))
		} else {
			latestRevs, err = s.store.ListLatestPlanvizSessionRevisions(ctx)
		}
		if err != nil {
			return nil, err
		}
		revBySession := make(map[string]store.PlanvizSessionLatestRow, len(latestRevs))
		for _, r := range latestRevs {
			if r.SessionID != "" {
				revBySession[r.SessionID] = r
			}
		}
		pendingApprovals, err := s.store.ListPlanvizPendingApprovals(ctx)
		if err != nil {
			return nil, err
		}
		approvalBySession := make(map[string]store.PlanvizPendingApprovalRow)
		for _, a := range pendingApprovals {
			if a.SessionID == "" {
				continue
			}
			if _, exists := approvalBySession[a.SessionID]; exists {
				continue
			}
			if _, ok := parseSwitchModeApproval(a.Summary, []byte(a.DetailJSON)); ok {
				approvalBySession[a.SessionID] = a
			}
		}
		openTurns, err := s.store.ListPlanvizOpenTurnConversations(ctx)
		if err != nil {
			return nil, err
		}
		openConvTurns := make(map[string]map[string]bool)
		for _, ot := range openTurns {
			if openConvTurns[ot.ConversationID] == nil {
				openConvTurns[ot.ConversationID] = make(map[string]bool)
			}
			openConvTurns[ot.ConversationID][ot.ProviderTurnID] = true
		}

		jobsByProject := make(map[string][]domain.CrewJob)
		membersByProject := make(map[string][]domain.CrewMember)
		seats := make(map[domain.SessionID]crewSeatOf)
		for _, p := range projects {
			if projectID != "" && p.ID != projectID {
				continue
			}
			jobs, err := s.store.ListCrewJobs(ctx, domain.ProjectID(p.ID))
			if err != nil {
				return nil, err
			}
			if len(jobs) == 0 {
				continue
			}
			members, err := s.loadCrewMembers(ctx, domain.ProjectID(p.ID))
			if err != nil {
				return nil, err
			}
			jobsByProject[p.ID], membersByProject[p.ID] = jobs, members
			seatsBySession(jobs, members, seats)
		}
		sessionsByID := make(map[domain.SessionID]domain.SessionRecord, len(sessions))
		ends := s.turnEnds(ctx)
		listed := make(map[string]string)

		for _, sess := range sessions {
			sessionsByID[sess.ID] = sess
			for _, id := range nativeSessionIDs(sess) {
				ownLists["ctasks."+sanitizePlanSegment(id)] = true
			}
			if sess.IsTerminated {
				continue
			}
			seat, seated := seats[sess.ID]
			if seated && !domain.IsOpenCrewJob(seat.job.Phase) {
				continue
			}
			rev, hasRev := revBySession[string(sess.ID)]
			approval, hasApproval := approvalBySession[string(sess.ID)]
			tasks, hasTasks := s.ownTasks(sess)
			if !hasRev && !hasApproval && (!hasTasks || s.now().Sub(*tasks.UpdatedAt) > ClaudeActiveWindow) {
				continue
			}
			var own *PlanSummary
			if hasTasks {
				own = &tasks.PlanSummary
			}
			summary, ok := s.buildSessionPlanSummary(sess, projectNames[string(sess.ProjectID)], rev, hasRev, approval, hasApproval, openConvTurns, own)
			if !ok {
				continue
			}
			summary.LastActiveAt = ends.lastActive(sess)
			listed[string(sess.ID)] = ""
			if seated {
				summary.JobID = seat.job.ID
				summary.Member = &seat.member
				listed[string(sess.ID)] = seat.job.ID
			}
			if !seated && summary.State == StateFinished && !s.isFinishedToday(summary.UpdatedAt) {
				continue
			}
			out = append(out, summary)
		}

		jobsByID := make(map[string]domain.CrewJob)
		// 2. Crew job plans: build summaries from job tasks without loading room messages.
		for _, p := range projects {
			if projectID != "" && p.ID != projectID {
				continue
			}
			members := membersByProject[p.ID]
			for _, job := range jobsByProject[p.ID] {
				jobsByID[job.ID] = job
				if job.Phase == domain.CrewJobPhaseCancelled {
					continue
				}
				if job.Phase == domain.CrewJobPhasePlanning && (job.Plan == nil || len(job.Plan.Steps) == 0) && len(job.Tasks) == 0 {
					continue
				}
				detail := BuildCrewPlan(job, projectNames[p.ID], members, nil, nil)
				s.settleCrewState(&detail.PlanSummary, job, sessionsByID, ends)
				if detail.State == StateFinished && !s.isFinishedToday(detail.UpdatedAt) {
					continue
				}
				out = append(out, detail.PlanSummary)
			}
		}

		s.rememberListed(listed)

		// 2b. Merge structured plans (replacing matching unstructured rows or adding new ones).
		structuredPlans, err := s.store.ListStructuredPlans(ctx, domain.ProjectID(projectID))
		if err != nil {
			return nil, err
		}
		if len(structuredPlans) > 0 {
			byID := make(map[string]int, len(out))
			for idx, row := range out {
				byID[row.ID] = idx
			}
			for _, sp := range structuredPlans {
				sp = s.reconcilePlanModeApproval(ctx, sp)
				if sp.State == domain.StructuredPlanCancelled {
					continue
				}
				summary := s.buildStructuredPlanSummary(sp, projectNames[string(sp.ProjectID)])
				if job, ok := jobsByID[sp.CrewJobID]; ok {
					s.settleCrewState(&summary, job, sessionsByID, ends)
				} else if sess, ok := sessionsByID[sp.SessionID]; ok {
					s.settleSessionState(&summary, sess, ends)
				}
				if summary.State == StateFinished && !s.isFinishedToday(summary.UpdatedAt) {
					continue
				}
				if idx, exists := byID[sp.ID]; exists {
					if len(summary.Faces) == 0 && len(out[idx].Faces) > 0 {
						summary.Faces = out[idx].Faces
					}
					if summary.Harness == "" {
						summary.Harness = out[idx].Harness
					}
					out[idx] = summary
				} else {
					byID[sp.ID] = len(out)
					out = append(out, summary)
				}
			}
		}
	}

	// 3. Claude Code plans (included only when unfiltered by project and not AO-only).
	// A task list that belongs to one of our sessions is already in that session's row.
	if projectID == "" && strings.TrimSpace(source) != SourceScopeAO && s.claude != nil {
		for _, plan := range s.claude.List(includeOlder) {
			if !ownLists[plan.ID] {
				out = append(out, plan)
			}
		}
	}

	slices.SortStableFunc(out, comparePlanSummaries)
	return out, nil
}

// Get returns the full detail for one plan by its URL-safe ID.
func (s *Service) Get(ctx context.Context, planID string) (PlanDetail, bool, error) {
	if s.store != nil {
		if sp, found, err := s.store.GetStructuredPlan(ctx, planID); err != nil {
			return PlanDetail{}, false, err
		} else if found {
			sp = s.reconcilePlanModeApproval(ctx, sp)
			detail := s.buildStructuredPlanDetail(ctx, sp, s.lookupProjectName(ctx, sp.ProjectID))
			s.settleDetailState(ctx, &detail.PlanSummary, sp.CrewJobID, sp.SessionID)
			return detail, true, nil
		}
	}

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
		detail, ok, err := s.buildSessionPlan(ctx, sess, s.lookupProjectName(ctx, sess.ProjectID), true)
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
		members, err := s.loadCrewMembers(ctx, job.ProjectID)
		if err != nil {
			return PlanDetail{}, false, err
		}
		detail, err := s.buildCrewJobDetail(ctx, job, s.lookupProjectName(ctx, job.ProjectID), members)
		if err != nil {
			return PlanDetail{}, false, err
		}
		s.settleDetailState(ctx, &detail.PlanSummary, job.ID, "")
		return detail, true, nil

	case strings.HasPrefix(planID, "cplan."), strings.HasPrefix(planID, "ctasks."):
		if s.claude == nil {
			return PlanDetail{}, false, nil
		}
		if sess, ok := s.sessionOfTaskList(ctx, planID); ok {
			return s.buildSessionPlan(ctx, sess, s.lookupProjectName(ctx, sess.ProjectID), true)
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
	snap, err := s.snapshots.LoadConversationSnapshot(ctx, conv.ID)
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

	tasks, hasTasks := s.ownTasks(sess)
	if latestTurn == nil && !waitingApproval && !hasTasks {
		if includeEmpty {
			return emptySessionPlan(sess, projectName), true, nil
		}
		return PlanDetail{}, false, nil
	}

	var timed StepTimesResult
	if latestTurn != nil {
		turnKey := turnKeyFor(latestTurn.ProviderTurnID, latestTurn.Plan.SpansTurns)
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
			revs = singleRevision(ts, latestTurn.Plan.Explanation, sessionSnapshots(latestTurn.Plan.Steps))
		}
		timed = StepTimes(revs)
	}

	if hasTasks {
		timed.Steps = overlaySteps(timed.Steps, tasks.Steps)
	}
	tally := tallySteps(timed.Steps)
	done, total, currentText, stepStates := tally.Done, tally.Total, tally.Current, tally.StepStates

	turnOpen := latestTurn != nil && (latestTurn.State == domain.TurnStateRunning || latestTurn.State == domain.TurnStateQueued)
	state := sessionPlanState(sess, sessionPlanFacts{
		waiting: waitingApproval, done: done, total: total,
		hasPlan: latestTurn != nil && !hasTasks, spansTurns: latestTurn != nil && latestTurn.Plan.SpansTurns, turnOpen: turnOpen,
	})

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
			ID:           SessionPlanID(sess.ID),
			Source:       SourceSession,
			Title:        title,
			ProjectID:    string(sess.ProjectID),
			ProjectName:  projectName,
			SessionID:    string(sess.ID),
			Harness:      string(sess.Harness),
			State:        state,
			Current:      currentText,
			Next:         tally.Next,
			Done:         done,
			Total:        total,
			StartedAt:    startedAt,
			UpdatedAt:    updatedAt,
			LastActiveAt: s.turnEnds(ctx).lastActive(sess),
			StepStates:   stepStates,
		},
		Explanation:  explanation,
		ProposalText: proposalText,
		Steps:        timed.Steps,
		Edges:        tasks.Edges,
		GraphNote:    tasks.GraphNote,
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

func (s *Service) lookupProjectName(ctx context.Context, projectID domain.ProjectID) string {
	name := string(projectID)
	if proj, ok, _ := s.store.GetProject(ctx, name); ok {
		return projectDisplayName(proj)
	}
	return name
}

func (s *Service) loadCrewMembers(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error) {
	saved, err := s.store.CrewMembers(ctx, projectID)
	if err != nil {
		return nil, err
	}
	return domain.CrewOrDefaults(saved), nil
}

func projectDisplayName(p domain.ProjectRecord) string {
	if p.Path != "" {
		if base := filepath.Base(p.Path); base != "" && base != "." && base != "/" {
			return base
		}
	}
	return p.ID
}

func (s *Service) buildSessionPlanSummary(
	sess domain.SessionRecord,
	projectName string,
	rev store.PlanvizSessionLatestRow,
	hasRev bool,
	approval store.PlanvizPendingApprovalRow,
	hasApproval bool,
	openConvTurns map[string]map[string]bool,
	own *PlanSummary,
) (PlanSummary, bool) {
	var payload storedPlanPayload
	if hasRev {
		_ = json.Unmarshal([]byte(rev.PlanJSON), &payload)
	}
	if len(payload.Steps) == 0 && !hasApproval && own == nil {
		return PlanSummary{}, false
	}

	tally := tallySnapshots(payload.Steps)
	done, total, currentText, nextText, stepStates := tally.Done, tally.Total, tally.Current, tally.Next, tally.StepStates
	if own != nil {
		done, total, currentText, nextText, stepStates = own.Done, own.Total, own.Current, own.Next, own.StepStates
	}

	spansTurns := hasRev && rev.ProviderTurnID == SpanningTurnKey
	convOpen := openConvTurns[rev.ConversationID]
	turnOpen := false
	if spansTurns {
		turnOpen = len(convOpen) > 0
	} else if hasRev {
		turnOpen = convOpen[rev.ProviderTurnID]
	}
	state := sessionPlanState(sess, sessionPlanFacts{
		waiting: hasApproval, done: done, total: total,
		hasPlan: hasRev && own == nil, spansTurns: spansTurns, turnOpen: turnOpen,
	})

	var startedAt, updatedAt *time.Time
	if hasRev {
		if !rev.StartedAt.IsZero() {
			ts := rev.StartedAt
			startedAt = &ts
		}
		if !rev.RecordedAt.IsZero() {
			ts := rev.RecordedAt
			updatedAt = &ts
		}
	}
	if hasApproval && !approval.UpdatedAt.IsZero() {
		ts := approval.UpdatedAt
		if startedAt == nil {
			startedAt = &ts
		}
		if updatedAt == nil || ts.After(*updatedAt) {
			updatedAt = &ts
		}
	}
	if updatedAt == nil && own != nil {
		updatedAt = own.UpdatedAt
	}
	if updatedAt == nil && !sess.UpdatedAt.IsZero() {
		ts := sess.UpdatedAt
		updatedAt = &ts
	}

	return PlanSummary{
		ID:          SessionPlanID(sess.ID),
		Source:      SourceSession,
		Title:       sessionDisplayTitle(sess),
		ProjectID:   string(sess.ProjectID),
		ProjectName: projectName,
		SessionID:   string(sess.ID),
		Harness:     string(sess.Harness),
		State:       state,
		Current:     currentText,
		Next:        nextText,
		Done:        done,
		Total:       total,
		StartedAt:   startedAt,
		UpdatedAt:   updatedAt,
		StepStates:  stepStates,
	}, true
}

func parseSwitchModeApproval(summary string, rawDetail []byte) (string, bool) {
	if len(rawDetail) == 0 {
		return "", false
	}
	var detail map[string]any
	if json.Unmarshal(rawDetail, &detail) != nil {
		return "", false
	}
	toolKind, _ := detail["toolKind"].(string)
	if toolKind != "switch_mode" {
		return "", false
	}
	return extractProposalText(detail, summary), true
}

func findPendingSwitchModeApproval(activities []domain.ConversationActivity) (proposalText string, waiting bool, at *time.Time) {
	for i := len(activities) - 1; i >= 0; i-- {
		act := activities[i]
		if act.Kind != domain.ActivityKindApproval || act.Status != domain.ActivityStatusPending {
			continue
		}
		text, ok := parseSwitchModeApproval(act.Summary, act.Detail)
		if !ok {
			continue
		}
		ts := act.UpdatedAt
		if ts.IsZero() {
			ts = act.CreatedAt
		}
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
