package cli

// Fork addition (Crew): CLI tests for jobs, room, tasks, PM records, and the
// deliberate absence of `ao crew job approve` (desktop app-only).

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/config"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

type cliCrewSpawns struct {
	store *sqlite.Store
	next  int
}

func (a *cliCrewSpawns) Spawn(ctx context.Context, cfg ports.SpawnConfig) (domain.Session, int, int, error) {
	a.next++
	id := domain.SessionID(fmt.Sprintf("%s-%d", cfg.ProjectID, a.next))
	rec := domain.SessionRecord{
		ID: id, ProjectID: cfg.ProjectID, Kind: cfg.Kind, Harness: domain.HarnessClaudeCode,
		Mode: domain.SessionModeChat, Activity: domain.Activity{State: domain.ActivityIdle, LastActivityAt: time.Now().UTC()},
		CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
	}
	if _, err := a.store.CreateSession(ctx, rec); err != nil {
		return domain.Session{}, 0, 0, err
	}
	if cfg.CrewMemberID != "" {
		_ = a.store.RecordCrewJobSeat(ctx, id, cfg.CrewMemberID, cfg.CrewJobID)
	}
	return domain.Session{SessionRecord: rec}, 0, 0, nil
}

func startCrewJobsTestDaemon(t *testing.T) (*crewsvc.Service, *cliCrewSpawns, string) {
	t.Helper()
	store, projDir := crewtest.NewStore(t)
	spawns := &cliCrewSpawns{store: store}
	svc := crewsvc.New(store, spawns,
		crewsvc.WithApprovalSecret("desktop-only-secret"),
	)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := httptest.NewServer(httpd.NewRouterWithControl(config.Config{}, log, nil, httpd.APIDeps{Crew: svc}, httpd.ControlDeps{}))
	t.Cleanup(srv.Close)
	cfg := setConfigEnv(t)
	t.Setenv("AO_SESSION_ID", "")
	writeRunFileFor(t, cfg, srv)
	return svc, spawns, projDir
}

