package controllers_test

// Fork addition (Crew): the /projects/{id}/crew routes on the real crew
// service and a real database.

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/config"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func newCrewTestServer(t *testing.T) (*httptest.Server, *crewtest.Spawns, string) {
	t.Helper()
	store, dir := crewtest.NewStore(t)
	spawns := &crewtest.Spawns{}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := httptest.NewServer(httpd.NewRouterWithControl(config.Config{}, log, nil, httpd.APIDeps{Crew: crewsvc.New(store, spawns)}, httpd.ControlDeps{}))
	t.Cleanup(srv.Close)
	return srv, spawns, dir
}

const crewPath = "/api/v1/projects/" + string(crewtest.Project) + "/crew"

func TestCrewAPI_ListsTheDefaultsOnAFreshProject(t *testing.T) {
	srv, _, _ := newCrewTestServer(t)
	body, status, _ := doRequest(t, srv, http.MethodGet, crewPath, "")
	if status != http.StatusOK {
		t.Fatalf("GET crew = %d; body=%s", status, body)
	}
	var got controllers.CrewResponse
	mustJSON(t, body, &got)
	if len(got.Members) != 6 || got.Members[0].ID != "captain" || got.Members[0].Role != domain.CrewRoleCaptain || got.Members[5].ID != "pm" {
		t.Fatalf("defaults = %+v", got.Members)
	}
	if got.Members[1].CallWhen == nil || got.Members[4].Access != domain.CrewAccessReads {
		t.Fatalf("member fields = %+v", got.Members)
	}
	body, status, _ = doRequest(t, srv, http.MethodGet, "/api/v1/projects/missing/crew", "")
	assertErrorCode(t, body, status, http.StatusNotFound, "PROJECT_NOT_FOUND")
}

func TestCrewAPI_SavesAndReadsBack(t *testing.T) {
	srv, _, _ := newCrewTestServer(t)
	body, _, _ := doRequest(t, srv, http.MethodGet, crewPath, "")
	var crew controllers.CrewResponse
	mustJSON(t, body, &crew)

	members := append(crew.Members, controllers.CrewMember{Role: domain.CrewRoleMember, Name: "Docs", Look: "blue.tuner", CallWhen: []string{}, Access: domain.CrewAccessWrites, Harness: domain.HarnessCodex, Model: "gpt-5.6-sol"})
	members[1].Name = "Pixel"
	raw, err := json.Marshal(controllers.ReplaceCrewRequest{Members: members})
	if err != nil {
		t.Fatal(err)
	}
	body, status, _ := doRequest(t, srv, http.MethodPut, crewPath, string(raw))
	if status != http.StatusOK {
		t.Fatalf("PUT crew = %d; body=%s", status, body)
	}
	body, _, _ = doRequest(t, srv, http.MethodGet, crewPath, "")
	var saved controllers.CrewResponse
	mustJSON(t, body, &saved)
	if len(saved.Members) != 7 || saved.Members[1].Name != "Pixel" {
		t.Fatalf("read back = %+v", saved.Members)
	}
	// A member sent without an id gets one from the daemon.
	if docs := saved.Members[6]; docs.ID != "docs" || docs.Harness != domain.HarnessCodex || docs.Model != "gpt-5.6-sol" {
		t.Fatalf("new member = %+v", docs)
	}
}

// A crew at every limit, written in three-byte characters, fits in a request.
func TestCrewAPI_SavesAFullCrewAtEveryLimit(t *testing.T) {
	srv, _, _ := newCrewTestServer(t)
	long := func(n int) string { return strings.Repeat("設", n) }
	hints := make([]string, domain.MaxCrewHints)
	for i := range hints {
		hints[i] = long(domain.MaxCrewHintLength)
	}
	members := make([]controllers.CrewMember, domain.MaxCrewMembers)
	for i := range members {
		role, access, callWhen := domain.CrewRoleMember, domain.CrewAccessWrites, hints
		id := fmt.Sprintf("m%d-%s", i, strings.Repeat("a", domain.MaxCrewIDLength-len(fmt.Sprintf("m%d-", i))))
		if i == 0 {
			role, access, callWhen, id = domain.CrewRoleCaptain, domain.CrewAccessReads, []string{}, domain.CrewCaptainID
		}
		members[i] = controllers.CrewMember{
			ID: id, Role: role, Name: fmt.Sprintf("%02d", i) + long(domain.MaxCrewNameLength-2), Look: "violet.conductor",
			Description: long(domain.MaxCrewDescriptionLength), Instructions: long(domain.MaxCrewInstructions), CallWhen: callWhen,
			Access: access, Model: strings.Repeat("m", domain.MaxCrewModelLength), ImportedFrom: long(domain.MaxCrewSourceLength),
		}
	}
	raw, err := json.Marshal(controllers.ReplaceCrewRequest{Members: members})
	if err != nil {
		t.Fatal(err)
	}
	if body, status, _ := doRequest(t, srv, http.MethodPut, crewPath, string(raw)); status != http.StatusOK {
		t.Fatalf("PUT a %d-byte crew = %d; body=%.300s", len(raw), status, body)
	}
}

