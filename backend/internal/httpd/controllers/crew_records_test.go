package controllers_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func TestCrewRecordsAPI_UserSourceAndExport(t *testing.T) {
	st, _ := crewtest.NewStore(t)
	spawns := &apiCrewSpawns{store: st}
	svc := crewsvc.New(st, spawns, crewsvc.WithApprovalSecret("sec"))
	srv := newCrewRouter(svc)

	jobBody, status := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/jobs", `{"text":"Ship feature"}`, nil)
	if status != http.StatusCreated {
		t.Fatalf("createJob = %d: %s", status, jobBody)
	}
	var job controllers.CrewJobView
	mustJSON(t, jobBody, &job)
	pmSession := job.Seats[1].SessionID

	roomBody, _ := doReqWithHeaders(t, srv, http.MethodGet, "/api/v1/projects/mer/crew/jobs/"+job.ID+"/room", "", nil)
	var room controllers.CrewRoomResponse
	mustJSON(t, roomBody, &room)
	userMsgID := room.Messages[0].ID

	// PM creates user-sourced decision D-1.
	recBody, status := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/records",
		`{"kind":"decision","title":"Ship v1","rationale":"User requested","decidedBy":"user","sourceMessageId":"`+userMsgID+`","jobId":"`+job.ID+`"}`,
		map[string]string{caller.Header: pmSession})
	if status != http.StatusCreated || !strings.Contains(string(recBody), `"code":"D-1"`) {
		t.Fatalf("createRecord = %d: %s", status, recBody)
	}

	// Missing source for user decision rejected with 400 CREW_DECISION_NEEDS_USER_SOURCE.
	badBody, badStatus := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/records",
		`{"kind":"decision","title":"Unsourced","decidedBy":"user"}`,
		map[string]string{caller.Header: pmSession})
	if badStatus != http.StatusBadRequest || !strings.Contains(string(badBody), "CREW_DECISION_NEEDS_USER_SOURCE") {
		t.Fatalf("unsourced decision = %d: %s", badStatus, badBody)
	}

	// Agent session cannot export records; user can.
	if _, expStatus := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/records/export", `{}`, map[string]string{caller.Header: pmSession}); expStatus != http.StatusForbidden {
		t.Fatalf("agent export status = %d, want 403", expStatus)
	}
	expBody, expStatus := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/records/export", `{}`, nil)
	if expStatus != http.StatusOK || !strings.Contains(string(expBody), "docs/crew/decisions.md") {
		t.Fatalf("user export = %d: %s", expStatus, expBody)
	}
}
