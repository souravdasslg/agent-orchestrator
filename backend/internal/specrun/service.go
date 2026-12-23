package specrun

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// Kinds of runs: writing specs for features that have none, or a short version for specs that lack one.
const (
	KindWrite    = "write"
	KindReadable = "readable"
)

const (
	maxAgents   = 3
	maxFeatures = 80
)

// WriterStart is an agent to start.
type WriterStart struct {
	RunID     string
	ProjectID domain.ProjectID
	Harness   domain.AgentHarness
	Kind      string
	Name      string
	Prompt    string
	// Join is the session whose checkout the agent works in. Empty gives it one of its own.
	Join domain.SessionID
}

// Sessions starts and reaches the agents of a run.
type Sessions interface {
	Start(ctx context.Context, in WriterStart) (domain.SessionID, error)
	Tell(ctx context.Context, id domain.SessionID, text string) error
	Interrupt(ctx context.Context, id domain.SessionID) error
	End(ctx context.Context, id domain.SessionID) error
}

// Options are what a Service needs from the rest of the daemon.
type Options struct {
	Store    *store.Store
	Specs    *specs.Service
	Sessions Sessions
	// Harness picks the agent for a project. wanted may be empty.
	Harness func(ctx context.Context, project domain.ProjectRecord, wanted domain.AgentHarness) (domain.AgentHarness, error)
	// CountFiles counts the code files of a folder.
	CountFiles func(ctx context.Context, root string) (int, error)
	// Usage returns what the sessions of a project have used so far. Optional.
	Usage func(ctx context.Context, project domain.ProjectID) ([]domain.CompactSessionUsage, error)
	Log   *slog.Logger
	Now   func() time.Time
	// CheckEvery is how often a run looks at its agents.
	CheckEvery time.Duration
}

// Service starts runs, answers their agents, and hands their events to the app.
type Service struct {
	store      *store.Store
	specs      *specs.Service
	sessions   Sessions
	harness    func(context.Context, domain.ProjectRecord, domain.AgentHarness) (domain.AgentHarness, error)
	countFiles func(context.Context, string) (int, error)
	usageOf    func(context.Context, domain.ProjectID) ([]domain.CompactSessionUsage, error)
	log        *slog.Logger
	now        func() time.Time
	checkEvery time.Duration

	mu        sync.Mutex
	ctx       context.Context
	runs      map[string]*run
	listeners map[string]listener
	watchers  map[string]map[*Watcher]struct{}
}

type listener struct {
	run   *run
	agent *agent
}

// New builds a Service. Call Resume once the daemon can reach its sessions.
func New(o Options) *Service {
	s := &Service{
		store: o.Store, specs: o.Specs, sessions: o.Sessions, harness: o.Harness, countFiles: o.CountFiles, usageOf: o.Usage,
		log: o.Log, now: o.Now, checkEvery: o.CheckEvery, ctx: context.Background(),
		runs: map[string]*run{}, listeners: map[string]listener{}, watchers: map[string]map[*Watcher]struct{}{},
	}
	if s.log == nil {
		s.log = slog.Default()
	}
	if s.now == nil {
		s.now = time.Now
	}
	if s.checkEvery == 0 {
		s.checkEvery = checkEvery
	}
	return s
}

// StartInput is what the user chose before a run.
type StartInput struct {
	Kind string `json:"kind,omitempty" enum:"write,readable" description:"write describes features that have no spec yet; readable adds a short version to specs that lack one"`
	// Agents is the most agents to use. 0 lets the daemon decide.
	Agents     int      `json:"agents,omitempty" minimum:"0" maximum:"3" description:"Most agents to use at once; 0 lets the project's size decide"`
	Harness    string   `json:"harness,omitempty" description:"claude-code or codex; empty uses the project's agent"`
	FeatureIDs []string `json:"featureIds,omitempty" description:"For readable: the features to do; empty does every one without a short version"`
}

// Offer is what a run would look like, for the page before it starts.
type Offer struct {
	CodeFiles int    `json:"codeFiles"`
	Agents    int    `json:"agents"`
	Harness   string `json:"harness,omitempty"`
	// Problem says why no run can start here.
	Problem string `json:"problem,omitempty"`
}

