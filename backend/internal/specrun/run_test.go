package specrun

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

const testSecret = "spec-secret"

// openStore opens one database for all tests, because creating it is what takes long.
var openStore = sync.OnceValues(func() (*sqlite.Store, error) {
	dir, err := os.MkdirTemp("", "specrun")
	if err != nil {
		return nil, err
	}
	return sqlite.Open(dir)
})

// writers is a fake host for agents. Each has a real session, conversation and turn in the store.
type writers struct {
	t       *testing.T
	st      *sqlite.Store
	project string
	root    string

	mu      sync.Mutex
	started []WriterStart
	ids     []domain.SessionID
	turns   map[domain.SessionID]int
	told    map[domain.SessionID][]string
	ended   []domain.SessionID
}

func (w *writers) Start(ctx context.Context, in WriterStart) (domain.SessionID, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	now := time.Now().UTC()
	rec, err := w.st.CreateSession(ctx, domain.SessionRecord{
		ProjectID: domain.ProjectID(w.project), Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode, Mode: domain.SessionModeChat, DisplayName: in.Name,
		Metadata: domain.SessionMetadata{WorkspacePath: w.root, ControllerGeneration: "gen"}, Activity: domain.Activity{State: domain.ActivityActive, LastActivityAt: now}, CreatedAt: now, UpdatedAt: now,
	})
	if err != nil {
		return "", err
	}
	if _, err := w.st.CreateConversation(ctx, "conv-"+string(rec.ID), domain.ConversationScopeSession, domain.ProjectID(w.project), rec.ID, now); err != nil {
		return "", err
	}
	w.started = append(w.started, in)
	w.ids = append(w.ids, rec.ID)
	return rec.ID, w.turn(ctx, rec.ID)
}

func (w *writers) turn(ctx context.Context, id domain.SessionID) error {
	w.turns[id]++
	turn := fmt.Sprintf("%s-t%d", id, w.turns[id])
	now := time.Now().UTC()
	conv := "conv-" + string(id)
	if _, err := w.st.AppendUserMessage(ctx, conv, id, "gen", domain.ConversationMessage{ID: "m-" + turn, Role: domain.MessageRoleUser, Origin: domain.MessageOriginAutomation, Text: "go"}, turn, now); err != nil {
		return err
	}
	return w.st.BindTurnToProvider(ctx, turn, "p-"+turn, now)
}

func (w *writers) endTurn(id domain.SessionID, state domain.TurnState, message string) {
	w.mu.Lock()
	turn := fmt.Sprintf("p-%s-t%d", id, w.turns[id])
	w.mu.Unlock()
	require.NoError(w.t, w.st.SettleTurn(context.Background(), "conv-"+string(id), turn, state, message, time.Now().UTC()))
}

func (w *writers) Tell(ctx context.Context, id domain.SessionID, text string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.told[id] = append(w.told[id], text)
	return w.turn(ctx, id)
}

func (w *writers) Interrupt(context.Context, domain.SessionID) error { return nil }

func (w *writers) End(_ context.Context, id domain.SessionID) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.ended = append(w.ended, id)
	return nil
}

func (w *writers) list() []domain.SessionID {
	w.mu.Lock()
	defer w.mu.Unlock()
	return slices.Clone(w.ids)
}

func (w *writers) heard(id domain.SessionID) []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return slices.Clone(w.told[id])
}

type bench struct {
	t       *testing.T
	st      *sqlite.Store
	project string
	specs   *specs.Service
	runs    *Service
	writers *writers
	chat    *ChatStore
	cancel  context.CancelFunc
}

var items atomic.Int64

