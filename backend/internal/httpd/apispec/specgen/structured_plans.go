package specgen

// Fork addition (Plans): OpenAPI operations and schema names for structured plans.

import (
	"net/http"

	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
)

func registerStructuredPlanSchemas() {
	pairs := [][2]string{
		{"ControllersStructuredPlanResponse", "StructuredPlanResponse"},
		{"ControllersStructuredPlanCheckResponse", "StructuredPlanCheckResponse"},
		{"PlanvizProposeStructuredPlanInput", "ProposeStructuredPlanRequest"},
		{"PlanvizProposeStructuredPlanFeatureInput", "ProposeStructuredPlanFeatureRequest"},
		{"PlanvizProposeStructuredPlanStepInput", "ProposeStructuredPlanStepRequest"},
		{"PlanvizProposeStructuredPlanCheckInput", "ProposeStructuredPlanCheckRequest"},
		{"PlanvizStructuredStepActionInput", "StructuredStepActionRequest"},
		{"PlanvizStructuredCheckRunInput", "StructuredCheckRunRequest"},
		{"PlanvizStructuredCheckClaimInput", "StructuredCheckClaimRequest"},
		{"PlanvizStructuredCheckDecisionInput", "StructuredCheckDecisionRequest"},
		{"PlanvizStructuredStepSendBackInput", "StructuredStepSendBackRequest"},
		{"DomainStructuredPlan", "StructuredPlan"},
		{"DomainStructuredPlanFeature", "StructuredPlanFeature"},
		{"DomainStructuredPlanStep", "StructuredPlanStep"},
		{"DomainStructuredPlanCheck", "StructuredPlanCheck"},
		{"DomainStructuredPlanCheckEvidence", "StructuredPlanCheckEvidence"},
		{"DomainStructuredPlanState", "StructuredPlanState"},
		{"DomainStructuredPlanFeatureRelation", "StructuredPlanFeatureRelation"},
		{"DomainStructuredPlanStepState", "StructuredPlanStepState"},
		{"DomainStructuredPlanCheckKind", "StructuredPlanCheckKind"},
		{"DomainStructuredPlanCheckState", "StructuredPlanCheckState"},
		{"PlanvizStepEvidenceResponse", "StepEvidenceResponse"},
		{"PlanvizStepEvidenceItem", "StepEvidenceItem"},
		{"PlanvizPlanReviewSubmitInput", "PlanReviewSubmitRequest"},
		{"ControllersPlanReviewResponse", "PlanReviewResponse"},
		{"StorePlanReviewRecord", "PlanReviewRecord"},
		{"StorePlanReviewNote", "PlanReviewNote"},
	}
	for _, p := range pairs {
		schemaNames[p[0]] = p[1]
	}
}

func init() {
	registerStructuredPlanSchemas()
}

