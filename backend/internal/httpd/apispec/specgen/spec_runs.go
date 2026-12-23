package specgen

// Fork addition (Specs): OpenAPI operations for runs in which agents write a project's specs.

import (
	"net/http"

	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/specrun"
)

func specRunOperations() []operation {
	errs := func(codes ...int) []respUnit {
		out := make([]respUnit, 0, len(codes)+2)
		for _, code := range append(codes, http.StatusNotFound, http.StatusInternalServerError) {
			out = append(out, respUnit{code, envelope.APIError{}})
		}
		return out
	}
	const base = "/api/v1/projects/{id}/specs/runs"
	onRun := func(path, id, summary string, body any) operation {
		return operation{
			method: http.MethodPost, path: base + "/{runId}/" + path, id: id, tag: "projects", summary: summary,
			pathParams: []any{controllers.SpecRunPathParam{}},
			reqBody:    body,
			resps:      append([]respUnit{{http.StatusOK, controllers.SpecRunResponse{}}}, errs(http.StatusBadRequest, http.StatusForbidden, http.StatusConflict)...),
		}
	}
	ofSession := func(path, id, summary string, body any) operation {
		return operation{
			method: http.MethodPost, path: "/api/v1/sessions/{sessionId}/specs/run/" + path, id: id, tag: "sessions", summary: summary,
			pathParams: []any{controllers.SessionIDParam{}},
			reqBody:    body,
			resps:      append([]respUnit{{http.StatusOK, specrun.Answer{}}}, errs(http.StatusBadRequest, http.StatusForbidden, http.StatusConflict)...),
		}
	}
	return []operation{
		{
			method: http.MethodPost, path: base, id: "startSpecRun", tag: "projects",
			summary:    "Let agents write the project's specs from its code; nothing is saved until the user keeps it",
			pathParams: []any{controllers.ProjectIDParam{}},
			reqBody:    specrun.StartInput{}, optionalReqBody: true,
			resps: append([]respUnit{{http.StatusOK, controllers.SpecRunResponse{}}}, errs(http.StatusBadRequest, http.StatusConflict)...),
		},
		{
			method: http.MethodGet, path: base + "/current", id: "getCurrentSpecRun", tag: "projects",
			summary:    "Get the run that was neither kept nor discarded, or what a new one would look like",
			pathParams: []any{controllers.ProjectIDParam{}},
			resps:      append([]respUnit{{http.StatusOK, controllers.CurrentSpecRunResponse{}}}, errs()...),
		},
		{
			method: http.MethodGet, path: base + "/{runId}/events", id: "streamSpecRunEvents", tag: "projects",
			summary:      "Replay the log of a run, then stream what its agents read and write",
			pathParams:   []any{controllers.SpecRunPathParam{}, controllers.SpecRunEventsQuery{}},
			resps:        append([]respUnit{{http.StatusOK, ""}}, errs()...),
			contentTypes: map[int]string{http.StatusOK: "text/event-stream"},
		},
		onRun("stop", "stopSpecRun", "End a run early; what is written can still be kept (user only)", nil),
		onRun("continue", "continueSpecRun", "Write what a stopped or failed run left open (user only)", nil),
		onRun("keep", "keepSpecRun", "Save the chosen features of a run, all or none (user only)", controllers.KeepSpecRunRequest{}),
		onRun("discard", "discardSpecRun", "Drop everything a run wrote (user only)", nil),
		{
			method: http.MethodPost, path: "/api/v1/sessions/{sessionId}/specs/generate", id: "generateSessionSpecs", tag: "sessions",
			summary:    "Let agents write the specs of a session's project from its code; nothing is saved until the user keeps it",
			pathParams: []any{controllers.SessionIDParam{}},
			reqBody:    specrun.StartInput{}, optionalReqBody: true,
			resps: append([]respUnit{{http.StatusOK, controllers.SpecRunResponse{}}}, errs(http.StatusBadRequest, http.StatusConflict)...),
		},
		ofSession("outline", "outlineSpecRun", "Hand in the features an agent found and get the first one to write", controllers.SpecRunOutlineRequest{}),
		ofSession("write", "writeSpecRunFeature", "Hand in the exact rules of a feature and get the next one", specrun.WriteInput{}),
	}
}