// Feature is one feature of a run.
type Feature struct {
	FeatureID string `json:"featureId"`
	Title     string `json:"title"`
	Area      string `json:"area"`
	State     string `json:"state" enum:"found,taken,written,failed"`
	Rules     int    `json:"rules"`
}

// Agent is one session of a run.
type Agent struct {
	SessionID string `json:"sessionId"`
	Name      string `json:"name"`
	State     string `json:"state" enum:"working,done,lost"`
}

// View is a run without its log.
type View struct {
	ID         string    `json:"id"`
	ProjectID  string    `json:"projectId"`
	Kind       string    `json:"kind" enum:"write,readable"`
	State      string    `json:"state" enum:"running,finished,stopped,failed,kept,discarded"`
	Harness    string    `json:"harness"`
	FilesFound int       `json:"filesFound"`
	Error      string    `json:"error,omitempty"`
	CreatedAt  time.Time `json:"createdAt"`
	Features   []Feature `json:"features"`
	Agents     []Agent   `json:"agents"`
}

// OutlineFeature is a feature an agent found.
type OutlineFeature struct {
	Title string   `json:"title"`
	Area  string   `json:"area"`
	Files []string `json:"files,omitempty"`
}

// WriteInput is the exact part of a spec. The short part is the message the agent wrote before.
type WriteInput struct {
	FeatureID    string            `json:"featureId"`
	Why          string            `json:"why,omitempty"`
	Rules        []specs.RuleInput `json:"rules,omitempty"`
	NotInFeature string            `json:"notInFeature,omitempty"`
}

// Answer tells an agent what to do next.
type Answer struct {
	Done bool   `json:"done"`
	Next string `json:"next"`
}

// agentsFor is how many agents fit a project of this size.
func agentsFor(files int) int {
	switch {
	case files < 60:
		return 1
	case files < 300:
		return 2
	default:
		return maxAgents
	}
}

// Resume picks up the runs that were going when the daemon stopped, and starts new ones until ctx ends.
func (s *Service) Resume(ctx context.Context) error {
	s.mu.Lock()
	s.ctx = ctx
	s.mu.Unlock()
	open, err := s.store.ListRunningSpecRuns(ctx)
	if err != nil {
		return err
	}
	var errs []error
	for _, rec := range open {
		r, err := s.load(ctx, rec)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		if len(r.agents) == 0 {
			r.spawn(ctx, "")
		}
		s.launch(r)
	}
	return errors.Join(errs...)
}

func (s *Service) load(ctx context.Context, rec store.SpecRun) (*run, error) {
	r := s.newRun(ctx, rec)
	features, err := s.store.ListSpecRunFeatures(ctx, rec.ID)
	if err != nil {
		return nil, err
	}
	agents, err := s.store.ListSpecRunAgents(ctx, rec.ID)
	if err != nil {
		return nil, err
	}
	if r.seq, err = s.store.LatestSpecRunEvent(ctx, rec.ID); err != nil {
		return nil, err
	}
	for _, a := range agents {
		known := newAgent(a)
		known.booted = true
		r.agents = append(r.agents, known)
	}
	for _, f := range features {
		r.features = append(r.features, &feature{SpecRunFeature: f})
	}
	for _, f := range r.features {
		// Its agent never started.
		if f.State == featureTaken && r.agent(f.SessionID) == nil {
			r.set(f, featureFound, "")
		}
	}
	events, err := s.store.ListSpecRunEvents(ctx, rec.ID, 0)
	if err != nil {
		return nil, err
	}
	for _, e := range events {
		var seen struct {
			Type string `json:"type"`
			Path string `json:"path"`
		}
		if json.Unmarshal(e.Event, &seen) == nil && seen.Type == "fileRead" {
			r.read[seen.Path] = true
		}
	}
	r.outlined = len(r.features) > 0
	return r, nil
}

