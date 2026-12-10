package specgen

// Fork addition (Plans): OpenAPI operations and schema names for /api/v1/plans.

import (
	"net/http"

	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
)

func init() {
	schemaNames["ControllersListPlansResponse"] = "ListPlansResponse"
	schemaNames["ControllersPlanDetailResponse"] = "PlanDetailResponse"
	schemaNames["PlanvizPlanSummary"] = "PlanSummary"
	schemaNames["PlanvizPlanDetail"] = "PlanDetail"
	schemaNames["PlanvizTimedStep"] = "PlanTimedStep"
	schemaNames["PlanvizStepOwner"] = "PlanStepOwner"
	schemaNames["PlanvizMemberFace"] = "PlanMemberFace"
	schemaNames["PlanvizPenHolder"] = "PlanPenHolder"
	schemaNames["PlanvizPlanHandoff"] = "PlanHandoff"
	schemaNames["PlanvizPlanStage"] = "PlanStage"
	schemaNames["PlanvizPlanStageItem"] = "PlanStageItem"
	schemaNames["PlanvizPlanEdge"] = "PlanEdge"
	schemaNames["PlanvizRoomNote"] = "PlanRoomNote"
	schemaNames["PlanvizRevisionSummary"] = "PlanRevisionSummary"
	schemaNames["PlanvizStepStatus"] = "PlanStepStatus"
	schemaNames["PlanvizPlanSource"] = "PlanSource"
	schemaNames["PlanvizPlanState"] = "PlanState"
}

func planvizOperations() []operation {
	return []operation{
		{
			method:     http.MethodGet,
			path:       "/api/v1/plans",
			id:         "listPlans",
			tag:        "sessions",
			summary:    "List active AO session plans, crew job plans, and Claude Code plans",
			pathParams: []any{controllers.PlansQuery{}},
			resps: []respUnit{
				{http.StatusOK, controllers.ListPlansResponse{}},
				{http.StatusInternalServerError, envelope.APIError{}},
				{http.StatusNotImplemented, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodGet,
			path:       "/api/v1/plans/{planId}",
			id:         "getPlan",
			tag:        "sessions",
			summary:    "Read one plan with step timings, revisions, handoffs, stages, or dependency edges",
			pathParams: []any{controllers.PlanIDParam{}},
			resps: []respUnit{
				{http.StatusOK, controllers.PlanDetailResponse{}},
				{http.StatusBadRequest, envelope.APIError{}},
				{http.StatusNotFound, envelope.APIError{}},
				{http.StatusInternalServerError, envelope.APIError{}},
				{http.StatusNotImplemented, envelope.APIError{}},
			},
		},
		{
			method:     http.MethodGet,
			path:       "/api/v1/plans/events",
			id:         "streamPlanEvents",
			tag:        "sessions",
			summary:    "Stream live plan change notifications (plans_changed)",
			pathParams: []any{controllers.PlansEventsQuery{}},
			resps: []respUnit{
				{http.StatusOK, ""},
				{http.StatusInternalServerError, envelope.APIError{}},
				{http.StatusNotImplemented, envelope.APIError{}},
			},
			contentTypes: map[int]string{http.StatusOK: "text/event-stream"},
		},
	}
}
