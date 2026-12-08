package controllers_test

// Fork addition (Crew): the /projects/{id}/crew routes on the real crew
// service and a real database.

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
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
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
)

type crewSpawns struct{ cfg ports.SpawnConfig }

func (s *crewSpawns) Spawn(_ context.Context, cfg ports.SpawnConfig) (domain.Session, int, int, error) {
	s.cfg = cfg
	return domain.Session{ID: "mer-7"}, 0, 0, nil
}

func newCrewTestServer(t *testing.T) (*httptest.Server, *crewSpawns, string) {
	t.Helper()
	store := sqlitetest.MustOpen(t)
	dir := t.TempDir()
	if err := store.UpsertProject(context.Background(), domain.ProjectRecord{ID: "mer", Path: dir, RegisteredAt: time.Now().UTC().Truncate(time.Second)}); err != nil {
		t.Fatal(err)
	}
	spawns := &crewSpawns{}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := httptest.NewServer(httpd.NewRouterWithControl(config.Config{}, log, nil, httpd.APIDeps{Crew: crewsvc.New(store, spawns)}, httpd.ControlDeps{}))
	t.Cleanup(srv.Close)
	return srv, spawns, dir
}

func crewErrorCode(t *testing.T, body []byte) string {
	t.Helper()
	var out struct {
		Code string `json:"code"`
	}
	mustJSON(t, body, &out)
	return out.Code
}

func TestCrewAPI_ListsTheDefaultsOnAFreshProject(t *testing.T) {
	srv, _, _ := newCrewTestServer(t)
	body, status, _ := doRequest(t, srv, http.MethodGet, "/api/v1/projects/mer/crew", "")
	if status != http.StatusOK {
		t.Fatalf("GET crew = %d; body=%s", status, body)
	}
	var got controllers.CrewResponse
	mustJSON(t, body, &got)
	if len(got.Members) != 5 || got.Members[0].ID != "captain" || got.Members[0].Role != "captain" || !got.Members[0].BuiltIn {
		t.Fatalf("defaults = %+v", got.Members)
	}
	if got.Members[1].CallWhen == nil || got.Members[4].Access != "reads" {
		t.Fatalf("member fields = %+v", got.Members)
	}
	body, status, _ = doRequest(t, srv, http.MethodGet, "/api/v1/projects/missing/crew", "")
	if status != http.StatusNotFound || crewErrorCode(t, body) != "PROJECT_NOT_FOUND" {
		t.Fatalf("unknown project = %d; body=%s", status, body)
	}
}

func TestCrewAPI_SavesAndReadsBack(t *testing.T) {
	srv, _, _ := newCrewTestServer(t)
	body, _, _ := doRequest(t, srv, http.MethodGet, "/api/v1/projects/mer/crew", "")
	var crew controllers.CrewResponse
	mustJSON(t, body, &crew)

	members := make([]controllers.CrewMemberInput, 0, len(crew.Members)+1)
	for _, member := range crew.Members {
		members = append(members, controllers.CrewMemberInput{
			ID: member.ID, Role: member.Role, Name: member.Name, Look: member.Look, Description: member.Description,
			Instructions: member.Instructions, CallWhen: member.CallWhen, Access: member.Access,
		})
	}
	members[1].Name = "Pixel"
	members = append(members, controllers.CrewMemberInput{ID: "docs", Role: "member", Name: "Docs", Look: "blue.tuner", CallWhen: []string{}, Access: "writes", Harness: "codex", Model: "gpt-5.6-sol"})
	raw, err := json.Marshal(controllers.ReplaceCrewRequest{Members: members})
	if err != nil {
		t.Fatal(err)
	}
	body, status, _ := doRequest(t, srv, http.MethodPut, "/api/v1/projects/mer/crew", string(raw))
	if status != http.StatusOK {
		t.Fatalf("PUT crew = %d; body=%s", status, body)
	}
	body, _, _ = doRequest(t, srv, http.MethodGet, "/api/v1/projects/mer/crew", "")
	var saved controllers.CrewResponse
	mustJSON(t, body, &saved)
	if len(saved.Members) != 6 || saved.Members[1].Name != "Pixel" || !saved.Members[1].BuiltIn {
		t.Fatalf("read back = %+v", saved.Members)
	}
	if docs := saved.Members[5]; docs.BuiltIn || docs.Harness != "codex" || docs.Model != "gpt-5.6-sol" {
		t.Fatalf("new member = %+v", docs)
	}
}

