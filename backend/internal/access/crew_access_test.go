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
	} {
		if action, ok := ActionForRoute(route[0], route[1]); ok {
			t.Errorf("%s %s is open to agents as %s", route[0], route[1], action.ID)
		}
	}
}
