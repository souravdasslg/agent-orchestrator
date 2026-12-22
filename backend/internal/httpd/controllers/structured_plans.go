// Fork addition (Plans): HTTP controller and DTOs for structured plans, steps, checks, and app-only approvals.
package controllers

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/aoagents/agent-orchestrator/backend/internal/access"
	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apispec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// StructuredPlansService defines the StructuredPlansService type.
type StructuredPlansService interface {
	ProposeStructuredPlan(ctx context.Context, sessionID domain.SessionID, input planviz.ProposeStructuredPlanInput) (domain.StructuredPlan, error)
	UpdateStructuredStep(ctx context.Context, sessionID domain.SessionID, stepID string, input planviz.StructuredStepActionInput) (domain.StructuredPlan, error)
	GetStructuredPlanCheckForSession(ctx context.Context, sessionID domain.SessionID, checkID string) (domain.StructuredPlanCheck, error)
	RecordStructuredCheckRun(ctx context.Context, sessionID domain.SessionID, checkID string, input planviz.StructuredCheckRunInput) (domain.StructuredPlanCheck, error)
	ClaimStructuredCheck(ctx context.Context, sessionID domain.SessionID, checkID string, input planviz.StructuredCheckClaimInput) (domain.StructuredPlanCheck, error)
	ApproveStructuredPlan(ctx context.Context, planID, secret string) (domain.StructuredPlan, error)
	DecideStructuredCheck(ctx context.Context, planID, checkID string, input planviz.StructuredCheckDecisionInput, secret string) (domain.StructuredPlanCheck, error)
	SendBackStructuredStep(ctx context.Context, planID, stepID string, input planviz.StructuredStepSendBackInput, secret string) (domain.StructuredPlan, error)
	GetStepEvidence(ctx context.Context, planID, stepID string) (planviz.StepEvidenceResponse, error)
	TriggerPlanReview(ctx context.Context, planID, secret string) (store.PlanReviewRecord, error)
	SubmitPlanReview(ctx context.Context, planID string, input planviz.PlanReviewSubmitInput, secret string) (store.PlanReviewRecord, error)
	SubmitPlanReviewFromSession(ctx context.Context, sessionID domain.SessionID, input planviz.PlanReviewSubmitInput) (store.PlanReviewRecord, error)
}

// PlanReviewResponse defines the PlanReviewResponse type.
type PlanReviewResponse struct {
	Review store.PlanReviewRecord `json:"review"`
}

// SessionStepPathParam defines the SessionStepPathParam type.
type SessionStepPathParam struct {
	SessionID string `path:"sessionId"`
	StepID    string `path:"stepId"`
}

// SessionCheckPathParam defines the SessionCheckPathParam type.
type SessionCheckPathParam struct {
	SessionID string `path:"sessionId"`
	CheckID   string `path:"checkId"`
}

// PlanCheckPathParam defines the PlanCheckPathParam type.
type PlanCheckPathParam struct {
	PlanID  string `path:"planId"`
	CheckID string `path:"checkId"`
}

// PlanStepPathParam defines the PlanStepPathParam type.
type PlanStepPathParam struct {
	PlanID string `path:"planId"`
	StepID string `path:"stepId"`
}

// StructuredPlanResponse defines the StructuredPlanResponse type.
type StructuredPlanResponse struct {
	Plan domain.StructuredPlan `json:"plan"`
}

// StructuredPlanCheckResponse defines the StructuredPlanCheckResponse type.
type StructuredPlanCheckResponse struct {
	Check domain.StructuredPlanCheck `json:"check"`
}

// StructuredPlansController defines the StructuredPlansController type.
type StructuredPlansController struct {
	Svc StructuredPlansService
}

// Register implements the Register operation.
func (c *StructuredPlansController) Register(r chi.Router) {
	r.Post("/sessions/{sessionId}/plan", c.propose)
	r.Post("/sessions/{sessionId}/plan/steps/{stepId}", c.updateStep)
	r.Get("/sessions/{sessionId}/plan/checks/{checkId}", c.getCheck)
	r.Post("/sessions/{sessionId}/plan/checks/{checkId}/runs", c.recordCheckRun)
	r.Post("/sessions/{sessionId}/plan/checks/{checkId}", c.claimCheck)
	r.Post("/plans/{planId}/approve", c.approve)
	r.Post("/plans/{planId}/checks/{checkId}/decide", c.decideCheck)
	r.Post("/plans/{planId}/steps/{stepId}/send-back", c.sendBackStep)
	r.Get("/plans/{planId}/steps/{stepId}/evidence", c.stepEvidence)
	r.Post("/plans/{planId}/review/trigger", c.triggerReview)
	r.Post("/plans/{planId}/review/submit", c.submitReview)
	r.Post("/sessions/{sessionId}/plan/review", c.submitSessionReview)
}

func requireDesktopUserCaller(w http.ResponseWriter, r *http.Request) (string, bool) {
	who := access.CallerFrom(r.Context())
	if who.Kind == access.CallerSession || who.Kind == access.CallerToken || caller.From(r.Context()) != "" {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", "PLAN_USER_ONLY", "Only the desktop app can perform this plan action", nil)
		return "", false
	}
	return strings.TrimSpace(r.Header.Get(CrewApprovalSecretHeader)), true
}

func decodeStructuredJSON(w http.ResponseWriter, r *http.Request, dst any, allowEmpty bool) bool {
	if r.Body == nil {
		if allowEmpty {
			return true
		}
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "BODY_REQUIRED", "Request body is required", nil)
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20))
	if err := dec.Decode(dst); err != nil {
		if allowEmpty && strings.Contains(err.Error(), "EOF") {
			return true
		}
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "INVALID_JSON", "Invalid JSON request body", nil)
		return false
	}
	return true
}