func TestCrewAPI_RefusesWhatCantBeSaved(t *testing.T) {
	srv, _, _ := newCrewTestServer(t)
	member := func(id, role, name string) string {
		return `{"id":"` + id + `","role":"` + role + `","name":"` + name + `","look":"violet.conductor","description":"","instructions":"","callWhen":[],"access":"reads"}`
	}
	for name, tc := range map[string]struct {
		body   string
		status int
		code   string
	}{
		"no captain":       {`{"members":[` + member("designer", "member", "Designer") + `]}`, http.StatusBadRequest, "CREW_INVALID"},
		"two captains":     {`{"members":[` + member("captain", "captain", "Captain") + `,` + member("designer", "captain", "Designer") + `]}`, http.StatusBadRequest, "CREW_INVALID"},
		"twin names":       {`{"members":[` + member("captain", "captain", "Captain") + `,` + member("designer", "member", "captain") + `]}`, http.StatusBadRequest, "CREW_INVALID"},
		"bad id":           {`{"members":[` + member("Captain!", "captain", "Captain") + `]}`, http.StatusBadRequest, "CREW_INVALID"},
		"captain replaced": {`{"members":[` + member("designer", "captain", "Designer") + `]}`, http.StatusBadRequest, "CREW_CAPTAIN_REQUIRED"},
		"built in sent":    {`{"members":[{"id":"captain","builtIn":true}]}`, http.StatusBadRequest, "INVALID_JSON"},
		"not json":         {`{`, http.StatusBadRequest, "INVALID_JSON"},
		"too large":        {`{"members":[{"instructions":"` + strings.Repeat("a", 1<<20) + `"}]}`, http.StatusRequestEntityTooLarge, "BODY_TOO_LARGE"},
	} {
		t.Run(name, func(t *testing.T) {
			body, status, _ := doRequest(t, srv, http.MethodPut, "/api/v1/projects/mer/crew", tc.body)
			if status != tc.status || crewErrorCode(t, body) != tc.code {
				t.Fatalf("PUT = %d %s; want %d %s; body=%s", status, crewErrorCode(t, body), tc.status, tc.code, body)
			}
			if tc.code == "CREW_INVALID" && strings.Contains(string(body), "invalid crew") {
				t.Fatalf("the message names the internal error: %s", body)
			}
		})
	}
	body, _, _ := doRequest(t, srv, http.MethodGet, "/api/v1/projects/mer/crew", "")
	var crew controllers.CrewResponse
	mustJSON(t, body, &crew)
	if len(crew.Members) != 5 {
		t.Fatalf("a refused save changed the crew: %+v", crew.Members)
	}
}

func TestCrewAPI_ListsImportableAgentFiles(t *testing.T) {
	srv, _, dir := newCrewTestServer(t)
	agents := filepath.Join(dir, ".claude", "agents")
	if err := os.MkdirAll(agents, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(agents, "qa.md"), []byte("---\nname: qa-checker\ndescription: Runs the tests\n---\nRun every test.\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	body, status, _ := doRequest(t, srv, http.MethodGet, "/api/v1/projects/mer/crew/importable", "")
	if status != http.StatusOK {
		t.Fatalf("GET importable = %d; body=%s", status, body)
	}
	var got controllers.CrewImportableResponse
	mustJSON(t, body, &got)
	want := controllers.CrewAgentFileView{Path: ".claude/agents/qa.md", Name: "qa-checker", Description: "Runs the tests", Instructions: "Run every test."}
	if len(got.Files) != 1 || got.Files[0] != want {
		t.Fatalf("importable = %+v", got.Files)
	}
}

func TestCrewAPI_StartsAMember(t *testing.T) {
	srv, spawns, _ := newCrewTestServer(t)
	body, status, _ := doRequest(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/designer/start", `{"prompt":"Match the frame"}`)
	if status != http.StatusCreated {
		t.Fatalf("start = %d; body=%s", status, body)
	}
	var got controllers.StartCrewMemberResponse
	mustJSON(t, body, &got)
	if got.SessionID != "mer-7" || spawns.cfg.DisplayName != "Designer" || spawns.cfg.Prompt != "Match the frame" {
		t.Fatalf("start = %+v, spawn = %+v", got, spawns.cfg)
	}
	// The prompt is optional.
	if body, status, _ := doRequest(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/qa/start", ""); status != http.StatusCreated || spawns.cfg.DisplayName != "QA" {
		t.Fatalf("start without a body = %d; body=%s", status, body)
	}
	body, status, _ = doRequest(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/nobody/start", "")
	if status != http.StatusNotFound || crewErrorCode(t, body) != "CREW_MEMBER_NOT_FOUND" {
		t.Fatalf("unknown member = %d; body=%s", status, body)
	}
}