func TestCrewJobCLI_StartPlanSayTaskDoneAndNoApproveCommand(t *testing.T) {
	svc, _, _ := startCrewJobsTestDaemon(t)

	// 1. `ao crew job approve` must not exist.
	out, err := runCrewCLI(t, "crew", "job", "approve", "job-1")
	if err == nil {
		t.Fatalf("expected `ao crew job approve` to fail as unknown command, got:\n%s", out)
	}

	// 2. Start a job via CLI.
	out, err = runCrewCLI(t, "crew", "job", "start", "Build settings page", "--project", "mer", "--json")
	if err != nil {
		t.Fatalf("job start: %v\n%s", err, out)
	}
	var job crewJobDTO
	if err := json.Unmarshal([]byte(out), &job); err != nil {
		t.Fatalf("unmarshal job: %v\n%s", err, out)
	}
	if job.Phase != "planning" || !strings.HasPrefix(job.Branch, "crew/") {
		t.Fatalf("job = %+v", job)
	}

	// 3. List jobs via CLI.
	out, err = runCrewCLI(t, "crew", "job", "ls", "--project", "mer")
	if err != nil {
		t.Fatalf("job ls: %v\n%s", err, out)
	}
	if !strings.Contains(out, job.ID) || !strings.Contains(out, "planning") {
		t.Fatalf("job ls = %s", out)
	}

	// 4. Captain submits plan using AO_SESSION_ID auto-resolution (no --job or --project).
	t.Setenv("AO_SESSION_ID", "mer-1")
	out, err = runCrewCLI(t, "crew", "plan", "--summary", "Ship it", "--step", "Build UI", "--seat", "builder", "--standby", "qa")
	if err != nil {
		t.Fatalf("crew plan: %v\n%s", err, out)
	}
	if !strings.Contains(out, "awaiting_approval") || !strings.Contains(out, "Build UI") || !strings.Contains(out, "task-") {
		t.Fatalf("crew plan output = %s", out)
	}

	// Approve via service (representing Electron desktop app).
	if _, err := svc.ApprovePlan(t.Context(), "mer", job.ID, "desktop-only-secret"); err != nil {
		t.Fatalf("ApprovePlan: %v", err)
	}

	// 5. Room say, ask, task, status, and done.
	out, err = runCrewCLI(t, "crew", "status")
	if err != nil {
		t.Fatalf("crew status: %v\n%s", err, out)
	}
	if !strings.Contains(out, job.ID) || !strings.Contains(out, "pen=builder") || !strings.Contains(out, "MEMBER") || !strings.Contains(out, "standby") || !strings.Contains(out, "TASK") || !strings.Contains(out, "Build UI") {
		t.Fatalf("crew status output missing expected fields:\n%s", out)
	}
	outJSON, err := runCrewCLI(t, "crew", "status", "--json")
	if err != nil {
		t.Fatalf("crew status --json: %v\n%s", err, outJSON)
	}
	var statusDTO crewJobDTO
	if err := json.Unmarshal([]byte(outJSON), &statusDTO); err != nil || statusDTO.ID != job.ID || statusDTO.Pen != "builder" || statusDTO.AgentMsgBudget <= 0 || len(statusDTO.Tasks) != 1 {
		t.Fatalf("crew status --json = %+v, err=%v", statusDTO, err)
	}
	planTaskID := statusDTO.Tasks[0].ID

	// State-only update by --id preserves title; assignee-only preserves state.
	if out, err = runCrewCLI(t, "crew", "task", "--id", planTaskID, "--state", "in_progress"); err != nil || !strings.Contains(out, "[in_progress]: Build UI") {
		t.Fatalf("state-only crew task: err=%v out=%s", err, out)
	}
	if out, err = runCrewCLI(t, "crew", "task", "--id", planTaskID, "--assignee", "builder"); err != nil || !strings.Contains(out, "[in_progress]: Build UI") {
		t.Fatalf("assignee-only crew task: err=%v out=%s", err, out)
	}

	if out, err = runCrewCLI(t, "crew", "task", "--id", planTaskID, "--assignee", "", "--json"); err != nil || strings.Contains(out, "assigneeId") {
		t.Fatalf("unassigning crew task: err=%v out=%s", err, out)
	}

	out, err = runCrewCLI(t, "crew", "say", "Kickoff @builder")
	if err != nil {
		t.Fatalf("crew say: %v\n%s", err, out)
	}
	if !strings.Contains(out, "posted #") {
		t.Fatalf("crew say output = %s", out)
	}

	out, err = runCrewCLI(t, "crew", "ask", "builder", "Ready?")
	if err != nil {
		t.Fatalf("crew ask: %v\n%s", err, out)
	}
	if !strings.Contains(out, "asked builder") {
		t.Fatalf("crew ask output = %s", out)
	}

	out, err = runCrewCLI(t, "crew", "room", "--after", "1")
	if err != nil {
		t.Fatalf("crew room: %v\n%s", err, out)
	}
	if strings.Contains(out, "#1 ") || !strings.Contains(out, "captain: Kickoff @builder") || !strings.Contains(out, "captain: @builder Ready?") {
		t.Fatalf("crew room output = %s", out)
	}
	if out, err = runCrewCLI(t, "crew", "room", "--mine"); err != nil || strings.Contains(out, "Kickoff @builder") {
		t.Fatalf("crew room --mine = %v\n%s", err, out)
	}

	out, err = runCrewCLI(t, "crew", "task", "--title", "Wire settings", "--assignee", "builder", "--state", "in_progress")
	if err != nil {
		t.Fatalf("crew task: %v\n%s", err, out)
	}
	if !strings.Contains(out, "[in_progress]: Wire settings") {
		t.Fatalf("crew task output = %s", out)
	}

	out, err = runCrewCLI(t, "crew", "done", "--note", "All complete")
	if err != nil {
		t.Fatalf("crew done: %v\n%s", err, out)
	}
	if !strings.Contains(out, "phase: done") {
		t.Fatalf("crew done output = %s", out)
	}
}

