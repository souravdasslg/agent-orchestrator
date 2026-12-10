// Fork addition (Map): OpenAPI operations and schema names for /api/v1/projects/{id}/codemap*.
package specgen

import (
	"net/http"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
)

func init() {
	codemapSchemas := map[string]string{
		"CodemapOverviewResponse":               "CodemapOverviewResponse",
		"CodemapBuildProgress":                  "CodemapBuildProgress",
		"CodemapLayerDef":                       "CodemapLayerDef",
		"CodemapOverviewGroup":                  "CodemapOverviewGroup",
		"CodemapRollupRecord":                   "CodemapRollupRecord",
		"CodemapOutsideNode":                    "CodemapOutsideNode",
		"CodemapUnreadFolder":                   "CodemapUnreadFolder",
		"CodemapLayerRule":                      "CodemapLayerRule",
		"CodemapGroupPackagesResponse":          "CodemapGroupPackagesResponse",
		"CodemapPackageSummary":                 "CodemapPackageSummary",
		"CodemapFileSummary":                    "CodemapFileSummary",
		"CodemapEvidenceRecord":                 "CodemapEvidenceRecord",
		"CodemapNodeFocusResponse":              "CodemapNodeFocusResponse",
		"CodemapNodeRecord":                     "CodemapNodeRecord",
		"CodemapFocusNeighbor":                  "CodemapFocusNeighbor",
		"CodemapFocusSnippetLine":               "CodemapFocusSnippetLine",
		"CodemapDataQuerySummary":               "CodemapDataQuerySummary",
		"CodemapDataViewResponse":               "CodemapDataViewResponse",
		"CodemapDataTableSummary":               "CodemapDataTableSummary",
		"CodemapSearchHit":                      "CodemapSearchHit",
		"CodemapTraceResponse":                  "CodemapTraceResponse",
		"CodemapTraceHop":                       "CodemapTraceHop",
		"CodemapChangesResponse":                "CodemapChangesResponse",
		"CodemapChangesGroup":                   "CodemapChangesGroup",
		"CodemapChangesFile":                    "CodemapChangesFile",
		"CodemapCrewOverlayResponse":            "CodemapCrewOverlayResponse",
		"CodemapCrewMemberMark":                 "CodemapCrewMemberMark",
		"CodemapCrewPenSegment":                 "CodemapCrewPenSegment",
		"ControllersCodemapSearchResponse":      "CodemapSearchResponse",
		"ControllersCodemapUpdateRulesRequest":  "CodemapUpdateRulesRequest",
		"ControllersCodemapCheckoutQuery":       "CodemapCheckoutQuery",
		"ControllersCodemapGroupParam":          "CodemapGroupParam",
		"ControllersCodemapNodeParam":           "CodemapNodeParam",
		"ControllersCodemapSearchQuery":         "CodemapSearchQuery",
		"ControllersCodemapTraceQuery":          "CodemapTraceQuery",
		"ControllersCodemapChangesQuery":        "CodemapChangesQuery",
	}
	for k, v := range codemapSchemas {
		schemaNames[k] = v
	}
}

func codemapResps(status int, body any, extra ...int) []respUnit {
	codes := append([]int{http.StatusBadRequest, http.StatusNotFound, http.StatusInternalServerError, http.StatusNotImplemented}, extra...)
	out := make([]respUnit, 0, 1+len(codes))
	out = append(out, respUnit{status, body})
	for _, code := range codes {
		out = append(out, respUnit{code, envelope.APIError{}})
	}
	return out
}

func codemapOperations() []operation {
	base := []any{controllers.ProjectIDParam{}, controllers.CodemapCheckoutQuery{}}
	return []operation{
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/codemap", id: "getCodemapOverview", tag: "projects",
			summary:    "Read the codemap overview: layers, groups, rollups, outside systems, and build state",
			pathParams: base,
			resps:      codemapResps(http.StatusOK, codemap.OverviewResponse{}),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/codemap/groups/{group}", id: "getCodemapGroup", tag: "projects",
			summary:    "Read packages and files inside one codemap group",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.CodemapGroupParam{}, controllers.CodemapCheckoutQuery{}},
			resps:      codemapResps(http.StatusOK, codemap.GroupPackagesResponse{}),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/codemap/nodes/{node}", id: "getCodemapNode", tag: "projects",
			summary:    "Focus on one codemap symbol, file, or package with callers, calls, and evidence",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.CodemapNodeParam{}, controllers.CodemapCheckoutQuery{}},
			resps:      codemapResps(http.StatusOK, codemap.NodeFocusResponse{}),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/codemap/data", id: "getCodemapData", tag: "projects",
			summary:    "Read SQL tables, sqlc queries, and store callers",
			pathParams: base,
			resps:      codemapResps(http.StatusOK, codemap.DataViewResponse{}),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/codemap/search", id: "searchCodemap", tag: "projects",
			summary:    "Search codemap tables, queries, routes, symbols, and files",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.CodemapSearchQuery{}},
			resps:      codemapResps(http.StatusOK, controllers.CodemapSearchResponse{}),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/codemap/trace", id: "traceCodemap", tag: "projects",
			summary:    "Trace a request end to end across layers from a starting symbol, route, IPC, or table",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.CodemapTraceQuery{}},
			resps:      codemapResps(http.StatusOK, codemap.TraceResponse{}),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/codemap/changes", id: "getCodemapChanges", tag: "projects",
			summary:    "Read changed packages and reverse-import blast radius against a base ref",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.CodemapChangesQuery{}},
			resps:      codemapResps(http.StatusOK, codemap.ChangesResponse{}),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/codemap/crew/{jobId}", id: "getCodemapCrewOverlay", tag: "projects",
			summary:    "Read a crew job's member file marks and pen timeline for the codemap overlay",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.CrewJobIDParam{}, controllers.CodemapCheckoutQuery{}},
			resps:      codemapResps(http.StatusOK, codemap.CrewOverlayResponse{}),
		},
		{
			method: http.MethodPut, path: "/api/v1/projects/{id}/codemap/rules", id: "putCodemapRules", tag: "projects",
			summary:    "Replace user layer override rules and recompute rollups",
			pathParams: base,
			reqBody:    controllers.CodemapUpdateRulesRequest{},
			resps:      codemapResps(http.StatusOK, codemap.OverviewResponse{}),
		},
		{
			method: http.MethodPost, path: "/api/v1/projects/{id}/codemap/rebuild", id: "rebuildCodemap", tag: "projects",
			summary:    "Rebuild a project checkout's codemap from scratch while keeping user rules",
			pathParams: base,
			resps:      codemapResps(http.StatusOK, codemap.OverviewResponse{}),
		},
		{
			method: http.MethodGet, path: "/api/v1/projects/{id}/codemap/events", id: "streamCodemapEvents", tag: "projects",
			summary:    "Stream live codemap build progress and incremental update events",
			pathParams: []any{controllers.ProjectIDParam{}},
			resps: []respUnit{
				{http.StatusOK, ""},
				{http.StatusInternalServerError, envelope.APIError{}},
				{http.StatusNotImplemented, envelope.APIError{}},
			},
			contentTypes: map[int]string{http.StatusOK: "text/event-stream"},
		},
	}
}
