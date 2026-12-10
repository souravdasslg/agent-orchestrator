// Fork addition (Map): HTTP controller and DTOs for /api/v1/projects/{id}/codemap*.
package controllers

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apispec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
)

// CodemapService is the controller-facing codemap contract.
type CodemapService interface {
	Overview(ctx context.Context, projectID, checkout string) (codemap.OverviewResponse, error)
	GroupPackages(ctx context.Context, projectID, checkout, groupID string) (codemap.GroupPackagesResponse, error)
	NodeFocus(ctx context.Context, projectID, checkout, nodeID string) (codemap.NodeFocusResponse, error)
	DataView(ctx context.Context, projectID, checkout string) (codemap.DataViewResponse, error)
	Search(ctx context.Context, projectID, checkout, query string, limit int) ([]codemap.SearchHit, error)
	Trace(ctx context.Context, projectID, checkout, from, to string) (codemap.TraceResponse, error)
	Changes(ctx context.Context, projectID, checkout, base string) (codemap.ChangesResponse, error)
	CrewOverlay(ctx context.Context, projectID, checkout, jobID string) (codemap.CrewOverlayResponse, error)
	UpdateRules(ctx context.Context, projectID, checkout string, rules []codemap.LayerRule) (codemap.OverviewResponse, error)
	Rebuild(ctx context.Context, projectID, checkout string) (codemap.OverviewResponse, error)
	Subscribe(projectID string) (<-chan codemap.Event, func())
}

// CodemapController owns the /projects/{id}/codemap routes.
type CodemapController struct {
	Svc CodemapService
}

// Register mounts bounded codemap REST routes on r.
func (c *CodemapController) Register(r chi.Router) {
	r.Get("/projects/{id}/codemap", c.overview)
	r.Get("/projects/{id}/codemap/groups/{group}", c.groupPackages)
	r.Get("/projects/{id}/codemap/nodes/{node}", c.nodeFocus)
	r.Get("/projects/{id}/codemap/data", c.dataView)
	r.Get("/projects/{id}/codemap/search", c.search)
	r.Get("/projects/{id}/codemap/trace", c.trace)
	r.Get("/projects/{id}/codemap/changes", c.changes)
	r.Get("/projects/{id}/codemap/crew/{jobId}", c.crewOverlay)
	r.Put("/projects/{id}/codemap/rules", c.updateRules)
	r.Post("/projects/{id}/codemap/rebuild", c.rebuild)
}

// RegisterStream mounts the long-lived codemap SSE stream outside the REST timeout middleware.
func (c *CodemapController) RegisterStream(r chi.Router) {
	r.Get("/projects/{id}/codemap/events", c.events)
}

// --- OpenAPI params & DTOs ---

// CodemapCheckoutQuery selects an optional worktree checkout path.
type CodemapCheckoutQuery struct {
	Checkout string `query:"checkout"`
}

// CodemapGroupParam identifies an overview group path parameter.
type CodemapGroupParam struct {
	Group string `path:"group"`
}

// CodemapNodeParam identifies a graph node path parameter.
type CodemapNodeParam struct {
	Node string `path:"node"`
}

// CodemapSearchQuery defines query parameters for FTS5 codemap search.
type CodemapSearchQuery struct {
	Checkout string `query:"checkout"`
	Q        string `query:"q"`
	Limit    int    `query:"limit"`
}

// CodemapTraceQuery defines query parameters for request trace lookup.
type CodemapTraceQuery struct {
	Checkout string `query:"checkout"`
	From     string `query:"from"`
	To       string `query:"to"`
}

// CodemapChangesQuery defines query parameters for branch diff and blast radius.
type CodemapChangesQuery struct {
	Checkout string `query:"checkout"`
	Base     string `query:"base"`
}

// CodemapSearchResponse wraps ranked FTS5 search results.
type CodemapSearchResponse struct {
	Query string              `json:"query"`
	Hits  []codemap.SearchHit `json:"hits"`
}

// CodemapUpdateRulesRequest replaces user-defined folder-to-layer rules.
type CodemapUpdateRulesRequest struct {
	Rules []codemap.LayerRule `json:"rules"`
}

// --- Handlers ---

func (c *CodemapController) overview(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/codemap")
		return
	}
	res, err := c.Svc.Overview(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("checkout"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *CodemapController) groupPackages(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/codemap/groups/{group}")
		return
	}
	groupID := decodeCodemapParam(chi.URLParam(r, "group"))
	if groupID == "" {
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "CODEMAP_GROUP_REQUIRED", "Group id is required", nil)
		return
	}
	res, err := c.Svc.GroupPackages(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("checkout"), groupID)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *CodemapController) nodeFocus(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/codemap/nodes/{node}")
		return
	}
	nodeID := decodeCodemapParam(chi.URLParam(r, "node"))
	if nodeID == "" {
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "CODEMAP_NODE_REQUIRED", "Node id is required", nil)
		return
	}
	res, err := c.Svc.NodeFocus(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("checkout"), nodeID)
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			envelope.WriteAPIError(w, r, http.StatusNotFound, "not_found", "CODEMAP_NODE_NOT_FOUND", err.Error(), nil)
			return
		}
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *CodemapController) dataView(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/codemap/data")
		return
	}
	res, err := c.Svc.DataView(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("checkout"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *CodemapController) search(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/codemap/search")
		return
	}
	q := r.URL.Query().Get("q")
	limit := 30
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 && n <= 200 {
			limit = n
		}
	}
	hits, err := c.Svc.Search(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("checkout"), q, limit)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	if hits == nil {
		hits = []codemap.SearchHit{}
	}
	envelope.WriteJSON(w, http.StatusOK, CodemapSearchResponse{Query: q, Hits: hits})
}

func (c *CodemapController) trace(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/codemap/trace")
		return
	}
	res, err := c.Svc.Trace(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("checkout"), r.URL.Query().Get("from"), r.URL.Query().Get("to"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *CodemapController) changes(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/codemap/changes")
		return
	}
	res, err := c.Svc.Changes(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("checkout"), r.URL.Query().Get("base"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *CodemapController) crewOverlay(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/codemap/crew/{jobId}")
		return
	}
	res, err := c.Svc.CrewOverlay(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("checkout"), chi.URLParam(r, "jobId"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *CodemapController) updateRules(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "PUT", "/api/v1/projects/{id}/codemap/rules")
		return
	}
	var req CodemapUpdateRulesRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "INVALID_JSON", "Invalid JSON body", nil)
		return
	}
	res, err := c.Svc.UpdateRules(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("checkout"), req.Rules)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *CodemapController) rebuild(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/codemap/rebuild")
		return
	}
	res, err := c.Svc.Rebuild(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("checkout"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *CodemapController) events(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/codemap/events")
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		envelope.WriteAPIError(w, r, http.StatusInternalServerError, "internal", "SSE_UNSUPPORTED", "Streaming is not supported by this server", nil)
		return
	}
	ch, unsub := c.Svc.Subscribe(chi.URLParam(r, "id"))
	defer unsub()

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
			data, err := json.Marshal(ev)
			if err != nil {
				continue
			}
			evName := ev.Kind
			if evName == "" {
				evName = "updated"
			}
			if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", evName, data); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func decodeCodemapParam(raw string) string {
	raw = strings.TrimSpace(raw)
	if unescaped, err := url.PathUnescape(raw); err == nil {
		return strings.TrimSpace(unescaped)
	}
	return raw
}
