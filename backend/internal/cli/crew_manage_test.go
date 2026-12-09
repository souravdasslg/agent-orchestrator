package cli

// Fork addition (Crew): CLI tests for `ao crew rules`, `context`, `memory`, `remember`, and `copy`.

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/config"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func TestCrewManageCLI_RulesContextMemoryRememberAndCopy(t *testing.T) {
	store, _ := crewtest.NewStore(t)
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	if err := store.UpsertProject(context.Background(), domain.ProjectRecord{ID: "dest", Path: t.TempDir(), RegisteredAt: now}); err != nil {
		t.Fatal(err)
	}
	svc := crewsvc.New(store, &crewtest.Spawns{}, crewsvc.WithClock(func() time.Time { return now }))
	if _, err := svc.PutProfile(context.Background(), crewtest.Project, domain.CrewProfile{
		Instructions: "Answer in British English.",
		Context: []domain.CrewContextItem{
			{Kind: domain.CrewContextFile, Title: "Architecture", Target: "docs/architecture.md", Note: "start here"},
		},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreateRecord(context.Background(), crewtest.Project, crewsvc.CreateRecordInput{
		Kind: domain.CrewRecordDecision, Title: "Theme setting", Status: "decided", DecidedBy: domain.CrewDecidedByCrew,
	}); err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := httptest.NewServer(httpd.NewRouterWithControl(config.Config{}, log, nil, httpd.APIDeps{Crew: svc}, httpd.ControlDeps{}))
	t.Cleanup(srv.Close)
	cfg := setConfigEnv(t)
	t.Setenv("AO_SESSION_ID", "")
	writeRunFileFor(t, cfg, srv)

	run := func(args ...string) (string, error) {
		t.Helper()
		return runCrewCLI(t, args...)
	}

	got, err := run("crew", "rules", "--project", string(crewtest.Project))
	if err != nil || !strings.Contains(got, "Answer in British English.") {
		t.Fatalf("crew rules = %q, err=%v", got, err)
	}

	got, err = run("crew", "context", "--project", string(crewtest.Project))
	if err != nil || !strings.Contains(got, "docs/architecture.md") {
		t.Fatalf("crew context = %q, err=%v", got, err)
	}

	got, err = run("crew", "remember", "--project", string(crewtest.Project), "--from", "D-1", "--pin", "Use dark tokens")
	if err != nil || !strings.Contains(got, "M-1") {
		t.Fatalf("crew remember = %q, err=%v", got, err)
	}

	got, err = run("crew", "memory", "--project", string(crewtest.Project), "--json")
	if err != nil {
		t.Fatalf("crew memory --json: %v (%s)", err, got)
	}
	var mem struct {
		Notes []struct {
			Code             string `json:"code"`
			SourceRecordCode string `json:"sourceRecordCode"`
			Text             string `json:"text"`
		} `json:"notes"`
	}
	if err := json.Unmarshal([]byte(got), &mem); err != nil || len(mem.Notes) != 1 || mem.Notes[0].SourceRecordCode != "D-1" {
		t.Fatalf("crew memory json = %s, parsed=%+v, err=%v", got, mem, err)
	}

	got, err = run("crew", "copy", "--project", "dest", "--from", string(crewtest.Project), "--rules", "--context")
	if err != nil || !strings.Contains(got, "copied") {
		t.Fatalf("crew copy = %q, err=%v", got, err)
	}
	got, err = run("crew", "rules", "--project", "dest")
	if err != nil || !strings.Contains(got, "Answer in British English.") {
		t.Fatalf("dest rules after copy = %q, err=%v", got, err)
	}
}