func structuredPlansOperations() []operation {
	return []operation{
		{
			method:     http.MethodPost,
			path:       "/api/v1/sessions/{sessionId}/plan",
			id:         "proposeStructuredPlan",
			tag:        "sessions",
			summary:    "Propose or revise a structured plan with features, steps, and checks",
			pathParams: []any{controllers.SessionIDParam{}},
			reqBody:    planviz.ProposeStructuredPlanInput{},
			resps: []respUnit{
				{http.StatusOK, controllers.StructuredPlanResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/sessions/{sessionId}/plan/steps/{stepId}",
			id:         "updateStructuredPlanStep",
			tag:        "sessions",
			summary:    "Mark a structured plan step as started or ran",
			pathParams: []any{controllers.SessionStepPathParam{}},
			reqBody:    planviz.StructuredStepActionInput{},
			resps: []respUnit{
				{http.StatusOK, controllers.StructuredPlanResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodGet,
			path:       "/api/v1/sessions/{sessionId}/plan/checks/{checkId}",
			id:         "getStructuredPlanCheck",
			tag:        "sessions",
			summary:    "Read one check definition owned by the session's step",
			pathParams: []any{controllers.SessionCheckPathParam{}},
			resps: []respUnit{
				{http.StatusOK, controllers.StructuredPlanCheckResponse{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/sessions/{sessionId}/plan/checks/{checkId}/runs",
			id:         "recordStructuredPlanCheckRun",
			tag:        "sessions",
			summary:    "Record a command check run from ao plan run",
			pathParams: []any{controllers.SessionCheckPathParam{}},
			reqBody:    planviz.StructuredCheckRunInput{},
			resps: []respUnit{
				{http.StatusOK, controllers.StructuredPlanCheckResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/sessions/{sessionId}/plan/checks/{checkId}",
			id:         "claimStructuredPlanCheck",
			tag:        "sessions",
			summary:    "Claim a structured plan check ran and match evidence",
			pathParams: []any{controllers.SessionCheckPathParam{}},
			reqBody:    planviz.StructuredCheckClaimInput{},
			resps: []respUnit{
				{http.StatusOK, controllers.StructuredPlanCheckResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/plans/{planId}/approve",
			id:         "approveStructuredPlan",
			tag:        "sessions",
			summary:    "Approve a structured plan or pending plan change (desktop app only)",
			pathParams: []any{controllers.PlanIDParam{}},
			resps: []respUnit{
				{http.StatusOK, controllers.StructuredPlanResponse{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/plans/{planId}/checks/{checkId}/decide",
			id:         "decideStructuredPlanCheck",
			tag:        "sessions",
			summary:    "Accept anyway or manually tick a plan check (desktop app only)",
			pathParams: []any{controllers.PlanCheckPathParam{}},
			reqBody:    planviz.StructuredCheckDecisionInput{},
			resps: []respUnit{
				{http.StatusOK, controllers.StructuredPlanCheckResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/plans/{planId}/steps/{stepId}/send-back",
			id:         "sendBackStructuredPlanStep",
			tag:        "sessions",
			summary:    "Send a failed step back to its owner for another pass (desktop app only)",
			pathParams: []any{controllers.PlanStepPathParam{}},
			reqBody:    planviz.StructuredStepSendBackInput{},
			resps: []respUnit{
				{http.StatusOK, controllers.StructuredPlanResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusForbidden, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodGet,
			path:       "/api/v1/plans/{planId}/steps/{stepId}/evidence",
			id:         "getStructuredPlanStepEvidence",
			tag:        "sessions",
			summary:    "Read commands, file diffs, commits, check runs, and cost in a step's time window",
			pathParams: []any{controllers.PlanStepPathParam{}},
			resps: []respUnit{
				{http.StatusOK, planviz.StepEvidenceResponse{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/plans/{planId}/review/trigger",
			id:         "triggerStructuredPlanReview",
			tag:        "sessions",
			summary:    "Start a read-only reviewer pass comparing the implementation against the approved plan",
			pathParams: []any{controllers.PlanIDParam{}},
			resps: []respUnit{
				{http.StatusOK, controllers.PlanReviewResponse{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/plans/{planId}/review/submit",
			id:         "submitStructuredPlanReview",
			tag:        "sessions",
			summary:    "Submit a plan reviewer verdict and notes for a plan",
			pathParams: []any{controllers.PlanIDParam{}},
			reqBody:    planviz.PlanReviewSubmitInput{},
			resps: []respUnit{
				{http.StatusOK, controllers.PlanReviewResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodPost,
			path:       "/api/v1/sessions/{sessionId}/plan/review",
			id:         "submitSessionPlanReview",
			tag:        "sessions",
			summary:    "Submit a plan reviewer verdict from a reviewer session",
			pathParams: []any{controllers.SessionIDParam{}},
			reqBody:    planviz.PlanReviewSubmitInput{},
			resps: []respUnit{
				{http.StatusOK, controllers.PlanReviewResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
			},
		},
	}
}
