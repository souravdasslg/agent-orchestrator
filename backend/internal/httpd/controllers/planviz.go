// Fork addition (Plans): HTTP controller for GET /api/v1/plans,
// GET /api/v1/plans/{planId}, and SSE GET /api/v1/plans/events.
package controllers

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apispec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
)

// PlansService is the service boundary for the Plans HTTP controller.
type PlansService interface {
	List(ctx context.Context, projectID string, includeOlder bool, source string) ([]planviz.PlanSummary, error)
	Get(ctx context.Context, planID string) (planviz.PlanDetail, bool, error)
	Subscribe(includeExternal bool) (<-chan planviz.Event, func())
}

// PlanIDParam identifies a plan in path parameters.
type PlanIDParam struct {
	PlanID string `path:"planId"`
}

// PlansQuery holds optional filters for GET /api/v1/plans.
type PlansQuery struct {
	Project string `query:"project" description:"Optional project ID filter"`
	Older   string `query:"older" description:"Set to 1 to include Claude Code plans older than 24 hours"`
	Source  string `query:"source" enum:"ao,all" description:"Optional source scope: ao (AO plans only) or all (includes Claude Code)"`
}

// PlansEventsQuery holds optional scope for GET /api/v1/plans/events.
type PlansEventsQuery struct {
	Source string `query:"source" enum:"ao,all" description:"Stream scope: ao (AO plans only) or all (holds Claude Code watcher open)"`
}

// ListPlansResponse is the response envelope for GET /api/v1/plans.
type ListPlansResponse struct {
	Plans []planviz.PlanSummary `json:"plans"`
}

// PlanDetailResponse is the response body for GET /api/v1/plans/{planId}.
type PlanDetailResponse struct {
	planviz.PlanDetail
}

// PlansController serves /api/v1/plans routes.
type PlansController struct {
	Svc PlansService
}

// Register mounts the bounded REST routes for Plans.
func (c *PlansController) Register(r chi.Router) {
	r.Get("/plans", c.list)
	r.Get("/plans/{planId}", c.get)
}

// RegisterStream mounts the long-lived SSE event stream outside the REST timeout middleware.
func (c *PlansController) RegisterStream(r chi.Router) {
	r.Get("/plans/events", c.stream)
}

func (c *PlansController) list(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/plans")
		return
	}
	project := strings.TrimSpace(r.URL.Query().Get("project"))
	olderRaw := strings.TrimSpace(r.URL.Query().Get("older"))
	includeOlder := olderRaw == "1" || strings.EqualFold(olderRaw, "true")
	source := strings.TrimSpace(r.URL.Query().Get("source"))

	plans, err := c.Svc.List(r.Context(), project, includeOlder, source)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	if plans == nil {
		plans = []planviz.PlanSummary{}
	}
	envelope.WriteJSON(w, http.StatusOK, ListPlansResponse{Plans: plans})
}

func (c *PlansController) get(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/plans/{planId}")
		return
	}
	planID := strings.TrimSpace(chi.URLParam(r, "planId"))
	if planID == "" {
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "PLAN_ID_REQUIRED", "planId is required", nil)
		return
	}
	detail, found, err := c.Svc.Get(r.Context(), planID)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	if !found {
		envelope.WriteAPIError(w, r, http.StatusNotFound, "not_found", "PLAN_NOT_FOUND", fmt.Sprintf("Unknown plan %q", planID), nil)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, PlanDetailResponse{PlanDetail: detail})
}

func (c *PlansController) stream(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/plans/events")
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		envelope.WriteAPIError(w, r, http.StatusInternalServerError, "internal", "SSE_UNSUPPORTED", "Streaming is not supported by this server", nil)
		return
	}
	includeExternal := strings.TrimSpace(r.URL.Query().Get("source")) == planviz.SourceScopeAll
	ch, unsubscribe := c.Svc.Subscribe(includeExternal)
	defer unsubscribe()

	h := w.Header()
	h.Set("Content-Type", "text/event-stream; charset=utf-8")
	h.Set("Cache-Control", "no-cache")
	h.Set("Connection", "keep-alive")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	if _, err := fmt.Fprint(w, "event: ready\ndata: {}\n\n"); err != nil {
		return
	}
	flusher.Flush()

	heartbeat := time.NewTicker(10 * time.Second)
	defer heartbeat.Stop()

	for {
		select {
		case <-heartbeat.C:
			if _, err := fmt.Fprint(w, "event: heartbeat\ndata: {}\n\n"); err != nil {
				return
			}
			flusher.Flush()
		case <-r.Context().Done():
			return
		case ev, ok := <-ch:
			if !ok {
				return
			}
			payload, err := json.Marshal(ev)
			if err != nil {
				continue
			}
			if _, err := fmt.Fprintf(w, "event: plans_changed\ndata: %s\n\n", payload); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}