func newBench(t *testing.T, files int) *bench {
	t.Helper()
	st, err := openStore()
	require.NoError(t, err)
	root := t.TempDir()
	project := strings.ToLower(t.Name())
	for _, f := range []string{"lib/a.dart", "lib/b.dart", "test/a_test.dart"} {
		require.NoError(t, os.MkdirAll(filepath.Dir(filepath.Join(root, f)), 0o755))
		require.NoError(t, os.WriteFile(filepath.Join(root, f), []byte("class "+f+" {}\n"), 0o600))
	}
	require.NoError(t, st.UpsertProject(context.Background(), domain.ProjectRecord{ID: project, Path: root, RegisteredAt: time.Now().UTC()}))
	b := &bench{t: t, st: st, project: project, specs: specs.NewService(st, specs.WithApprovalSecret(testSecret)), writers: &writers{t: t, st: st, project: project, root: root, turns: map[domain.SessionID]int{}, told: map[domain.SessionID][]string{}}}
	b.boot(files)
	return b
}

// boot starts the run service, as a daemon start does.
func (b *bench) boot(files int) {
	if b.cancel != nil {
		b.cancel()
	}
	b.runs = New(Options{
		Store: b.st, Specs: b.specs, Sessions: b.writers, CheckEvery: 10 * time.Millisecond,
		Harness: func(context.Context, domain.ProjectRecord, domain.AgentHarness) (domain.AgentHarness, error) {
			return domain.HarnessClaudeCode, nil
		},
		CountFiles: func(context.Context, string) (int, error) { return files, nil },
	})
	b.chat = WrapChatStore(planviz.WrapChatStore(b.st, nil, nil), b.runs)
	ctx, cancel := context.WithCancel(context.Background())
	b.cancel = cancel
	b.t.Cleanup(cancel)
	require.NoError(b.t, b.runs.Resume(ctx))
}

func (b *bench) until(what string, ok func() bool) {
	b.t.Helper()
	require.Eventually(b.t, ok, 10*time.Second, 5*time.Millisecond, what)
}

func (b *bench) start(in StartInput) View {
	b.t.Helper()
	v, err := b.runs.Start(context.Background(), b.project, in)
	require.NoError(b.t, err)
	return v
}

func (b *bench) state() string {
	v, err := b.runs.Current(context.Background(), b.project)
	require.NoError(b.t, err)
	if v == nil {
		return ""
	}
	return v.State
}

func (b *bench) writer(n int) domain.SessionID {
	b.t.Helper()
	b.until(fmt.Sprintf("agent %d joined", n+1), func() bool {
		v, err := b.runs.Current(context.Background(), b.project)
		return err == nil && v != nil && len(v.Agents) > n && b.listens(domain.SessionID(v.Agents[n].SessionID))
	})
	v, err := b.runs.Current(context.Background(), b.project)
	require.NoError(b.t, err)
	return domain.SessionID(v.Agents[n].SessionID)
}

func (b *bench) listens(id domain.SessionID) bool {
	b.runs.mu.Lock()
	defer b.runs.mu.Unlock()
	_, ok := b.runs.listeners["conv-"+string(id)]
	return ok
}

func (b *bench) turnOf(id domain.SessionID) string {
	b.writers.mu.Lock()
	defer b.writers.mu.Unlock()
	return fmt.Sprintf("p-%s-t%d", id, b.writers.turns[id])
}

func (b *bench) reads(id domain.SessionID, path string) {
	b.t.Helper()
	n := items.Add(1)
	raw, err := json.Marshal(map[string]any{"toolKind": "read", "locations": []any{map[string]any{"path": filepath.Join(b.writers.root, path)}}})
	require.NoError(b.t, err)
	item := fmt.Sprintf("item-%d", n)
	for _, status := range []domain.ActivityStatus{domain.ActivityStatusPending, domain.ActivityStatusRunning, domain.ActivityStatusCompleted} {
		require.NoError(b.t, b.chat.UpsertActivity(context.Background(), "conv-"+string(id), b.turnOf(id), domain.ConversationActivity{
			ID: item, Kind: domain.ActivityKindMCPTool, Status: status, Summary: "Read " + path, Detail: raw, ProviderItemID: item,
		}, time.Now().UTC()))
	}
}

