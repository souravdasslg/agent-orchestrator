package cli

// Fork addition (Crew): `ao crew` against the real router, the real crew
// controller and service, and a real database, so the CLI's copies of the
// crew DTOs can't drift from the daemon's.

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/config"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

// startCrewTestDaemon serves the crew API alone: a crew command never needs
// the project API when it is given a project.
func startCrewTestDaemon(t *testing.T) *crewtest.Spawns {
	t.Helper()
	store, _ := crewtest.NewStore(t)
	spawns := &crewtest.Spawns{}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := httptest.NewServer(httpd.NewRouterWithControl(config.Config{}, log, nil, httpd.APIDeps{Crew: crewsvc.New(store, spawns)}, httpd.ControlDeps{}))
	t.Cleanup(srv.Close)
	cfg := setConfigEnv(t)
	t.Setenv("AO_SESSION_ID", "")
	writeRunFileFor(t, cfg, srv)
	return spawns
}

func runCrewCLI(t *testing.T, args ...string) (string, error) {
	t.Helper()
	out, errOut, err := executeCLI(t, Deps{HTTPClient: &http.Client{}, ProcessAlive: func(int) bool { return true }}, args...)
	return out + errOut, err
}

func TestCrewListPrintsTheDefaults(t *testing.T) {
	startCrewTestDaemon(t)
	out, err := runCrewCLI(t, "crew", "ls", "--project", "mer")
	if err != nil {
		t.Fatalf("crew ls: %v\n%s", err, out)
	}
	for _, want := range []string{"crew of mer", "captain", "Captain (Captain)", "designer", "figma.com, design, screen", "qa", "reviewer", "pm", "PM", "reads", "writes"} {
		if !strings.Contains(out, want) {
			t.Errorf("crew ls lacks %q:\n%s", want, out)
		}
	}

	// The session's project comes from AO_PROJECT_ID.
	t.Setenv("AO_PROJECT_ID", "mer")
	out, err = runCrewCLI(t, "crew", "ls", "--json")
	if err != nil {
		t.Fatalf("crew ls --json: %v\n%s", err, out)
	}
	for _, want := range []string{`"id": "builder"`, `"callWhen": [`, `"access": "writes"`} {
		if !strings.Contains(out, want) {
			t.Errorf("crew ls --json lacks %s:\n%s", want, out)
		}
	}
}
func TestCrewStartFindsTheMemberByIDOrName(t *testing.T) {
	spawns := startCrewTestDaemon(t)
	out, err := runCrewCLI(t, "crew", "start", "Designer", "--project", "mer", "--prompt", "Match the frame")
	if err != nil {
		t.Fatalf("crew start: %v\n%s", err, out)
	}
	if !strings.Contains(out, "started Designer as session mer-1") {
		t.Fatalf("crew start printed:\n%s", out)
	}
	if cfg := spawns.Config; cfg.DisplayName != "Designer" || cfg.Prompt != "Match the frame" || cfg.ProjectID != "mer" || cfg.CrewMemberID != "designer" {
		t.Fatalf("spawn = %+v", cfg)
	}

	if out, err := runCrewCLI(t, "crew", "start", "qa", "--project", "mer"); err != nil || spawns.Config.DisplayName != "QA" || spawns.Config.Prompt != "" {
		t.Fatalf("crew start qa: %v, %+v\n%s", err, spawns.Config, out)
	}

	out, err = runCrewCLI(t, "crew", "start", "nobody", "--project", "mer")
	if err == nil || !strings.Contains(err.Error(), `no member "nobody"`) {
		t.Fatalf("unknown member: %v\n%s", err, out)
	}
}
