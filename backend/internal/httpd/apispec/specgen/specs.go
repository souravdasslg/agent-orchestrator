package specgen

// Fork addition (Specs): OpenAPI operations and schema names for project specs.

import (
	"net/http"

	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
)

func init() {
	schemaNames["ControllersSpecHistoryResponse"] = "SpecHistoryResponse"
	schemaNames["SpecsSpecTree"] = "SpecTree"
	schemaNames["SpecsSpecTreeEntry"] = "SpecTreeEntry"
	schemaNames["SpecsPendingPlanSpecVersion"] = "PendingPlanSpecVersion"
	schemaNames["SpecsSpecFileDetail"] = "SpecFileDetail"
	schemaNames["SpecsSpecDoc"] = "SpecDoc"
	schemaNames["SpecsRequirement"] = "SpecRequirement"
	schemaNames["SpecsSection"] = "SpecSection"
	schemaNames["SpecsParseError"] = "SpecParseError"
	schemaNames["SpecsStatus"] = "SpecStatus"
	schemaNames["SpecsErrorCode"] = "SpecErrorCode"
	schemaNames["SpecsSpecVersionEntry"] = "SpecVersionEntry"
	schemaNames["SpecsSpecVersionContent"] = "SpecVersionContent"
	schemaNames["SpecsSpecDiffResult"] = "SpecDiffResult"
	schemaNames["SpecsCreateSpecInput"] = "CreateSpecRequest"
	schemaNames["SpecsUpdateSpecInput"] = "UpdateSpecRequest"
	schemaNames["SpecsSpecWriteResult"] = "SpecWriteResult"
	schemaNames["SpecsProposeSpecInput"] = "ProposeSpecRequest"
	schemaNames["SpecsProposalDecisionInput"] = "SpecProposalDecisionRequest"
	schemaNames["SpecsSpecProposalView"] = "SpecProposal"
	schemaNames["ControllersSpecProposalResponse"] = "SpecProposalResponse"
	schemaNames["ControllersListSpecProposalsResponse"] = "ListSpecProposalsResponse"
	schemaNames["SpecsLinkedPlanSummary"] = "SpecLinkedPlanSummary"
	schemaNames["SpecsDismissRecheckInput"] = "DismissSpecRecheckRequest"
	schemaNames["SpecsSpecExportResult"] = "SpecExportResponse"
	schemaNames["SpecsMoveCrewFeaturesResult"] = "MoveCrewFeaturesResponse"
	schemaNames["StoreSpecRequirementState"] = "SpecRequirementState"
}