func (b *bench) says(id domain.SessionID, text string, pieces int) {
	b.t.Helper()
	n := items.Add(1)
	item := fmt.Sprintf("item-%d", n)
	ctx, conv := context.Background(), "conv-"+string(id)
	size := (len(text) + pieces - 1) / pieces
	for at := 0; at < len(text); at += size {
		require.NoError(b.t, b.chat.AppendAssistantDelta(ctx, conv, item, b.turnOf(id), text[at:min(at+size, len(text))], "msg-"+item, time.Now().UTC()))
	}
	require.NoError(b.t, b.chat.SettleAssistantMessage(ctx, conv, item, b.turnOf(id), text, "msg-"+item, time.Now().UTC()))
}

func shortFor(id string) string {
	return id + "\nDoes " + id + ".\n\n## First: at the start\n- One of " + id + ".\n- Two of " + id + ".\n"
}

func exactRules() []specs.RuleInput {
	return []specs.RuleInput{
		{Text: "One, exactly.", Exceptions: []string{"On Sundays: nothing."}, Gap: "no undo", Files: []string{"lib/a.dart", "made/up.dart", "test/a_test.dart"}},
		{Text: "Two, exactly."},
	}
}

// works does everything an agent is told, until it is told that it is done.
func (b *bench) works(id domain.SessionID, text string) {
	for {
		feature := featureIn(text)
		b.reads(id, "lib/a.dart")
		b.says(id, shortFor(feature), 4)
		answer, err := b.runs.Write(context.Background(), id, WriteInput{FeatureID: feature, Rules: exactRules()})
		if err != nil || answer.Done {
			require.NoError(b.t, err)
			return
		}
		text = answer.Next
	}
}

func featureIn(text string) string {
	for _, word := range strings.Fields(text) {
		if _, ok := specs.ParseFeatureID(word); ok {
			return word
		}
	}
	return ""
}

func (b *bench) prompt(n int) string {
	b.writers.mu.Lock()
	defer b.writers.mu.Unlock()
	return b.writers.started[n].Prompt
}

func (b *bench) events(runID string) []map[string]any {
	b.t.Helper()
	list, _, err := b.runs.EventsAfter(context.Background(), runID, 0)
	require.NoError(b.t, err)
	out := make([]map[string]any, 0, len(list))
	for i, e := range list {
		require.EqualValues(b.t, i+1, e.Seq, "the log has no holes")
		var event map[string]any
		require.NoError(b.t, json.Unmarshal(e.Event, &event))
		out = append(out, event)
	}
	return out
}

func only(events []map[string]any, kind string) []map[string]any {
	return slices.DeleteFunc(slices.Clone(events), func(e map[string]any) bool { return e["type"] != kind })
}

func outlineOf(n int) []OutlineFeature {
	out := make([]OutlineFeature, 0, n)
	for i := range n {
		out = append(out, OutlineFeature{Title: fmt.Sprintf("Feature %d", i+1), Area: []string{"one", "two", "three"}[i%3], Files: []string{"lib/a.dart", "nope.dart"}})
	}
	return out
}