func (s *Service) newRun(ctx context.Context, rec store.SpecRun) *run {
	return &run{
		svc: s, log: s.log, rec: rec, shared: s.canShare(ctx, rec.ProjectID), read: map[string]bool{}, changed: map[string]bool{},
		inbox: make(chan func()), done: make(chan struct{}), queue: queue{ready: make(chan struct{}, 1)},
	}
}

func (s *Service) launch(r *run) {
	s.mu.Lock()
	ctx := s.ctx
	s.runs[r.rec.ID] = r
	s.mu.Unlock()
	go r.loop(ctx)
}

func (s *Service) ended(r *run) {
	s.mu.Lock()
	delete(s.runs, r.rec.ID)
	s.mu.Unlock()
	s.wake(r.rec.ID)
}

func (s *Service) running(runID string) *run {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.runs[runID]
}

func (s *Service) canShare(ctx context.Context, projectID domain.ProjectID) bool {
	project, ok, err := s.store.GetProject(ctx, string(projectID))
	return err == nil && ok && project.Kind.WithDefault() == domain.ProjectKindSingleRepo
}

func (s *Service) project(ctx context.Context, projectID string) (domain.ProjectRecord, error) {
	project, ok, err := s.store.GetProject(ctx, strings.TrimSpace(projectID))
	if err != nil {
		return domain.ProjectRecord{}, err
	}
	if !ok {
		return domain.ProjectRecord{}, apierr.NotFound("SPEC_PROJECT_NOT_FOUND", "Unknown project "+projectID)
	}
	return project, nil
}

// Current returns the project's run that was neither kept nor discarded, if there is one.
func (s *Service) Current(ctx context.Context, projectID string) (*View, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return nil, err
	}
	rec, ok, err := s.store.GetOpenSpecRun(ctx, domain.ProjectID(projectID))
	if err != nil || !ok {
		return nil, err
	}
	view, err := s.view(ctx, rec)
	return &view, err
}

// Offer says what a run in the project would look like.
func (s *Service) Offer(ctx context.Context, projectID string) (Offer, error) {
	project, err := s.project(ctx, projectID)
	if err != nil {
		return Offer{}, err
	}
	files, err := s.countFiles(ctx, project.Path)
	if err != nil {
		return Offer{Agents: 1, Problem: err.Error()}, nil //nolint:nilerr // The app shows why the code cannot be read.
	}
	offer := Offer{CodeFiles: files, Agents: agentsFor(files)}
	if !s.canShare(ctx, domain.ProjectID(projectID)) {
		offer.Agents = 1
	}
	harness, err := s.harness(ctx, project, "")
	if err != nil {
		offer.Problem = err.Error()
	}
	offer.Harness = string(harness)
	return offer, nil
}

func (s *Service) view(ctx context.Context, rec store.SpecRun) (View, error) {
	features, err := s.store.ListSpecRunFeatures(ctx, rec.ID)
	if err != nil {
		return View{}, err
	}
	agents, err := s.store.ListSpecRunAgents(ctx, rec.ID)
	if err != nil {
		return View{}, err
	}
	v := View{
		ID: rec.ID, ProjectID: string(rec.ProjectID), Kind: rec.Kind, State: rec.State, Harness: string(rec.Harness), FilesFound: rec.FilesFound,
		Error: rec.Error, CreatedAt: rec.CreatedAt, Features: make([]Feature, 0, len(features)), Agents: make([]Agent, 0, len(agents)),
	}
	for _, f := range features {
		v.Features = append(v.Features, Feature{FeatureID: f.FeatureID, Title: f.Title, Area: f.Area, State: f.State, Rules: f.Rules})
	}
	for _, a := range agents {
		v.Agents = append(v.Agents, Agent{SessionID: string(a.SessionID), Name: a.Name, State: a.State})
	}
	return v, nil
}

