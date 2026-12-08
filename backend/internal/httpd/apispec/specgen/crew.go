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

// crewOperations declares a project's crew: its members, the agent files it
// can take in, and starting one member's session.
func crewOperations() []operation {
	project := []any{controllers.ProjectIDParam{}}
	return []operation{
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/crew", id: "listCrew", tag: "projects",
			summary:    "List a project's crew in order: what it saved, or the five defaults",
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
	}
}