func TestAgentsShareTheFeaturesAndNothingIsSavedBeforeTheUserKeepsIt(t *testing.T) {
	ctx := context.Background()
	b := newBench(t, 1000)
	run := b.start(StartInput{})
	_, err := b.runs.Start(ctx, b.project, StartInput{})
	requireCode(t, err, "SPEC_RUN_OPEN")

	first := b.writer(0)
	b.reads(first, "lib/b.dart")
	answer, err := b.runs.Outline(ctx, first, append(outlineOf(9), OutlineFeature{Title: "feature 1", Area: "again"}))
	require.NoError(t, err)

	var wg sync.WaitGroup
	work := func(id domain.SessionID, text string) {
		wg.Add(1)
		go func() { defer wg.Done(); b.works(id, text) }()
	}
	third := b.writer(2)
	second := b.writer(1)
	require.Equal(t, first, b.writers.started[1].Join)
	work(first, answer.Next)
	work(second, b.prompt(slices.Index(b.writers.list(), second)))
	work(third, b.prompt(slices.Index(b.writers.list(), third)))
	wg.Wait()
	b.until("the run is finished", func() bool { return b.state() == StateFinished })
	require.Len(t, b.writers.list(), 3)

	events := b.events(run.ID)
	require.Len(t, only(events, "featureFound"), 9)
	require.Equal(t, []any{"class lib/b.dart {}"}, only(events, "fileRead")[1]["lines"], "opened first, then shown")
	written := only(events, "featureWritten")
	require.Len(t, written, 9)
	text := map[string]string{}
	for _, e := range events {
		switch e["type"] {
		case "writingStarted":
			text[e["featureId"].(string)] = ""
			require.Contains(t, e["sources"], "lib/a.dart")
			require.NotContains(t, e["sources"], "nope.dart")
		case "textWritten":
			text[e["featureId"].(string)] += e["text"].(string)
		}
	}
	for _, e := range written {
		id := e["featureId"].(string)
		require.Equal(t, "Does "+id+".\nOne of "+id+".\nTwo of "+id+".", text[id])
		require.EqualValues(t, 2, e["rules"])
	}

	tree, err := b.specs.GetTree(ctx, b.project)
	require.NoError(t, err)
	require.Empty(t, tree.Features)
	_, err = b.runs.Keep(ctx, b.project, run.ID, []string{"F-1"}, "wrong")
	requireCode(t, err, "SPEC_USER_ONLY")
	_, err = b.runs.Keep(ctx, b.project, run.ID, []string{"F-1", "F-77"}, testSecret)
	requireCode(t, err, "SPEC_RUN_KEEP_INVALID")
	_, err = b.runs.Keep(ctx, b.project, run.ID, []string{"F-1", "F-9"}, testSecret)
	require.NoError(t, err)

	list, err := b.specs.CurrentSpecs(ctx, b.project)
	require.NoError(t, err)
	require.Len(t, list, 2)
	require.Equal(t, `---
id: F-1
title: Feature 1
status: shipped
---

## Summary

Does F-1.

## Outline

- First: at the start
  - R-1 One of F-1.
  - R-2 Two of F-1.

## Requirements

- R-1 One, exactly.
  - On Sundays: nothing.
  Known gap: no undo
  `+"`lib/a.dart`, `test/a_test.dart`"+`
- R-2 Two, exactly.
`, list[0].Content)
	require.Empty(t, b.state())
	require.Empty(t, b.events(run.ID))
	b.until("the sessions are ended", func() bool {
		b.writers.mu.Lock()
		defer b.writers.mu.Unlock()
		return len(b.writers.ended) == 3
	})
	require.Equal(t, first, b.writers.ended[2], "the owner of the checkout goes last")
}

func TestAnAgentThatStopsIsToldToGoOnAndThenReplaced(t *testing.T) {
	ctx := context.Background()
	b := newBench(t, 100)
	run := b.start(StartInput{Agents: 2})
	first := b.writer(0)

	b.writers.endTurn(first, domain.TurnStateCompleted, "")
	b.until("it is told to list the features", func() bool { return len(b.writers.heard(first)) == 1 })
	answer, err := b.runs.Outline(ctx, first, outlineOf(4))
	require.NoError(t, err)
	second := b.writer(1)
	lost := featureIn(b.prompt(1))
	b.says(second, shortFor(lost)[:12], 1)
	for n := range maxNudges {
		b.writers.endTurn(second, domain.TurnStateCompleted, "")
		b.until("it is told to go on", func() bool { return len(b.writers.heard(second)) == n+1 })
		require.Contains(t, b.writers.heard(second)[n], lost)
	}
	b.writers.endTurn(second, domain.TurnStateCompleted, "")
	b.until("it counts as lost", func() bool { return len(only(b.events(run.ID), "agentLost")) == 1 })

	b.works(first, answer.Next)
	b.until("someone wrote the rest", func() bool {
		if b.state() == StateFinished {
			return true
		}
		if ids := b.writers.list(); len(ids) > 2 && b.listens(ids[2]) && len(b.writers.heard(ids[2])) == 0 {
			b.writers.Tell(ctx, ids[2], "seen")
			b.works(ids[2], b.prompt(2))
		}
		return false
	})
	require.Len(t, only(b.events(run.ID), "featureWritten"), 4)
}

