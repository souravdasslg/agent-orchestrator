package access

// Fork addition (Crew): an agent can read its project's crew, never change
// it or start a member.

import (
	"net/http"
	"testing"
	"time"
)

func TestAgentsMayReadTheCrewOnly(t *testing.T) {
	list, ok := ActionForRoute(http.MethodGet, "/api/v1/projects/{id}/crew")
	if !ok || list.ID != "crew.list" || list.Level != LevelRead {
		t.Fatalf("crew list action = %+v, %v", list, ok)
	}
	read := mustGrant(t, LevelRead, []string{"api"}, time.Time{})
	if refusal := read.Check(list, "api", true); refusal != nil {
		t.Fatalf("a read grant can't list its project's crew: %+v", refusal)
	}
	if refusal := read.Check(list, "web", true); refusal == nil || refusal.Reason != ReasonProject {
		t.Fatalf("listed another project's crew: %+v", refusal)
	}
	for _, route := range [][2]string{
		{http.MethodPut, "/api/v1/projects/{id}/crew"},
		{http.MethodGet, "/api/v1/projects/{id}/crew/importable"},
		{http.MethodPost, "/api/v1/projects/{id}/crew/import"},
		{http.MethodPost, "/api/v1/projects/{id}/crew/{member}/start"},
		{http.MethodPost, "/api/v1/projects/{id}/crew/jobs/{jobId}/approve"},
		{http.MethodPost, "/api/v1/projects/{id}/crew/jobs/{jobId}/cancel"},
		{http.MethodPatch, "/api/v1/projects/{id}/crew/jobs/{jobId}"},
		{http.MethodPost, "/api/v1/projects/{id}/crew/records/export"},
		{http.MethodPut, "/api/v1/projects/{id}/crew/profile"},
		{http.MethodPatch, "/api/v1/projects/{id}/crew/memory/{noteId}"},
		{http.MethodDelete, "/api/v1/projects/{id}/crew/memory/{noteId}"},
		{http.MethodPost, "/api/v1/projects/{id}/crew/copy"},
	} {
		if action, ok := ActionForRoute(route[0], route[1]); ok {
			t.Errorf("%s %s is open to agents as %s", route[0], route[1], action.ID)
		}
	}
	for _, want := range []struct {
		method, path, id, level string
	}{
		{http.MethodGet, "/api/v1/crew/status", "crew.status", LevelRead},
		{http.MethodGet, "/api/v1/projects/{id}/crew/jobs", "crew.job.list", LevelRead},
		{http.MethodPost, "/api/v1/projects/{id}/crew/jobs/{jobId}/plan", "crew.job.plan", LevelOperate},
		{http.MethodPost, "/api/v1/projects/{id}/crew/jobs/{jobId}/room", "crew.room.post", LevelOperate},
		{http.MethodPost, "/api/v1/projects/{id}/crew/jobs/{jobId}/tasks", "crew.task.upsert", LevelOperate},
		{http.MethodPost, "/api/v1/projects/{id}/crew/jobs/{jobId}/done", "crew.job.done", LevelOperate},
		{http.MethodGet, "/api/v1/projects/{id}/crew/records", "crew.record.list", LevelRead},
		{http.MethodPost, "/api/v1/projects/{id}/crew/records", "crew.record.create", LevelOperate},
		{http.MethodPatch, "/api/v1/projects/{id}/crew/records/{recordId}", "crew.record.update", LevelOperate},
		{http.MethodGet, "/api/v1/sessions/{sessionId}/crew-seat", "crew.seat.get", LevelRead},
		{http.MethodGet, "/api/v1/projects/{id}/crew/profile", "crew.profile.get", LevelRead},
		{http.MethodGet, "/api/v1/projects/{id}/crew/memory", "crew.memory.list", LevelRead},
		{http.MethodPost, "/api/v1/projects/{id}/crew/memory", "crew.memory.create", LevelOperate},
	} {
		got, ok := ActionForRoute(want.method, want.path)
		if !ok || got.ID != want.id || got.Level != want.level {
			t.Errorf("ActionForRoute(%s %s) = %+v, %v; want %s/%s", want.method, want.path, got, ok, want.id, want.level)
		}
	}
}