// Start begins a run.
func (s *Service) Start(ctx context.Context, projectID string, in StartInput) (View, error) {
	project, err := s.project(ctx, projectID)
	if err != nil {
		return View{}, err
	}
	kind := in.Kind
	if kind == "" {
		kind = KindWrite
	}
	if kind != KindWrite && kind != KindReadable {
		return View{}, apierr.Invalid("SPEC_RUN_KIND_INVALID", "kind must be write or readable", nil)
	}
	harness, err := s.harness(ctx, project, domain.AgentHarness(strings.TrimSpace(in.Harness)))
	if err != nil {
		return View{}, err
	}
	base, err := s.specs.HighestFeature(ctx, projectID)
	if err != nil {
		return View{}, err
	}
	rec := store.SpecRun{
		ID: newRunID(), ProjectID: domain.ProjectID(projectID), Kind: kind, State: StateRunning, Harness: harness,
		BaseFeatureNum: base, CreatedAt: s.now().UTC(),
	}
	r := s.newRun(ctx, rec)
	if kind == KindReadable {
		if err := r.addUnreadable(ctx, in.FeatureIDs); err != nil {
			return View{}, err
		}
		r.rec.FilesFound = len(r.features)
		r.rec.MaxAgents = min(maxAgents, 1+len(r.features)/5)
	} else {
		if r.rec.FilesFound, err = s.countFiles(ctx, project.Path); err != nil {
			return View{}, err
		}
		if r.rec.FilesFound == 0 {
			return View{}, apierr.Invalid("SPEC_RUN_NO_CODE", "This project has no code yet", nil)
		}
		r.rec.MaxAgents = agentsFor(r.rec.FilesFound)
	}
	if in.Agents > 0 {
		r.rec.MaxAgents = min(in.Agents, maxAgents)
	}
	if !r.shared {
		r.rec.MaxAgents = 1
	}

	r.emit("started", fields{"filesFound": r.rec.FilesFound})
	features := make([]store.SpecRunFeature, 0, len(r.features))
	for _, f := range r.features {
		r.emit("featureFound", fields{"featureId": f.FeatureID, "title": f.Title})
		features = append(features, f.SpecRunFeature)
	}
	if err := s.store.InsertSpecRun(ctx, r.rec, features, r.pending); err != nil {
		if errors.Is(err, store.ErrSpecRunOpen) {
			return View{}, apierr.Conflict("SPEC_RUN_OPEN", "Agents already wrote specs here. Keep or discard those first.", nil)
		}
		return View{}, err
	}
	r.pending, r.changed = nil, map[string]bool{}
	s.launch(r)
	s.specs.Changed(projectID)
	r.do(ctx, func() { r.spawn(s.background(), "") })
	return s.viewByID(ctx, r.rec.ID)
}

// StartFor begins a run in the project of a session.
func (s *Service) StartFor(ctx context.Context, sessionID domain.SessionID, in StartInput) (View, error) {
	sess, ok, err := s.store.GetSession(ctx, sessionID)
	if err != nil {
		return View{}, err
	}
	if !ok || sess.ProjectID == "" {
		return View{}, apierr.NotFound("SESSION_NOT_FOUND", "Unknown session "+string(sessionID))
	}
	return s.Start(ctx, string(sess.ProjectID), in)
}

// background outlives the request that started something.
func (s *Service) background() context.Context {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.ctx
}

func (s *Service) viewByID(ctx context.Context, runID string) (View, error) {
	rec, ok, err := s.store.GetSpecRun(ctx, runID)
	if err != nil {
		return View{}, err
	}
	if !ok {
		return View{}, apierr.NotFound("SPEC_RUN_NOT_FOUND", "Unknown run "+runID)
	}
	return s.view(ctx, rec)
}

// addUnreadable takes in the specs that have no short version yet.
func (r *run) addUnreadable(ctx context.Context, only []string) error {
	all, err := r.svc.specs.CurrentSpecs(ctx, string(r.rec.ProjectID))
	if err != nil {
		return err
	}
	for _, spec := range all {
		if len(only) > 0 && !slices.Contains(only, spec.FeatureID) || len(only) == 0 && spec.Doc.HasShortVersion() {
			continue
		}
		if len(spec.Doc.Requirements) == 0 || spec.Doc.Status == specs.StatusRetired {
			continue
		}
		r.features = append(r.features, &feature{SpecRunFeature: store.SpecRunFeature{
			RunID: r.rec.ID, FeatureID: spec.FeatureID, Position: len(r.features), Title: spec.Doc.Title, Area: spec.Area,
			RelPath: spec.RelPath, State: featureFound, Content: spec.Content, BaseHash: spec.Hash,
		}})
	}
	if len(r.features) == 0 {
		return apierr.Invalid("SPEC_RUN_NOTHING_TO_DO", "Every spec has a short version already", nil)
	}
	r.outlined = true
	return nil
}