func TestARunSurvivesARestartAndAStop(t *testing.T) {
	ctx := context.Background()
	b := newBench(t, 10)
	run := b.start(StartInput{})
	first := b.writer(0)
	answer, err := b.runs.Outline(ctx, first, outlineOf(3))
	require.NoError(t, err)
	require.Equal(t, "F-1", featureIn(answer.Next))
	b.says(first, "F-1\nHalf a", 2)
	b.until("the start of the text is saved", func() bool { return len(only(b.events(run.ID), "textWritten")) > 0 })

	b.boot(10)
	b.writers.endTurn(first, domain.TurnStateInterrupted, "the app closed")
	b.until("it is told to go on", func() bool { return len(b.writers.heard(first)) == 1 })
	require.Contains(t, b.writers.heard(first)[0], "F-1")
	b.says(first, shortFor("F-1"), 3)
	answer, err = b.runs.Write(ctx, first, WriteInput{FeatureID: "F-1", Rules: exactRules()})
	require.NoError(t, err)
	require.Equal(t, "F-2", featureIn(answer.Next))

	_, err = b.runs.Stop(ctx, b.project, run.ID)
	require.NoError(t, err)
	require.Equal(t, StateStopped, b.state())
	_, err = b.runs.Write(ctx, first, WriteInput{FeatureID: "F-2", Rules: exactRules()})
	requireCode(t, err, "SPEC_RUN_OVER")
	b.writers.endTurn(first, domain.TurnStateInterrupted, "")

	v, err := b.runs.Continue(ctx, b.project, run.ID)
	require.NoError(t, err)
	require.Equal(t, StateRunning, v.State)
	b.until("it gets the next feature", func() bool { return len(b.writers.heard(first)) == 2 })
	b.works(first, b.writers.heard(first)[1])
	b.until("the run is finished", func() bool { return b.state() == StateFinished })
	require.Len(t, only(b.events(run.ID), "featureWritten"), 3)
	require.Len(t, b.writers.list(), 1)

	_, err = b.runs.Discard(ctx, b.project, run.ID, testSecret)
	require.NoError(t, err)
	highest, err := b.specs.HighestFeature(ctx, b.project)
	require.NoError(t, err)
	require.Zero(t, highest, "ids nobody used are free again")
}

func TestAUsageLimitIsWaitedOutAndACrashEndsTheRun(t *testing.T) {
	b := newBench(t, 10)
	run := b.start(StartInput{})
	first := b.writer(0)
	b.writers.endTurn(first, domain.TurnStateFailed, "You've hit your session limit · resets 2026-12-31T10:00:00Z")
	b.until("the wait is shown", func() bool { return len(only(b.events(run.ID), "agentWaiting")) == 1 })
	require.Equal(t, "limit", only(b.events(run.ID), "agentWaiting")[0]["reason"])
	require.NoError(t, b.writers.Tell(context.Background(), first, "the limit is over"))
	b.until("it goes on", func() bool { return len(only(b.events(run.ID), "agentResumed")) == 1 })

	rec, _, err := b.st.GetSession(context.Background(), first)
	require.NoError(t, err)
	rec.IsTerminated = true
	require.NoError(t, b.st.UpdateSession(context.Background(), rec))
	b.until("the run has failed", func() bool { return b.state() == StateFailed })
	last := b.events(run.ID)
	require.Equal(t, "failed", last[len(last)-1]["type"])
	require.NotEmpty(t, last[len(last)-1]["message"])
}