func TestCrewJobCLI_Cancel(t *testing.T) {
	startCrewJobsTestDaemon(t)
	out, err := runCrewCLI(t, "crew", "job", "start", "Drop me", "--project", "mer", "--json")
	if err != nil {
		t.Fatalf("job start: %v\n%s", err, out)
	}
	var job crewJobDTO
	if err := json.Unmarshal([]byte(out), &job); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	out, err = runCrewCLI(t, "crew", "job", "cancel", job.ID, "--project", "mer", "--reason", "not needed")
	if err != nil {
		t.Fatalf("job cancel: %v\n%s", err, out)
	}
	if !strings.Contains(out, "cancelled job "+job.ID) {
		t.Fatalf("cancel output = %s", out)
	}
}

func TestCrewRecordsCLI_DecideChangeFeatureListAndExport(t *testing.T) {
	_, _, projDir := startCrewJobsTestDaemon(t)

	out, err := runCrewCLI(t, "crew", "decide", "--project", "mer", "--title", "Use SQLite", "--why", "Single file", "--by", "crew", "--rejected", "Postgres")
	if err != nil {
		t.Fatalf("crew decide: %v\n%s", err, out)
	}
	if !strings.Contains(out, "D-1 (decided): Use SQLite") {
		t.Fatalf("decide output = %s", out)
	}

	out, err = runCrewCLI(t, "crew", "change", "--project", "mer", "--title", "Added PM seat", "--kind", "added")
	if err != nil {
		t.Fatalf("crew change: %v\n%s", err, out)
	}
	if !strings.Contains(out, "C-1 (added): Added PM seat") {
		t.Fatalf("change output = %s", out)
	}

	out, err = runCrewCLI(t, "crew", "feature", "--project", "mer", "--title", "Crew Room", "--status", "building", "--done-when", "All tests pass")
	if err != nil {
		t.Fatalf("crew feature: %v\n%s", err, out)
	}
	if !strings.Contains(out, "F-1 (building): Crew Room") {
		t.Fatalf("feature output = %s", out)
	}

	for _, check := range []struct {
		sub  string
		want string
	}{
		{"decisions", "D-1"},
		{"changes", "C-1"},
		{"features", "F-1"},
	} {
		out, err = runCrewCLI(t, "crew", check.sub, "--project", "mer")
		if err != nil || !strings.Contains(out, check.want) {
			t.Fatalf("crew %s: err=%v out=%s", check.sub, err, out)
		}
	}

	out, err = runCrewCLI(t, "crew", "export", "--project", "mer")
	if err != nil {
		t.Fatalf("crew export: %v\n%s", err, out)
	}
	for _, name := range []string{"decisions.md", "changes.md", "features.md"} {
		if _, err := os.Stat(filepath.Join(projDir, "docs", "crew", name)); err != nil {
			t.Fatalf("exported file %s missing: %v", name, err)
		}
	}
}

func TestCrewStatusShowsWhatASeatWaitsForAndItsModel(t *testing.T) {
	var seat crewSeatStatusDTO
	if err := json.Unmarshal([]byte(`{"state":"waiting","waiting":{"kind":"pen","afterMemberId":"designer"}}`), &seat); err != nil {
		t.Fatal(err)
	}
	if got := seat.stateText(); got != "waiting (pen: designer)" {
		t.Errorf("state = %q", got)
	}
	for want, got := range map[string]string{
		"claude-opus-5-6":   reportedOrConfigured("claude-opus-5-6", "claude-sonnet-5-6"),
		"high (configured)": reportedOrConfigured("", "high"),
		"-":                 reportedOrConfigured("", ""),
	} {
		if got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}
