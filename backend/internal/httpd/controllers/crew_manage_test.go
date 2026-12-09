// Fork addition (Crew): HTTP controller tests for crew profile, context, memory, and copy.
package controllers_test

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/config"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func TestCrewManageAPI_ProfileMemoryCopyAndLimits(t *testing.T) {
	store, _ := crewtest.NewStore(t)
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	if err := store.UpsertProject(context.Background(), domain.ProjectRecord{ID: "other", Path: t.TempDir(), RegisteredAt: now}); err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := httptest.NewServer(httpd.NewRouterWithControl(config.Config{}, log, nil, httpd.APIDeps{Crew: crewsvc.New(store, &crewtest.Spawns{})}, httpd.ControlDeps{}))
	t.Cleanup(srv.Close)

	// PUT + GET profile
	putBody, _ := json.Marshal(controllers.PutCrewProfileRequest{
		Instructions: "Use pnpm, not npm.",
		Context: []controllers.CrewContextItemInput{
			{Kind: domain.CrewContextFile, Title: "Architecture", Target: "docs/architecture.md", Note: "start here"},
		},
	})
	body, status, _ := doRequest(t, srv, http.MethodPut, crewPath+"/profile", string(putBody))
	if status != http.StatusOK {
		t.Fatalf("PUT profile = %d body=%s", status, body)
	}
	var prof controllers.CrewProfileResponse
	mustJSON(t, body, &prof)
	if prof.Instructions != "Use pnpm, not npm." || len(prof.Context) != 1 || prof.Context[0].Target != "docs/architecture.md" {
		t.Fatalf("prof = %+v", prof)
	}

	// POST + GET + PATCH + DELETE memory
	memBody, _ := json.Marshal(controllers.CreateCrewMemoryRequest{Text: "Run tests with --runInBand", Pinned: true})
	body, status, _ = doRequest(t, srv, http.MethodPost, crewPath+"/memory", string(memBody))
	if status != http.StatusCreated {
		t.Fatalf("POST memory = %d body=%s", status, body)
	}
	var note controllers.CrewMemoryNoteView
	mustJSON(t, body, &note)
	if note.Code != "M-1" || !note.Pinned {
		t.Fatalf("note = %+v", note)
	}

	archived := true
	patchBody, _ := json.Marshal(controllers.UpdateCrewMemoryRequest{Archived: &archived})
	body, status, _ = doRequest(t, srv, http.MethodPatch, crewPath+"/memory/"+note.ID, string(patchBody))
	if status != http.StatusOK {
		t.Fatalf("PATCH memory = %d body=%s", status, body)
	}
	body, status, _ = doRequest(t, srv, http.MethodGet, crewPath+"/memory", "")
	if status != http.StatusOK {
		t.Fatalf("GET memory = %d", status)
	}
	var active controllers.CrewMemoryResponse
	mustJSON(t, body, &active)
	if len(active.Notes) != 0 {
		t.Fatalf("expected 0 active notes after archive, got %+v", active.Notes)
	}
	body, status, _ = doRequest(t, srv, http.MethodGet, crewPath+"/memory?archived=1", "")
	if status != http.StatusOK {
		t.Fatalf("GET memory?archived=1 = %d", status)
	}
	var all controllers.CrewMemoryResponse
	mustJSON(t, body, &all)
	if len(all.Notes) != 1 {
		t.Fatalf("expected 1 archived note, got %+v", all.Notes)
	}

	_, status, _ = doRequest(t, srv, http.MethodDelete, crewPath+"/memory/"+note.ID, "")
	if status != http.StatusNoContent {
		t.Fatalf("DELETE memory = %d, want 204", status)
	}

	// POST copy
	copyBody, _ := json.Marshal(controllers.CopyCrewRequest{
		FromProjectID: string(crewtest.Project),
		Parts:         []string{"rules", "context"},
	})
	body, status, _ = doRequest(t, srv, http.MethodPost, "/api/v1/projects/other/crew/copy", string(copyBody))
	if status != http.StatusOK {
		t.Fatalf("POST copy = %d body=%s", status, body)
	}
	var copied controllers.CopyCrewResponse
	mustJSON(t, body, &copied)
	if copied.Profile.Instructions != "Use pnpm, not npm." || len(copied.Profile.Context) != 1 {
		t.Fatalf("copied = %+v", copied)
	}

	// Verify DTO struct tags match domain limits.
	checkTag := func(typ reflect.Type, field, tag string, want int) {
		t.Helper()
		f, ok := typ.FieldByName(field)
		if !ok {
			t.Fatalf("%s.%s missing", typ.Name(), field)
		}
		got, err := strconv.Atoi(f.Tag.Get(tag))
		if err != nil || got != want {
			t.Errorf("%s.%s %s=%q, want %d", typ.Name(), field, tag, f.Tag.Get(tag), want)
		}
	}
	checkTag(reflect.TypeOf(controllers.PutCrewProfileRequest{}), "Instructions", "maxLength", domain.MaxCrewProfileInstructions)
	checkTag(reflect.TypeOf(controllers.PutCrewProfileRequest{}), "Context", "maxItems", domain.MaxCrewContextItems)
	checkTag(reflect.TypeOf(controllers.CrewContextItemInput{}), "Title", "maxLength", domain.MaxCrewContextTitleLength)
	checkTag(reflect.TypeOf(controllers.CrewContextItemInput{}), "Target", "maxLength", domain.MaxCrewContextTargetLength)
	checkTag(reflect.TypeOf(controllers.CrewContextItemInput{}), "Note", "maxLength", domain.MaxCrewContextNoteLength)
	checkTag(reflect.TypeOf(controllers.CreateCrewMemoryRequest{}), "Text", "maxLength", domain.MaxCrewMemoryTextLength)
}