func TestAShortVersionLeavesTheRulesWordForWord(t *testing.T) {
	ctx := context.Background()
	b := newBench(t, 10)
	const text = "---\nid: F-1\ntitle: Old\nstatus: shipped\n---\n\n## Requirements\n- R-1 A  long rule. `lib/a.dart`\n- R-2 Another.\n"
	_, err := b.specs.CreateFeature(ctx, b.project, specs.CreateSpecInput{Area: "one", Raw: text}, testSecret)
	require.NoError(t, err)

	run := b.start(StartInput{Kind: KindReadable})
	first := b.writer(0)
	require.Contains(t, b.prompt(0), "A  long rule.")
	b.says(first, "F-1\nIt is old.\n\n- R-2 The other one.\n", 2)
	_, err = b.runs.Write(ctx, first, WriteInput{FeatureID: "F-1"})
	requireCode(t, err, "SPEC_RUN_RULES")
	b.says(first, "F-1\nIt is old.\n\n- R-2 The other one.\n- R-1 The long one.\n", 2)
	answer, err := b.runs.Write(ctx, first, WriteInput{FeatureID: "F-1"})
	require.NoError(t, err)
	require.True(t, answer.Done)
	b.until("the run is finished", func() bool { return b.state() == StateFinished })
	_, err = b.runs.Keep(ctx, b.project, run.ID, []string{"F-1"}, testSecret)
	require.NoError(t, err)
	list, err := b.specs.CurrentSpecs(ctx, b.project)
	require.NoError(t, err)
	require.Equal(t, strings.Replace(text, "## Requirements", "## Summary\n\nIt is old.\n\n## Outline\n\n- R-2 The other one.\n- R-1 The long one.\n\n## Requirements", 1), list[0].Content)
}

// The app replays this file in spec-run-contract.test.ts. UPDATE_GOLDEN=1 writes it anew.
func TestEventsAreTheOnesTheAppReads(t *testing.T) {
	ctx := context.Background()
	b := newBench(t, 10)
	run := b.start(StartInput{})
	first := b.writer(0)
	b.reads(first, "lib/a.dart")
	b.reads(first, ".env")
	_, err := b.runs.Outline(ctx, first, outlineOf(2))
	require.NoError(t, err)
	b.says(first, shortFor("F-1"), 1)
	_, err = b.runs.Write(ctx, first, WriteInput{FeatureID: "F-1", Rules: exactRules()})
	require.NoError(t, err)
	b.writers.endTurn(first, domain.TurnStateFailed, "You've hit your session limit")
	b.until("the wait is shown", func() bool { return len(only(b.events(run.ID), "agentWaiting")) == 1 })
	require.NoError(t, b.writers.Tell(ctx, first, "again"))
	b.until("it goes on", func() bool { return len(only(b.events(run.ID), "agentResumed")) == 1 })
	_, err = b.runs.Stop(ctx, b.project, run.ID)
	require.NoError(t, err)
	b.writers.endTurn(first, domain.TurnStateInterrupted, "")
	_, err = b.runs.Continue(ctx, b.project, run.ID)
	require.NoError(t, err)
	b.until("it gets the next feature", func() bool { return len(b.writers.heard(first)) == 2 && b.listens(first) })
	cost := 0.02
	require.NoError(t, b.st.RecordUsage(ctx, "conv-"+string(first), domain.ConversationUsage{TotalTokens: 1200, Cost: &cost}))
	b.reads(first, "lib/b.dart")
	b.says(first, shortFor("F-2"), 1)
	_, err = b.runs.Write(ctx, first, WriteInput{FeatureID: "F-2", Rules: exactRules()})
	require.NoError(t, err)

	var got []map[string]any
	for _, e := range b.events(run.ID) {
		if e["agentId"] == string(first) {
			e["agentId"] = "writer"
		}
		if last := len(got) - 1; e["type"] == "textWritten" && got[last]["type"] == "textWritten" {
			got[last]["text"] = got[last]["text"].(string) + e["text"].(string)
			continue
		}
		e["at"] = float64(1000 * (len(got) + 1))
		got = append(got, e)
	}
	raw, err := json.MarshalIndent(got, "", "\t")
	require.NoError(t, err)
	path := filepath.Join("testdata", "run_events.json")
	if os.Getenv("UPDATE_GOLDEN") == "1" {
		require.NoError(t, os.WriteFile(path, append(raw, '\n'), 0o600))
	}
	want, err := os.ReadFile(path)
	require.NoError(t, err)
	require.JSONEq(t, string(want), string(raw))
}

func requireCode(t *testing.T, err error, code string) {
	t.Helper()
	var apiErr *apierr.Error
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, code, apiErr.Code)
}
