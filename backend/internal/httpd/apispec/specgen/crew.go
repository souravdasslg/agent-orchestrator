package specgen

// Fork addition (Crew): the /projects/{id}/crew routes.

import (
	"net/http"

	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
)

// crewOperations declares a project's crew: its members, the agent files it
// can take in, and starting one member's session.
func crewOperations() []operation {
	errs := func(statuses ...int) []respUnit {
		out := make([]respUnit, 0, len(statuses))
		for _, status := range statuses {
			out = append(out, respUnit{status, envelope.APIError{}})
		}
		return out
	}
	project := []any{controllers.ProjectIDParam{}}
	return []operation{
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/crew", id: "listCrew", tag: "projects",
			summary:    "List a project's crew in order: what it saved, or the five defaults",
			pathParams: project,
			resps:      append([]respUnit{{http.StatusOK, controllers.CrewResponse{}}}, errs(http.StatusBadRequest, http.StatusNotFound, http.StatusInternalServerError, http.StatusNotImplemented)...),
		},
		{
			method: http.MethodPut, path: "/api/v1/projects/{id}/crew", id: "replaceCrew", tag: "projects",
			summary:    "Save a project's whole crew; it keeps exactly one Captain, its own",
			pathParams: project,
			reqBody:    controllers.ReplaceCrewRequest{},
			resps:      append([]respUnit{{http.StatusOK, controllers.CrewResponse{}}}, errs(http.StatusBadRequest, http.StatusNotFound, http.StatusRequestEntityTooLarge, http.StatusInternalServerError, http.StatusNotImplemented)...),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/crew/importable", id: "listCrewImportable", tag: "projects",
			summary:    "List the agents in the project's .claude/agents that the crew can take in",
			pathParams: project,
			resps:      append([]respUnit{{http.StatusOK, controllers.CrewImportableResponse{}}}, errs(http.StatusBadRequest, http.StatusNotFound, http.StatusInternalServerError, http.StatusNotImplemented)...),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/crew/{memberId}/start", id: "startCrewMember", tag: "projects",
			summary:         "Start a chat session for one crew member; it knows who it is and the rest of the crew",
			pathParams:      []any{controllers.ProjectIDParam{}, controllers.CrewMemberIDParam{}},
			reqBody:         controllers.StartCrewMemberRequest{},
			optionalReqBody: true,
			resps:           append([]respUnit{{http.StatusCreated, controllers.StartCrewMemberResponse{}}}, errs(http.StatusBadRequest, http.StatusNotFound, http.StatusRequestEntityTooLarge, http.StatusConflict, http.StatusInternalServerError, http.StatusNotImplemented)...),
		},
	}
}
