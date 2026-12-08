package cli

// Fork addition (Crew): `ao crew` against the real router, the real crew
// controller and service, and a real database, so the CLI's copies of the
// crew DTOs can't drift from the daemon's.

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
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
	"github.com/aoagents/agent-orchestrator/backend/internal/runfile"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
)

type crewCLISpawns struct{ cfg ports.SpawnConfig }

func (s *crewCLISpawns) Spawn(_ context.Context, cfg ports.SpawnConfig) (domain.Session, int, int, error) {
	s.cfg = cfg
	return domain.Session{SessionRecord: domain.SessionRecord{ID: "mer-3"}}, 0, 0, nil
}

func startCrewTestDaemon(t *testing.T) *crewCLISpawns {
	t.Helper()
	store := sqlitetest.MustOpen(t)
	if err := store.UpsertProject(context.Background(), domain.ProjectRecord{ID: "mer", Path: t.TempDir(), RegisteredAt: time.Now().UTC().Truncate(time.Second)}); err != nil {
		t.Fatal(err)
	}
	spawns := &crewCLISpawns{}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := httptest.NewServer(httpd.NewRouterWithControl(config.Config{}, log, nil, httpd.APIDeps{
		Projects: &fakeProjectManager{},
		Crew:     crewsvc.New(store, spawns),
	}, httpd.ControlDeps{}))
	t.Cleanup(srv.Close)
	rfPath := filepath.Join(t.TempDir(), "running.json")
	t.Setenv("AO_RUN_FILE", rfPath)
	t.Setenv("AO_SESSION_ID", "")
	t.Setenv("AO_PROJECT_ID", "")
	if err := runfile.Write(rfPath, runfile.Info{PID: os.Getpid(), Port: srv.Listener.Addr().(*net.TCPAddr).Port, StartedAt: time.Now()}); err != nil {
		t.Fatalf("write run-file: %v", err)
	}
	return spawns
}

func runCrewCLI(t *testing.T, args ...string) (string, error) {
	t.Helper()
	var out bytes.Buffer
	root := NewRootCommand(Deps{Out: &out, Err: &out, HTTPClient: &http.Client{}, ProcessAlive: func(int) bool { return true }})
	root.SetArgs(args)
	err := root.Execute()
	return out.String(), err
}

func TestCrewListPrintsTheDefaults(t *testing.T) {
	startCrewTestDaemon(t)
	out, err := runCrewCLI(t, "crew", "ls", "--project", "mer")
	if err != nil {
		t.Fatalf("crew ls: %v\n%s", err, out)
	}
	for _, want := range []string{"crew of mer", "captain", "Captain (Captain)", "designer", "figma.com, design, screen", "qa", "reviewer", "reads", "writes"} {
		if !strings.Contains(out, want) {
			t.Errorf("crew ls lacks %q:\n%s", want, out)
		}
	}

	out, err = runCrewCLI(t, "crew", "ls", "--project", "mer", "--json")
	if err != nil {
		t.Fatalf("crew ls --json: %v\n%s", err, out)
	}
	for _, want := range []string{`"id": "builder"`, `"callWhen": [`, `"builtIn": true`, `"access": "writes"`} {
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
	if !strings.Contains(out, "started Designer as session mer-3") {
		t.Fatalf("crew start printed:\n%s", out)
	}
	if spawns.cfg.DisplayName != "Designer" || spawns.cfg.Prompt != "Match the frame" || spawns.cfg.ProjectID != "mer" {
		t.Fatalf("spawn = %+v", spawns.cfg)
	}

	if out, err := runCrewCLI(t, "crew", "start", "qa", "--project", "mer"); err != nil || spawns.cfg.DisplayName != "QA" || spawns.cfg.Prompt != "" {
		t.Fatalf("crew start qa: %v, %+v\n%s", err, spawns.cfg, out)
	}

	out, err = runCrewCLI(t, "crew", "start", "nobody", "--project", "mer")
	if err == nil || !strings.Contains(err.Error(), `no member "nobody"`) {
		t.Fatalf("unknown member: %v\n%s", err, out)
	}
}