func (s *Service) own(ctx context.Context, projectID, runID string) (store.SpecRun, error) {
	rec, ok, err := s.store.GetSpecRun(ctx, runID)
	if err != nil {
		return store.SpecRun{}, err
	}
	if !ok || string(rec.ProjectID) != projectID {
		return store.SpecRun{}, apierr.NotFound("SPEC_RUN_NOT_FOUND", "Unknown run "+runID)
	}
	return rec, nil
}

// Stop ends a run early. What is written stays and can still be kept.
func (s *Service) Stop(ctx context.Context, projectID, runID string) (View, error) {
	if _, err := s.own(ctx, projectID, runID); err != nil {
		return View{}, err
	}
	if r := s.running(runID); r != nil {
		var agents []domain.SessionID
		r.do(ctx, func() {
			for _, a := range r.alive() {
				agents = append(agents, a.SessionID)
			}
			r.end(s.background(), StateStopped, "")
		})
		s.eachSession(agents, "interrupt", s.sessions.Interrupt)
	}
	return s.viewByID(ctx, runID)
}

func (s *Service) eachSession(ids []domain.SessionID, what string, do func(context.Context, domain.SessionID) error) {
	ctx := context.WithoutCancel(s.background())
	go func() {
		for _, id := range ids {
			if err := do(ctx, id); err != nil {
				s.log.DebugContext(ctx, "could not "+what+" a spec writer", "session", id, "error", err)
			}
		}
	}()
}

// Continue goes on with a run that ended before everything was written.
func (s *Service) Continue(ctx context.Context, projectID, runID string) (View, error) {
	rec, err := s.own(ctx, projectID, runID)
	if err != nil {
		return View{}, err
	}
	if rec.State == StateRunning {
		return s.view(ctx, rec)
	}
	if rec.State == StateKept || rec.State == StateDiscarded {
		return View{}, apierr.Conflict("SPEC_RUN_OVER", "This run was already kept or discarded", nil)
	}
	r, err := s.load(ctx, rec)
	if err != nil {
		return View{}, err
	}
	left := !r.outlined
	for _, f := range r.features {
		if f.State != featureWritten {
			r.set(f, featureFound, "")
			f.Losses = 0
			left = true
		}
	}
	if !left {
		return View{}, apierr.Conflict("SPEC_RUN_COMPLETE", "Every feature is written already", nil)
	}
	if err := s.store.SetSpecRunState(ctx, runID, StateRunning, "", s.now()); err != nil {
		return View{}, err
	}
	r.rec.State, r.rec.Error = StateRunning, ""
	r.emit("resumed", fields{})
	s.launch(r)
	r.do(ctx, func() { r.pickUp(s.background()) })
	return s.viewByID(ctx, runID)
}

// pickUp gives work to the agents that are still there, or starts one.
func (r *run) pickUp(ctx context.Context) {
	for _, a := range r.agents {
		sess, found, err := r.svc.store.GetSpecRunSession(ctx, a.SessionID)
		if err != nil || !found || sess.Terminated || sess.ConversationID == "" || a.State == agentLost {
			r.setAgent(ctx, a, agentLost)
			continue
		}
		if turn, ok, err := r.svc.store.GetSpecRunTurn(ctx, sess.ConversationID); err == nil && ok {
			a.turn = turn.ID
		}
		a.booted = false
		r.nudge(ctx, a)
	}
	if len(r.alive()) == 0 {
		r.spawn(ctx, "")
	}
}

