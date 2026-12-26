// Fork addition (Specs): SQLite persistence for runs in which agents write a project's specs.
package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// ErrSpecRunOpen means the project already has a run that was neither kept nor discarded.
var ErrSpecRunOpen = errors.New("store: the project already has an open spec run")

// SpecRun is one run of agents writing specs.
type SpecRun struct {
	ID             string
	ProjectID      domain.ProjectID
	Kind           string
	State          string
	Harness        domain.AgentHarness
	MaxAgents      int
	FilesFound     int
	BaseFeatureNum int
	Error          string
	CreatedAt      time.Time
}

// SpecRunAgent is a session that works for a run.
type SpecRunAgent struct {
	SessionID domain.SessionID
	RunID     string
	Name      string
	Position  int
	State     string
}

// SpecRunFeature is one feature of a run and, once written, its full spec text.
type SpecRunFeature struct {
	FeatureID string
	Position  int
	Title     string
	Area      string
	RelPath   string
	Hints     []string
	State     string
	SessionID domain.SessionID
	Losses    int
	Rules     int
	Content   string
	BaseHash  string
}

// SpecRunEvent is one entry of a run's log. Event is the JSON the app reads.
type SpecRunEvent struct {
	Seq   int64           `json:"seq"`
	Event json.RawMessage `json:"event"`
}

// SpecRunSession is what a run needs to know about one of its sessions.
type SpecRunSession struct {
	Terminated     bool
	Activity       domain.ActivityState
	ProvisionState string
	ProvisionError string
	WorkspacePath  string
	ConversationID string
	Tokens         int64
	Cost           *float64
}

// SpecRunTurn is the newest turn of a run's session.
type SpecRunTurn struct {
	ID         string
	State      domain.TurnState
	Error      string
	Failure    string
	ResetsAt   time.Time
	AutoResume bool
}

// InsertSpecRun saves a new running run with its features and the start of its log.
func (s *Store) InsertSpecRun(ctx context.Context, run SpecRun, features []SpecRunFeature, events []SpecRunEvent) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "start spec run", func(q *gen.Queries) error {
		if _, err := q.GetOpenSpecRun(ctx, string(run.ProjectID)); err == nil {
			return ErrSpecRunOpen
		} else if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err := q.InsertSpecRun(ctx, gen.InsertSpecRunParams{
			ID: run.ID, ProjectID: string(run.ProjectID), Kind: run.Kind, Harness: string(run.Harness),
			MaxAgents: int64(run.MaxAgents), FilesFound: int64(run.FilesFound), BaseFeatureNum: int64(run.BaseFeatureNum),
			CreatedAt: formatCrewTime(run.CreatedAt), UpdatedAt: formatCrewTime(run.CreatedAt),
		}); err != nil {
			return err
		}
		return saveSpecRunProgress(ctx, q, run.ID, features, events)
	})
}

// SaveSpecRunProgress saves changed features and new log entries together.
func (s *Store) SaveSpecRunProgress(ctx context.Context, runID string, features []SpecRunFeature, events []SpecRunEvent) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "save spec run progress", func(q *gen.Queries) error {
		return saveSpecRunProgress(ctx, q, runID, features, events)
	})
}

func saveSpecRunProgress(ctx context.Context, q *gen.Queries, runID string, features []SpecRunFeature, events []SpecRunEvent) error {
	for _, f := range features {
		hints, err := json.Marshal(append([]string{}, f.Hints...))
		if err != nil {
			return err
		}
		if err := q.UpsertSpecRunFeature(ctx, gen.UpsertSpecRunFeatureParams{
			RunID: runID, FeatureID: f.FeatureID, Position: int64(f.Position), Title: f.Title, Area: f.Area, RelPath: f.RelPath,
			HintsJson: string(hints), State: f.State, SessionID: string(f.SessionID), Losses: int64(f.Losses),
			Rules: int64(f.Rules), Content: f.Content, BaseHash: f.BaseHash,
		}); err != nil {
			return errors.Errorf("save %s of spec run: %w", f.FeatureID, err)
		}
	}
	for _, e := range events {
		if err := q.InsertSpecRunEvent(ctx, gen.InsertSpecRunEventParams{RunID: runID, Seq: e.Seq, EventJson: string(e.Event)}); err != nil {
			return errors.Errorf("save event %d of spec run: %w", e.Seq, err)
		}
	}
	return nil
}

// SetSpecRunState moves a run to another state. Once kept or discarded, its log and features are gone.
func (s *Store) SetSpecRunState(ctx context.Context, runID, state, message string, now time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "change spec run state", func(q *gen.Queries) error {
		if err := q.SetSpecRunState(ctx, gen.SetSpecRunStateParams{State: state, Error: message, UpdatedAt: formatCrewTime(now), ID: runID}); err != nil {
			return err
		}
		if state != "kept" && state != "discarded" {
			return nil
		}
		if err := q.DeleteSpecRunEvents(ctx, runID); err != nil {
			return err
		}
		return q.DeleteSpecRunFeatures(ctx, runID)
	})
}