func specsOperations() []operation {
	return []operation{
		{
			method:     http.MethodGet,
			path:       "/api/v1/projects/{id}/specs",
			id:         "getProjectSpecsTree",
			tag:        "projects",
			summary:    "List indexed project feature specs and repo sync status",
			pathParams: []any{controllers.ProjectIDParam{}},
			resps: []respUnit{
				{http.StatusOK, specs.SpecTree{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodGet,
			path:       "/api/v1/projects/{id}/specs/file",
			id:         "getProjectSpecFile",
			tag:        "projects",
			summary:    "Read one spec file with parsed metadata and raw Markdown",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.SpecPathQuery{}},
			resps: []respUnit{
				{http.StatusOK, specs.SpecFileDetail{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodGet,
			path:       "/api/v1/projects/{id}/specs/history",
			id:         "getProjectSpecHistory",
			tag:        "projects",
			summary:    "List git commit versions touching a spec file",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.SpecPathQuery{}},
			resps: []respUnit{
				{http.StatusOK, controllers.SpecHistoryResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodGet,
			path:       "/api/v1/projects/{id}/specs/version",
			id:         "getProjectSpecVersion",
			tag:        "projects",
			summary:    "Read a spec file as it existed at a given commit SHA",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.SpecVersionQuery{}},
			resps: []respUnit{
				{http.StatusOK, specs.SpecVersionContent{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodGet,
			path:       "/api/v1/projects/{id}/specs/diff",
			id:         "getProjectSpecDiff",
			tag:        "projects",
			summary:    "Read unified git diff between two versions of a spec file",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.SpecDiffQuery{}},
			resps: []respUnit{
				{http.StatusOK, specs.SpecDiffResult{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPut,
			path:       "/api/v1/projects/{id}/specs/file",
			id:         "updateProjectSpecFile",
			tag:        "projects",
			summary:    "Edit a spec file and commit it on the project branch (desktop app only)",
			pathParams: []any{controllers.ProjectIDParam{}},
			reqBody:    specs.UpdateSpecInput{},
			resps: []respUnit{
				{http.StatusOK, specs.SpecWriteResult{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusConflict, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/projects/{id}/specs",
			id:         "createProjectSpec",
			tag:        "projects",
			summary:    "Create a new feature spec file and commit it (desktop app only)",
			pathParams: []any{controllers.ProjectIDParam{}},
			reqBody:    specs.CreateSpecInput{},
			resps: []respUnit{
				{http.StatusOK, specs.SpecWriteResult{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusConflict, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodGet,
			path:       "/api/v1/projects/{id}/specs/events",
			id:         "streamProjectSpecEvents",
			tag:        "projects",
			summary:    "Stream live spec index change notifications",
			pathParams: []any{controllers.ProjectIDParam{}},
			resps: []respUnit{
				{http.StatusOK, ""},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
			contentTypes: map[int]string{http.StatusOK: "text/event-stream"},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/sessions/{sessionId}/specs/propose",
			id:         "proposeProjectSpec",
			tag:        "sessions",
			summary:    "Propose a new feature spec or edit an existing one from an agent session",
			pathParams: []any{controllers.SessionIDParam{}},
			reqBody:    specs.ProposeSpecInput{},
			resps: []respUnit{
				{http.StatusOK, controllers.SpecProposalResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodGet,
			path:       "/api/v1/projects/{id}/specs/proposals",
			id:         "listProjectSpecProposals",
			tag:        "projects",
			summary:    "List pending or decided spec proposals for a project with live diffs and staleness",
			pathParams: []any{controllers.ProjectIDParam{}, controllers.SpecProposalsQuery{}},
			resps: []respUnit{
				{http.StatusOK, controllers.ListSpecProposalsResponse{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/projects/{id}/specs/proposals/{proposalId}/accept",
			id:         "acceptProjectSpecProposal",
			tag:        "projects",
			summary:    "Accept and commit a pending spec proposal (desktop app only)",
			pathParams: []any{controllers.SpecProposalPathParam{}},
			resps: []respUnit{
				{http.StatusOK, controllers.SpecProposalResponse{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusConflict, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/projects/{id}/specs/proposals/{proposalId}/reject",
			id:         "rejectProjectSpecProposal",
			tag:        "projects",
			summary:    "Reject a pending spec proposal and notify the proposer (desktop app only)",
			pathParams: []any{controllers.SpecProposalPathParam{}},
			reqBody:    specs.ProposalDecisionInput{},
			resps: []respUnit{
				{http.StatusOK, controllers.SpecProposalResponse{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusConflict, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/projects/{id}/specs/proposals/{proposalId}/reply",
			id:         "replyProjectSpecProposal",
			tag:        "projects",
			summary:    "Send a reply back to a spec proposal's author (desktop app only)",
			pathParams: []any{controllers.SpecProposalPathParam{}},
			reqBody:    specs.ProposalDecisionInput{},
			resps: []respUnit{
				{http.StatusOK, controllers.SpecProposalResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/projects/{id}/specs/recheck/dismiss",
			id:         "dismissProjectSpecRecheck",
			tag:        "projects",
			summary:    "Dismiss a recheck flag on a feature or requirement (desktop app only)",
			pathParams: []any{controllers.ProjectIDParam{}},
			reqBody:    specs.DismissRecheckInput{},
			resps: []respUnit{
				{http.StatusOK, map[string]bool{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodGet,
			path:       "/api/v1/projects/{id}/specs/export",
			id:         "exportProjectSpecs",
			tag:        "projects",
			summary:    "Export all features, live requirement states, decisions, and changes as one Markdown file",
			pathParams: []any{controllers.ProjectIDParam{}},
			resps: []respUnit{
				{http.StatusOK, specs.SpecExportResult{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/projects/{id}/specs/move-crew-features",
			id:         "moveCrewFeaturesToSpecs",
			tag:        "projects",
			summary:    "Move existing crew F-n feature records to specs/features/ in one commit (desktop app only)",
			pathParams: []any{controllers.ProjectIDParam{}},
			resps: []respUnit{
				{http.StatusOK, specs.MoveCrewFeaturesResult{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusConflict, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
	}
}