// Keep saves the chosen features, all or none, and ends the run.
func (s *Service) Keep(ctx context.Context, projectID, runID string, featureIDs []string, secret string) (View, error) {
	rec, err := s.own(ctx, projectID, runID)
	if err != nil {
		return View{}, err
	}
	if rec.State == StateRunning {
		return View{}, apierr.Conflict("SPEC_RUN_RUNNING", "The agents are still writing", nil)
	}
	features, err := s.store.ListSpecRunFeatures(ctx, runID)
	if err != nil {
		return View{}, err
	}
	var kept []specs.RunSpec
	for _, f := range features {
		if f.State == featureWritten && slices.Contains(featureIDs, f.FeatureID) {
			kept = append(kept, specs.RunSpec{FeatureID: f.FeatureID, RelPath: f.RelPath, Content: f.Content, BaseHash: f.BaseHash})
		}
	}
	if len(kept) == 0 || len(kept) != len(featureIDs) {
		return View{}, apierr.Invalid("SPEC_RUN_KEEP_INVALID", "Choose at least one of the written features", nil)
	}
	summary := "Written from the code"
	if rec.Kind == KindReadable {
		summary = "Short version added"
	}
	if err := s.specs.SaveRun(ctx, projectID, kept, summary, secret); err != nil {
		return View{}, err
	}
	return s.close(ctx, rec, StateKept)
}

// Discard drops everything a run wrote.
func (s *Service) Discard(ctx context.Context, projectID, runID, secret string) (View, error) {
	rec, err := s.own(ctx, projectID, runID)
	if err != nil {
		return View{}, err
	}
	if !s.specs.VerifyApprovalSecret(secret) {
		return View{}, apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can discard a run", nil)
	}
	if rec.State == StateRunning {
		if _, err := s.Stop(ctx, projectID, runID); err != nil {
			return View{}, err
		}
	}
	features, err := s.store.ListSpecRunFeatures(ctx, runID)
	if err != nil {
		return View{}, err
	}
	if rec.Kind == KindWrite && len(features) > 0 {
		last, _ := specs.ParseFeatureID(features[len(features)-1].FeatureID)
		if err := s.specs.ReleaseFeatures(ctx, projectID, rec.BaseFeatureNum, last); err != nil {
			return View{}, err
		}
	}
	return s.close(ctx, rec, StateDiscarded)
}

func (s *Service) close(ctx context.Context, rec store.SpecRun, state string) (View, error) {
	agents, err := s.store.ListSpecRunAgents(ctx, rec.ID)
	if err != nil {
		return View{}, err
	}
	if err := s.store.SetSpecRunState(ctx, rec.ID, state, "", s.now()); err != nil {
		return View{}, err
	}
	// The first agent owns the checkout the others work in, so it goes last.
	ids := make([]domain.SessionID, 0, len(agents))
	for _, a := range slices.Backward(agents) {
		ids = append(ids, a.SessionID)
	}
	s.eachSession(ids, "end", s.sessions.End)
	s.wake(rec.ID)
	s.specs.Changed(string(rec.ProjectID))
	return s.viewByID(ctx, rec.ID)
}

// agentCall finds the running run of a session.
func (s *Service) agentCall(ctx context.Context, sessionID domain.SessionID) (*run, error) {
	a, ok, err := s.store.GetSpecRunAgent(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, apierr.New(apierr.KindForbidden, "SPEC_RUN_NONE", "This session is not writing specs. Propose a change with spec_propose instead.", nil)
	}
	r := s.running(a.RunID)
	if r == nil {
		return nil, apierr.Conflict("SPEC_RUN_OVER", stopText, nil)
	}
	return r, nil
}

func (r *run) call(ctx context.Context, sessionID domain.SessionID, fn func(*agent) (Answer, error)) (Answer, error) {
	var (
		answer Answer
		err    error
	)
	answered := r.do(ctx, func() {
		a := r.agent(sessionID)
		if a == nil || a.State == agentLost {
			err = apierr.Conflict("SPEC_RUN_OVER", stopText, nil)
			return
		}
		answer, err = fn(a)
	})
	if !answered && err == nil {
		err = apierr.Conflict("SPEC_RUN_OVER", stopText, nil)
	}
	return answer, err
}