// GetSpecRun returns one run.
func (s *Store) GetSpecRun(ctx context.Context, runID string) (SpecRun, bool, error) {
	return specRunRow(s.qr.GetSpecRun(ctx, runID))
}

// GetOpenSpecRun returns the project's run that was neither kept nor discarded.
func (s *Store) GetOpenSpecRun(ctx context.Context, projectID domain.ProjectID) (SpecRun, bool, error) {
	return specRunRow(s.qr.GetOpenSpecRun(ctx, string(projectID)))
}

func specRunRow(row gen.SpecRun, err error) (SpecRun, bool, error) {
	if errors.Is(err, sql.ErrNoRows) {
		return SpecRun{}, false, nil
	}
	if err != nil {
		return SpecRun{}, false, errors.Errorf("get spec run: %w", err)
	}
	return specRunFromGen(row), true, nil
}

// ListRunningSpecRuns returns every run whose agents should be working.
func (s *Store) ListRunningSpecRuns(ctx context.Context) ([]SpecRun, error) {
	rows, err := s.qr.ListRunningSpecRuns(ctx)
	if err != nil {
		return nil, errors.Errorf("list running spec runs: %w", err)
	}
	out := make([]SpecRun, 0, len(rows))
	for _, r := range rows {
		out = append(out, specRunFromGen(r))
	}
	return out, nil
}

func specRunFromGen(r gen.SpecRun) SpecRun {
	return SpecRun{
		ID: r.ID, ProjectID: domain.ProjectID(r.ProjectID), Kind: r.Kind, State: r.State, Harness: domain.AgentHarness(r.Harness),
		MaxAgents: int(r.MaxAgents), FilesFound: int(r.FilesFound), BaseFeatureNum: int(r.BaseFeatureNum), Error: r.Error,
		CreatedAt: parseCrewTime(r.CreatedAt),
	}
}

// AddSpecRunAgent records that a session works for a run.
func (s *Store) AddSpecRunAgent(ctx context.Context, a SpecRunAgent) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.InsertSpecRunAgent(ctx, gen.InsertSpecRunAgentParams{SessionID: string(a.SessionID), RunID: a.RunID, Name: a.Name, Position: int64(a.Position)})
}

// SetSpecRunAgentState saves whether an agent of a run works, is done, or was lost.
func (s *Store) SetSpecRunAgentState(ctx context.Context, sessionID domain.SessionID, state string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.SetSpecRunAgentState(ctx, gen.SetSpecRunAgentStateParams{State: state, SessionID: string(sessionID)})
}

// ListSpecRunAgents returns the agents of a run in the order they joined.
func (s *Store) ListSpecRunAgents(ctx context.Context, runID string) ([]SpecRunAgent, error) {
	rows, err := s.qr.ListSpecRunAgents(ctx, runID)
	if err != nil {
		return nil, errors.Errorf("list agents of spec run: %w", err)
	}
	out := make([]SpecRunAgent, 0, len(rows))
	for _, r := range rows {
		out = append(out, specRunAgentFromGen(r))
	}
	return out, nil
}

// GetSpecRunAgent returns the run a session works for.
func (s *Store) GetSpecRunAgent(ctx context.Context, sessionID domain.SessionID) (SpecRunAgent, bool, error) {
	row, err := s.qr.GetSpecRunAgent(ctx, string(sessionID))
	if errors.Is(err, sql.ErrNoRows) {
		return SpecRunAgent{}, false, nil
	}
	if err != nil {
		return SpecRunAgent{}, false, errors.Errorf("get spec run agent: %w", err)
	}
	return specRunAgentFromGen(row), true, nil
}

// WritesSpecs reports whether a session works, or worked, for a run.
func (s *Store) WritesSpecs(ctx context.Context, sessionID domain.SessionID) (bool, error) {
	_, found, err := s.GetSpecRunAgent(ctx, sessionID)
	return found, err
}

func specRunAgentFromGen(r gen.SpecRunAgent) SpecRunAgent {
	return SpecRunAgent{SessionID: domain.SessionID(r.SessionID), RunID: r.RunID, Name: r.Name, Position: int(r.Position), State: r.State}
}

