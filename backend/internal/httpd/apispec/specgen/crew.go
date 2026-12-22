package specgen

// Fork addition (Crew): the /projects/{id}/crew routes.

import (
	"net/http"

	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
)

// crewResps is a crew route's answers: its success, the errors every crew
// route can give, then its own.
func crewResps(status int, body any, extra ...int) []respUnit {
	codes := append([]int{http.StatusBadRequest, http.StatusNotFound, http.StatusInternalServerError, http.StatusNotImplemented}, extra...)
	out := make([]respUnit, 0, 1+len(codes))
	out = append(out, respUnit{status, body})
	for _, code := range codes {
		out = append(out, respUnit{code, envelope.APIError{}})
	}
	return out
}

// crewOperations declares a project's crew: its members, jobs, room, tasks,
// sidebar status, and PM records.
func crewOperations() []operation {
	project := []any{controllers.ProjectIDParam{}}
	job := []any{controllers.ProjectIDParam{}, controllers.CrewJobIDParam{}}
	record := []any{controllers.ProjectIDParam{}, controllers.CrewRecordIDParam{}}
	session := []any{controllers.SessionIDParam{}}
	return []operation{
		{
			method: http.MethodGet, path: "/api/v1/crew/status", id: "getCrewStatus", tag: "projects",
			summary:    "Read sidebar crew status summaries for the requested local projects",
			pathParams: []any{controllers.CrewStatusQuery{}},
			resps:      crewResps(http.StatusOK, controllers.CrewStatusResponse{}),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/crew", id: "listCrew", tag: "projects",
			summary:    "List a project's crew in order: what it saved, or the six defaults",
			pathParams: project,
			resps:      crewResps(http.StatusOK, controllers.CrewResponse{}),
		},
		{
			method: http.MethodPut, path: "/api/v1/projects/{id}/crew", id: "replaceCrew", tag: "projects",
			summary:    "Save a project's whole crew; it keeps its one Captain, and a member without an id is new",
			pathParams: project,
			reqBody:    controllers.ReplaceCrewRequest{},
			resps:      crewResps(http.StatusOK, controllers.CrewResponse{}, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/crew/importable", id: "listCrewImportable", tag: "projects",
			summary:    "List the agents in the project's .claude/agents that fit on a crew",
			pathParams: project,
			resps:      crewResps(http.StatusOK, controllers.CrewImportableResponse{}),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/import", id: "importCrewMember", tag: "projects",
			summary:    "Take one agent file in as a new member under a free name, and save the crew",
			pathParams: project,
			reqBody:    controllers.ImportCrewMemberRequest{},
			resps:      crewResps(http.StatusOK, controllers.CrewResponse{}, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/{member}/start", id: "startCrewMember", tag: "projects",
			summary:         "Start a chat session for one crew member, named by id or name; it knows who it is and the rest of the crew",
			pathParams:      []any{controllers.ProjectIDParam{}, controllers.CrewMemberParam{}},
			reqBody:         controllers.StartCrewMemberRequest{},
			optionalReqBody: true,
			resps:           crewResps(http.StatusCreated, controllers.StartCrewMemberResponse{}, http.StatusRequestEntityTooLarge, http.StatusConflict),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/crew/jobs", id: "listCrewJobs", tag: "projects",
			summary:    "List a project's crew jobs newest first with derived live seat states",
			pathParams: project,
			resps:      crewResps(http.StatusOK, controllers.CrewJobsResponse{}),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs", id: "createCrewJob", tag: "projects",
			summary:    "Start a new crew job in planning phase and spawn the Captain and PM",
			pathParams: project,
			reqBody:    controllers.CreateCrewJobRequest{},
			resps:      crewResps(http.StatusCreated, controllers.CrewJobView{}, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/crew/jobs/{jobId}", id: "getCrewJob", tag: "projects",
			summary:    "Get one crew job with derived live seat states",
			pathParams: job,
			resps:      crewResps(http.StatusOK, controllers.CrewJobView{}),
		},
		{
			method: http.MethodPatch, path: "/api/v1/projects/{id}/crew/jobs/{jobId}", id: "updateCrewJob", tag: "projects",
			summary:    "Rename or archive/unarchive a crew job (user only)",
			pathParams: job,
			reqBody:    controllers.UpdateCrewJobRequest{},
			resps:      crewResps(http.StatusOK, controllers.CrewJobView{}, http.StatusForbidden, http.StatusConflict, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/plan", id: "submitCrewPlan", tag: "projects",
			summary:    "Submit the Captain's plan and move the job to awaiting_approval",
			pathParams: job,
			reqBody:    controllers.SubmitCrewPlanRequest{},
			resps:      crewResps(http.StatusOK, controllers.CrewJobView{}, http.StatusForbidden, http.StatusConflict, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/approve", id: "approveCrewPlan", tag: "projects",
			summary:    "Approve a waiting crew plan from the desktop app using its per-launch stdin secret",
			pathParams: job,
			resps:      crewResps(http.StatusOK, controllers.CrewJobView{}, http.StatusForbidden, http.StatusConflict),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/handoff", id: "handoffCrewPen", tag: "projects",
			summary:    "Pass the shared-checkout pen to another writer on the job and drain its queued room turns",
			pathParams: job,
			reqBody:    controllers.HandoffCrewPenRequest{},
			resps:      crewResps(http.StatusOK, controllers.CrewJobView{}, http.StatusForbidden, http.StatusConflict),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/call", id: "callCrewMember", tag: "projects",
			summary:    "Activate a standby member or add a roster member onto an open crew job",
			pathParams: job,
			reqBody:    controllers.CallCrewMemberRequest{},
			resps:      crewResps(http.StatusOK, controllers.CrewJobView{}, http.StatusForbidden, http.StatusConflict),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/pr", id: "openCrewJobPR", tag: "projects",
			summary:         "Push the job branch and open (or record) the job's single pull request (Captain or user only)",
			pathParams:      job,
			reqBody:         controllers.OpenCrewJobPRRequest{},
			optionalReqBody: true,
			resps:           crewResps(http.StatusOK, controllers.CrewJobView{}, http.StatusForbidden, http.StatusConflict),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/merge-splits", id: "mergeCrewSplits", tag: "projects",
			summary:    "Merge approved parallel split branches back into the job branch before opening the PR",
			pathParams: job,
			resps:      crewResps(http.StatusOK, controllers.MergeCrewSplitsResponse{}, http.StatusForbidden, http.StatusConflict),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/done", id: "finishCrewJob", tag: "projects",
			summary:         "Mark a member's seat done, or close the whole job when called by the Captain or user",
			pathParams:      job,
			reqBody:         controllers.FinishCrewJobRequest{},
			optionalReqBody: true,
			resps:           crewResps(http.StatusOK, controllers.CrewJobView{}, http.StatusConflict, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/cancel", id: "cancelCrewJob", tag: "projects",
			summary:         "Cancel an open crew job and terminate its live member sessions",
			pathParams:      job,
			reqBody:         controllers.CancelCrewJobRequest{},
			optionalReqBody: true,
			resps:           crewResps(http.StatusOK, controllers.CrewJobView{}, http.StatusForbidden, http.StatusConflict, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/pause", id: "pauseCrewJob", tag: "projects",
			summary:    "Pause an open crew job and interrupt active member turns (user only)",
			pathParams: job,
			resps:      crewResps(http.StatusOK, controllers.CrewJobView{}, http.StatusForbidden, http.StatusConflict),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/resume", id: "resumeCrewJob", tag: "projects",
			summary:    "Resume a paused or idle open crew job and wake active members (user only)",
			pathParams: job,
			resps:      crewResps(http.StatusOK, controllers.CrewJobView{}, http.StatusForbidden, http.StatusConflict),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/room", id: "listCrewRoom", tag: "projects",
			summary:    "Read a crew job's room messages oldest first, optionally after a sequence",
			pathParams: append(append([]any(nil), job...), controllers.CrewRoomQuery{}),
			resps:      crewResps(http.StatusOK, controllers.CrewRoomResponse{}),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/room", id: "postCrewRoom", tag: "projects",
			summary:    "Post a message to a crew job's room and wake mentioned members",
			pathParams: job,
			reqBody:    controllers.PostCrewRoomRequest{},
			resps: append(
				[]respUnit{{http.StatusOK, controllers.CrewRoomMessageView{}}},
				crewResps(http.StatusCreated, controllers.CrewRoomMessageView{}, http.StatusForbidden, http.StatusConflict, http.StatusTooManyRequests, http.StatusRequestEntityTooLarge)...,
			),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/jobs/{jobId}/tasks", id: "upsertCrewTask", tag: "projects",
			summary:    "Create or update a task on a crew job's shared task list",
			pathParams: job,
			reqBody:    controllers.UpsertCrewTaskRequest{},
			resps:      crewResps(http.StatusOK, controllers.CrewTaskView{}, http.StatusConflict, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/crew/records", id: "listCrewRecords", tag: "projects",
			summary:    "List PM decisions (D-n), changes (C-n), and features (F-n) for a project",
			pathParams: append(append([]any(nil), project...), controllers.CrewRecordsQuery{}),
			resps:      crewResps(http.StatusOK, controllers.CrewRecordsResponse{}),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/records", id: "createCrewRecord", tag: "projects",
			summary:    "Create a PM decision, change, or feature record",
			pathParams: project,
			reqBody:    controllers.CreateCrewRecordRequest{},
			resps:      crewResps(http.StatusCreated, controllers.CrewRecordView{}, http.StatusForbidden, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodPatch, path: "/api/v1/projects/{id}/crew/records/{recordId}", id: "updateCrewRecord", tag: "projects",
			summary:    "Update an existing PM record",
			pathParams: record,
			reqBody:    controllers.UpdateCrewRecordRequest{},
			resps:      crewResps(http.StatusOK, controllers.CrewRecordView{}, http.StatusForbidden, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/records/export", id: "exportCrewRecords", tag: "projects",
			summary:    "Export a project's PM records to docs/crew/ on explicit user request",
			pathParams: project,
			resps:      crewResps(http.StatusOK, controllers.ExportCrewRecordsResponse{}, http.StatusForbidden),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/crew/profile", id: "getCrewProfile", tag: "projects",
			summary:    "Read a project's crew rules and pinned context items",
			pathParams: project,
			resps:      crewResps(http.StatusOK, controllers.CrewProfileResponse{}),
		},
		{
			method: http.MethodPut, path: "/api/v1/projects/{id}/crew/profile", id: "putCrewProfile", tag: "projects",
			summary:    "Replace a project's crew rules and pinned context items (user only)",
			pathParams: project,
			reqBody:    controllers.PutCrewProfileRequest{},
			resps:      crewResps(http.StatusOK, controllers.CrewProfileResponse{}, http.StatusForbidden, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/crew/memory", id: "listCrewMemory", tag: "projects",
			summary:    "List a project's crew memory notes (pinned first, newest first)",
			pathParams: append(append([]any(nil), project...), controllers.CrewMemoryQuery{}),
			resps:      crewResps(http.StatusOK, controllers.CrewMemoryResponse{}),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/memory", id: "createCrewMemory", tag: "projects",
			summary:    "Add a crew memory note (user or PM seat only)",
			pathParams: project,
			reqBody:    controllers.CreateCrewMemoryRequest{},
			resps:      crewResps(http.StatusCreated, controllers.CrewMemoryNoteView{}, http.StatusForbidden, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodPatch, path: "/api/v1/projects/{id}/crew/memory/{noteId}", id: "updateCrewMemory", tag: "projects",
			summary:    "Edit, pin, or archive a crew memory note (user only)",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.CrewMemoryNoteIDParam{}},
			reqBody:    controllers.UpdateCrewMemoryRequest{},
			resps:      crewResps(http.StatusOK, controllers.CrewMemoryNoteView{}, http.StatusForbidden, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodDelete, path: "/api/v1/projects/{id}/crew/memory/{noteId}", id: "deleteCrewMemory", tag: "projects",
			summary:    "Delete a crew memory note permanently (user only)",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.CrewMemoryNoteIDParam{}},
			resps:      crewResps(http.StatusNoContent, nil, http.StatusForbidden),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/copy", id: "copyCrew", tag: "projects",
			summary:    "Copy members, rules, or context from another project (user only; memory never copies)",
			pathParams: project,
			reqBody:    controllers.CopyCrewRequest{},
			resps:      crewResps(http.StatusOK, controllers.CopyCrewResponse{}, http.StatusForbidden, http.StatusConflict, http.StatusRequestEntityTooLarge),
		},
		{
			method: http.MethodGet, path: "/api/v1/sessions/{sessionId}/crew-seat", id: "getSessionCrewSeat", tag: "sessions",
			summary:    "Resolve which crew job and member a session belongs to",
			pathParams: session,
			resps:      crewResps(http.StatusOK, controllers.CrewSessionSeatResponse{}),
		},
	}
}