// Outline takes the list of features from the first agent and gives it its first one.
func (s *Service) Outline(ctx context.Context, sessionID domain.SessionID, list []OutlineFeature) (Answer, error) {
	r, err := s.agentCall(ctx, sessionID)
	if err != nil {
		return Answer{}, err
	}
	bg := s.background()
	return r.call(ctx, sessionID, func(a *agent) (Answer, error) { return r.outline(bg, a, list) })
}

// Write takes the exact rules of a feature and gives the agent its next one.
func (s *Service) Write(ctx context.Context, sessionID domain.SessionID, in WriteInput) (Answer, error) {
	r, err := s.agentCall(ctx, sessionID)
	if err != nil {
		return Answer{}, err
	}
	short, found := s.messageAbout(ctx, sessionID, strings.TrimSpace(in.FeatureID))
	bg := s.background()
	return r.call(ctx, sessionID, func(a *agent) (Answer, error) { return r.written(bg, a, in, short, found) })
}

// messageAbout reads the agent's newest message about a feature. The tool call can overtake the end of the
// message, so it waits a little for it.
func (s *Service) messageAbout(ctx context.Context, sessionID domain.SessionID, featureID string) (short specs.ShortVersion, found bool) {
	const tries = 8
	for i := range tries {
		sess, ok, err := s.store.GetSpecRunSession(ctx, sessionID)
		if err != nil || !ok {
			return specs.ShortVersion{}, false
		}
		messages, err := s.store.ListSpecRunMessages(ctx, sess.ConversationID)
		if err != nil {
			return specs.ShortVersion{}, false
		}
		before := ruleCount(short)
		for _, m := range messages {
			if short, found = readShort(m, featureID); found {
				break
			}
		}
		if found && ruleCount(short) == before {
			return short, true
		}
		if i < tries-1 {
			select {
			case <-ctx.Done():
				return short, found
			case <-time.After(s.checkEvery / 4):
			}
		}
	}
	return short, found
}

func (s *Service) existing(ctx context.Context, projectID domain.ProjectID) []string {
	list, err := s.specs.CurrentSpecs(ctx, string(projectID))
	if err != nil {
		return nil
	}
	return existingFeatures(list)
}

func (s *Service) usage(ctx context.Context, projectID domain.ProjectID, ids []domain.SessionID) (tokens int64, cost float64, known bool) {
	byID := map[domain.SessionID]domain.CompactSessionUsage{}
	if s.usageOf != nil {
		if list, err := s.usageOf(ctx, projectID); err == nil {
			for _, u := range list {
				byID[u.SessionID] = u
			}
		}
	}
	for _, id := range ids {
		sess, ok, err := s.store.GetSpecRunSession(ctx, id)
		if err != nil || !ok {
			continue
		}
		used := sess.Tokens
		if u := byID[id]; u.ProcessedTokens != nil {
			used = max(used, *u.ProcessedTokens)
		}
		tokens += used
		if sess.Cost != nil {
			cost, known = cost+*sess.Cost, true
		} else if u := byID[id].EstimatedCost; u != nil {
			cost, known = cost+dollars(*u), true
		}
	}
	return tokens, cost, known
}

// filesInside keeps the paths that are real files of the checkout, relative to it and without repeats.
func (s *Service) filesInside(root string, paths []string) []string {
	var out []string
	for _, p := range paths {
		p = strings.Trim(strings.TrimSpace(p), "`")
		if at := strings.LastIndexByte(p, ':'); at > 1 {
			p = p[:at]
		}
		if root == "" {
			if p != "" && !filepath.IsAbs(p) && !slices.Contains(out, p) {
				out = append(out, p)
			}
			continue
		}
		rel, ok := inside(root, "", p)
		if !ok || slices.Contains(out, rel) {
			continue
		}
		if info, err := os.Stat(filepath.Join(root, filepath.FromSlash(rel))); err == nil && info.Mode().IsRegular() {
			out = append(out, rel)
		}
	}
	return out
}

func newRunID() string {
	var raw [8]byte
	_, _ = rand.Read(raw[:])
	return "srun-" + hex.EncodeToString(raw[:])
}