// ListSpecRunFeatures returns the features of a run in the order they were found.
func (s *Store) ListSpecRunFeatures(ctx context.Context, runID string) ([]SpecRunFeature, error) {
	rows, err := s.qr.ListSpecRunFeatures(ctx, runID)
	if err != nil {
		return nil, errors.Errorf("list features of spec run: %w", err)
	}
	out := make([]SpecRunFeature, 0, len(rows))
	for _, r := range rows {
		var hints []string
		if err := json.Unmarshal([]byte(r.HintsJson), &hints); err != nil {
			return nil, errors.Errorf("decode files of %s: %w", r.FeatureID, err)
		}
		out = append(out, SpecRunFeature{
			FeatureID: r.FeatureID, Position: int(r.Position), Title: r.Title, Area: r.Area, RelPath: r.RelPath, Hints: hints,
			State: r.State, SessionID: domain.SessionID(r.SessionID), Losses: int(r.Losses), Rules: int(r.Rules), Content: r.Content, BaseHash: r.BaseHash,
		})
	}
	return out, nil
}

// ListSpecRunProgress returns the features of a run with only what their list shows: no files and no text.
func (s *Store) ListSpecRunProgress(ctx context.Context, runID string) ([]SpecRunFeature, error) {
	rows, err := s.qr.ListSpecRunProgress(ctx, runID)
	if err != nil {
		return nil, errors.Errorf("list progress of spec run: %w", err)
	}
	out := make([]SpecRunFeature, 0, len(rows))
	for _, r := range rows {
		out = append(out, SpecRunFeature{FeatureID: r.FeatureID, Title: r.Title, Area: r.Area, State: r.State, Rules: int(r.Rules)})
	}
	return out, nil
}

// ListSpecRunFilesRead returns the files the agents of a run have read.
func (s *Store) ListSpecRunFilesRead(ctx context.Context, runID string) ([]string, error) {
	return s.qr.ListSpecRunFilesRead(ctx, runID)
}

// ListSpecRunEvents returns the log of a run after seq.
func (s *Store) ListSpecRunEvents(ctx context.Context, runID string, after int64) ([]SpecRunEvent, error) {
	rows, err := s.qr.ListSpecRunEvents(ctx, gen.ListSpecRunEventsParams{RunID: runID, Seq: after})
	if err != nil {
		return nil, errors.Errorf("list events of spec run: %w", err)
	}
	out := make([]SpecRunEvent, 0, len(rows))
	for _, r := range rows {
		out = append(out, SpecRunEvent{Seq: r.Seq, Event: json.RawMessage(r.EventJson)})
	}
	return out, nil
}

// LatestSpecRunEvent returns the number of the newest entry in a run's log.
func (s *Store) LatestSpecRunEvent(ctx context.Context, runID string) (int64, error) {
	return s.qr.LatestSpecRunEvent(ctx, runID)
}

// ReleaseSpecFeatureIDs gives back ids a run reserved, unless something used a later one since.
func (s *Store) ReleaseSpecFeatureIDs(ctx context.Context, projectID domain.ProjectID, base, reserved int) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.ReleaseSpecFeatureIDs(ctx, gen.ReleaseSpecFeatureIDsParams{Base: int64(base), ProjectID: string(projectID), Reserved: int64(reserved)})
}

// GetSpecRunSession returns how a session of a run is doing.
func (s *Store) GetSpecRunSession(ctx context.Context, sessionID domain.SessionID) (SpecRunSession, bool, error) {
	r, err := s.qr.SpecRunSessionState(ctx, sessionID)
	if errors.Is(err, sql.ErrNoRows) {
		return SpecRunSession{}, false, nil
	}
	if err != nil {
		return SpecRunSession{}, false, errors.Errorf("get session of spec run: %w", err)
	}
	out := SpecRunSession{
		Terminated: r.IsTerminated, Activity: r.ActivityState, ProvisionState: string(r.ProvisionState), ProvisionError: r.ProvisionError,
		WorkspacePath: r.WorkspacePath, ConversationID: r.ConversationID, Tokens: r.Tokens,
	}
	if r.Cost.Valid {
		out.Cost = &r.Cost.Float64
	}
	return out, true, nil
}

// GetSpecRunTurn returns the newest turn of a conversation.
func (s *Store) GetSpecRunTurn(ctx context.Context, conversationID string) (SpecRunTurn, bool, error) {
	r, err := s.qr.SpecRunLatestTurn(ctx, conversationID)
	if errors.Is(err, sql.ErrNoRows) {
		return SpecRunTurn{}, false, nil
	}
	if err != nil {
		return SpecRunTurn{}, false, errors.Errorf("get turn of spec run: %w", err)
	}
	return SpecRunTurn{
		ID: r.ID, State: r.State, Error: strings.TrimSpace(r.ErrorMessage), Failure: r.FailureCode,
		ResetsAt: r.UsageLimitResetsAt.Time, AutoResume: r.UsageLimitAutoResume != 0,
	}, true, nil
}

// ListSpecRunMessages returns the newest messages an agent wrote, newest first.
func (s *Store) ListSpecRunMessages(ctx context.Context, conversationID string) ([]string, error) {
	return s.qr.ListSpecRunMessages(ctx, conversationID)
}