// The limits the API states are the ones the domain checks.
func TestCrewAPI_StatesTheDomainsLimits(t *testing.T) {
	member := reflect.TypeFor[controllers.CrewMember]()
	for field, limit := range map[string]int{
		"ID": domain.MaxCrewIDLength, "Name": domain.MaxCrewNameLength, "Look": domain.MaxBotColorLength,
		"Description": domain.MaxCrewDescriptionLength, "Instructions": domain.MaxCrewInstructions,
		"Model": domain.MaxCrewModelLength, "ImportedFrom": domain.MaxCrewSourceLength,
	} {
		f, _ := member.FieldByName(field)
		if got := f.Tag.Get("maxLength"); got != strconv.Itoa(limit) {
			t.Errorf("%s maxLength = %q, want %d", field, got, limit)
		}
	}
	if f, _ := member.FieldByName("CallWhen"); f.Tag.Get("maxItems") != strconv.Itoa(domain.MaxCrewHints) {
		t.Errorf("callWhen maxItems = %q", f.Tag.Get("maxItems"))
	}
	if f, _ := reflect.TypeFor[controllers.ReplaceCrewRequest]().FieldByName("Members"); f.Tag.Get("maxItems") != strconv.Itoa(domain.MaxCrewMembers) {
		t.Errorf("members maxItems = %q", f.Tag.Get("maxItems"))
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
		// Which crews are invalid is the domain's test; this is the answer.
		"two captains":  {`{"members":[` + member("captain", "captain", "Captain") + `,` + member("designer", "captain", "Designer") + `]}`, http.StatusBadRequest, "CREW_INVALID"},
		"unknown field": {`{"members":[{"id":"captain","builtIn":true}]}`, http.StatusBadRequest, "INVALID_JSON"},
		"not json":      {`{`, http.StatusBadRequest, "INVALID_JSON"},
		"too large":     {`{"members":[{"instructions":"` + strings.Repeat("a", 4<<20) + `"}]}`, http.StatusRequestEntityTooLarge, "BODY_TOO_LARGE"},
	} {
		t.Run(name, func(t *testing.T) {
			body, status, _ := doRequest(t, srv, http.MethodPut, crewPath, tc.body)
			assertErrorCode(t, body, status, tc.status, tc.code)
			if tc.code == "CREW_INVALID" && strings.Contains(string(body), "invalid crew") {
				t.Fatalf("the message names the internal error: %s", body)
			}
		})
	}
	body, _, _ := doRequest(t, srv, http.MethodGet, crewPath, "")
	var crew controllers.CrewResponse
	mustJSON(t, body, &crew)
	if len(crew.Members) != 6 {
		t.Fatalf("a refused save changed the crew: %+v", crew.Members)
	}
}

func TestCrewAPI_ImportsAnAgentFile(t *testing.T) {
	srv, _, dir := newCrewTestServer(t)
	agents := filepath.Join(dir, ".claude", "agents")
	if err := os.MkdirAll(agents, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(agents, "qa.md"), []byte("---\nname: qa-checker\ndescription: Runs the tests\n---\nRun every test.\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	body, status, _ := doRequest(t, srv, http.MethodGet, crewPath+"/importable", "")
	if status != http.StatusOK {
		t.Fatalf("GET importable = %d; body=%s", status, body)
	}
	var got controllers.CrewImportableResponse
	mustJSON(t, body, &got)
	want := controllers.CrewAgentFileView{Path: ".claude/agents/qa.md", Name: "qa-checker", Description: "Runs the tests"}
	if len(got.Files) != 1 || got.Files[0] != want {
		t.Fatalf("importable = %+v", got.Files)
	}

	body, status, _ = doRequest(t, srv, http.MethodPost, crewPath+"/import", `{"path":".claude/agents/qa.md","look":"blue.tuner"}`)
	if status != http.StatusOK {
		t.Fatalf("import = %d; body=%s", status, body)
	}
	var crew controllers.CrewResponse
	mustJSON(t, body, &crew)
	if added := crew.Members[len(crew.Members)-1]; added.ID != "qa-checker" || added.Instructions != "Run every test." || added.ImportedFrom != want.Path || added.Look != "blue.tuner" {
		t.Fatalf("imported = %+v", added)
	}
	body, status, _ = doRequest(t, srv, http.MethodPost, crewPath+"/import", `{"path":"../secrets.md","look":"blue.tuner"}`)
	assertErrorCode(t, body, status, http.StatusNotFound, "CREW_AGENT_FILE_NOT_FOUND")
}

func TestCrewAPI_StartsAMember(t *testing.T) {
	srv, spawns, _ := newCrewTestServer(t)
	body, status, _ := doRequest(t, srv, http.MethodPost, crewPath+"/designer/start", `{"prompt":"Match the frame"}`)
	if status != http.StatusCreated {
		t.Fatalf("start = %d; body=%s", status, body)
	}
	var got controllers.StartCrewMemberResponse
	mustJSON(t, body, &got)
	if got.SessionID != string(crewtest.SessionID) || got.MemberID != "designer" || got.Name != "Designer" {
		t.Fatalf("start = %+v", got)
	}
	if cfg := spawns.Config; cfg.DisplayName != "Designer" || cfg.Prompt != "Match the frame" || cfg.CrewMemberID != "designer" {
		t.Fatalf("spawn = %+v", cfg)
	}
	// The prompt is optional, and a member can be named.
	if body, status, _ := doRequest(t, srv, http.MethodPost, crewPath+"/Qa/start", ""); status != http.StatusCreated || spawns.Config.CrewMemberID != "qa" {
		t.Fatalf("start by name without a body = %d; body=%s", status, body)
	}
	body, status, _ = doRequest(t, srv, http.MethodPost, crewPath+"/designer/start", `{"prompt":"`+strings.Repeat("a", 100<<10+1)+`"}`)
	assertErrorCode(t, body, status, http.StatusBadRequest, "PROMPT_TOO_LONG")
	body, status, _ = doRequest(t, srv, http.MethodPost, crewPath+"/nobody/start", "")
	assertErrorCode(t, body, status, http.StatusNotFound, "CREW_MEMBER_NOT_FOUND")
}