func (c *StructuredPlansController) propose(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/sessions/{sessionId}/plan")
		return
	}
	var req planviz.ProposeStructuredPlanInput
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	sid := domain.SessionID(strings.TrimSpace(chi.URLParam(r, "sessionId")))
	plan, err := c.Svc.ProposeStructuredPlan(r.Context(), sid, req)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, StructuredPlanResponse{Plan: plan})
}

func (c *StructuredPlansController) updateStep(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/sessions/{sessionId}/plan/steps/{stepId}")
		return
	}
	var req planviz.StructuredStepActionInput
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	sid := domain.SessionID(strings.TrimSpace(chi.URLParam(r, "sessionId")))
	stepID := strings.TrimSpace(chi.URLParam(r, "stepId"))
	plan, err := c.Svc.UpdateStructuredStep(r.Context(), sid, stepID, req)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, StructuredPlanResponse{Plan: plan})
}

func (c *StructuredPlansController) getCheck(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/sessions/{sessionId}/plan/checks/{checkId}")
		return
	}
	sid := domain.SessionID(strings.TrimSpace(chi.URLParam(r, "sessionId")))
	checkID := strings.TrimSpace(chi.URLParam(r, "checkId"))
	check, err := c.Svc.GetStructuredPlanCheckForSession(r.Context(), sid, checkID)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, StructuredPlanCheckResponse{Check: check})
}

func (c *StructuredPlansController) recordCheckRun(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/sessions/{sessionId}/plan/checks/{checkId}/runs")
		return
	}
	var req planviz.StructuredCheckRunInput
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	sid := domain.SessionID(strings.TrimSpace(chi.URLParam(r, "sessionId")))
	checkID := strings.TrimSpace(chi.URLParam(r, "checkId"))
	check, err := c.Svc.RecordStructuredCheckRun(r.Context(), sid, checkID, req)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, StructuredPlanCheckResponse{Check: check})
}

func (c *StructuredPlansController) claimCheck(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/sessions/{sessionId}/plan/checks/{checkId}")
		return
	}
	var req planviz.StructuredCheckClaimInput
	if !decodeStructuredJSON(w, r, &req, true) {
		return
	}
	sid := domain.SessionID(strings.TrimSpace(chi.URLParam(r, "sessionId")))
	checkID := strings.TrimSpace(chi.URLParam(r, "checkId"))
	check, err := c.Svc.ClaimStructuredCheck(r.Context(), sid, checkID, req)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, StructuredPlanCheckResponse{Check: check})
}

func (c *StructuredPlansController) approve(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/plans/{planId}/approve")
		return
	}
	secret, ok := requireDesktopUserCaller(w, r)
	if !ok {
		return
	}
	planID := strings.TrimSpace(chi.URLParam(r, "planId"))
	plan, err := c.Svc.ApproveStructuredPlan(r.Context(), planID, secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, StructuredPlanResponse{Plan: plan})
}

func (c *StructuredPlansController) decideCheck(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/plans/{planId}/checks/{checkId}/decide")
		return
	}
	secret, ok := requireDesktopUserCaller(w, r)
	if !ok {
		return
	}
	var req planviz.StructuredCheckDecisionInput
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	planID := strings.TrimSpace(chi.URLParam(r, "planId"))
	checkID := strings.TrimSpace(chi.URLParam(r, "checkId"))
	check, err := c.Svc.DecideStructuredCheck(r.Context(), planID, checkID, req, secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, StructuredPlanCheckResponse{Check: check})
}

func (c *StructuredPlansController) sendBackStep(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/plans/{planId}/steps/{stepId}/send-back")
		return
	}
	secret, ok := requireDesktopUserCaller(w, r)
	if !ok {
		return
	}
	var req planviz.StructuredStepSendBackInput
	if !decodeStructuredJSON(w, r, &req, true) {
		return
	}
	planID := strings.TrimSpace(chi.URLParam(r, "planId"))
	stepID := strings.TrimSpace(chi.URLParam(r, "stepId"))
	plan, err := c.Svc.SendBackStructuredStep(r.Context(), planID, stepID, req, secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, StructuredPlanResponse{Plan: plan})
}

func (c *StructuredPlansController) stepEvidence(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/plans/{planId}/steps/{stepId}/evidence")
		return
	}
	planID := strings.TrimSpace(chi.URLParam(r, "planId"))
	stepID := strings.TrimSpace(chi.URLParam(r, "stepId"))
	res, err := c.Svc.GetStepEvidence(r.Context(), planID, stepID)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *StructuredPlansController) triggerReview(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/plans/{planId}/review/trigger")
		return
	}
	secret, ok := requireDesktopUserCaller(w, r)
	if !ok {
		return
	}
	planID := strings.TrimSpace(chi.URLParam(r, "planId"))
	rec, err := c.Svc.TriggerPlanReview(r.Context(), planID, secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, PlanReviewResponse{Review: rec})
}

func (c *StructuredPlansController) submitReview(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/plans/{planId}/review/submit")
		return
	}
	secret, ok := requireDesktopUserCaller(w, r)
	if !ok {
		return
	}
	var req planviz.PlanReviewSubmitInput
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	planID := strings.TrimSpace(chi.URLParam(r, "planId"))
	rec, err := c.Svc.SubmitPlanReview(r.Context(), planID, req, secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, PlanReviewResponse{Review: rec})
}

func (c *StructuredPlansController) submitSessionReview(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/sessions/{sessionId}/plan/review")
		return
	}
	var req planviz.PlanReviewSubmitInput
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	sid := domain.SessionID(strings.TrimSpace(chi.URLParam(r, "sessionId")))
	rec, err := c.Svc.SubmitPlanReviewFromSession(r.Context(), sid, req)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, PlanReviewResponse{Review: rec})
}
