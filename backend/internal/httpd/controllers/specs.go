// Fork addition (Specs): HTTP controller for project spec tree, file, history, version, diff, writes, and SSE.
package controllers

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/aoagents/agent-orchestrator/backend/internal/access"
	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apispec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
)

type SpecsService interface {
	GetTree(ctx context.Context, projectID string) (specs.SpecTree, error)
	GetFile(ctx context.Context, projectID, relPath string) (specs.SpecFileDetail, error)
	GetHistory(ctx context.Context, projectID, relPath string) ([]specs.SpecVersionEntry, error)
	GetVersion(ctx context.Context, projectID, relPath, sha string) (specs.SpecVersionContent, error)
	GetDiff(ctx context.Context, projectID, relPath, fromSHA, toSHA string) (specs.SpecDiffResult, error)
	CreateFeature(ctx context.Context, projectID string, input specs.CreateSpecInput, secret string) (specs.SpecWriteResult, error)
	UpdateFeature(ctx context.Context, projectID string, input specs.UpdateSpecInput, secret string) (specs.SpecWriteResult, error)
	Subscribe(projectID string) (<-chan specs.SpecEvent, func())
}

type SpecPathQuery struct {
	Path string `query:"path" description:"Repository-relative spec path (specs/features/<area>/<slug>.md)"`
}

type SpecVersionQuery struct {
	Path string `query:"path" description:"Repository-relative spec path"`
	SHA  string `query:"sha" description:"Git commit SHA"`
}

type SpecDiffQuery struct {
	Path string `query:"path" description:"Repository-relative spec path"`
	From string `query:"from" description:"Base commit SHA (empty diffs against empty tree)"`
	To   string `query:"to" description:"Target commit SHA (defaults to HEAD)"`
}

type SpecHistoryResponse struct {
	Path     string                   `json:"path"`
	Versions []specs.SpecVersionEntry `json:"versions"`
}

type SpecsController struct {
	Svc SpecsService
}

func (c *SpecsController) Register(r chi.Router) {
	r.Get("/projects/{id}/specs", c.tree)
	r.Get("/projects/{id}/specs/file", c.file)
	r.Get("/projects/{id}/specs/history", c.history)
	r.Get("/projects/{id}/specs/version", c.version)
	r.Get("/projects/{id}/specs/diff", c.diff)
	r.Put("/projects/{id}/specs/file", c.updateFile)
	r.Post("/projects/{id}/specs", c.create)
}

func (c *SpecsController) RegisterStream(r chi.Router) {
	r.Get("/projects/{id}/specs/events", c.events)
}

func requireDesktopSpecUser(w http.ResponseWriter, r *http.Request) (string, bool) {
	who := access.CallerFrom(r.Context())
	if who.Kind == access.CallerSession || who.Kind == access.CallerToken || caller.From(r.Context()) != "" {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", "SPEC_USER_ONLY", "Only the desktop app can modify specs directly", nil)
		return "", false
	}
	return strings.TrimSpace(r.Header.Get(CrewApprovalSecretHeader)), true
}

func (c *SpecsController) tree(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/projects/{id}/specs")
		return
	}
	res, err := c.Svc.GetTree(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *SpecsController) file(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/projects/{id}/specs/file")
		return
	}
	res, err := c.Svc.GetFile(r.Context(), chi.URLParam(r, "id"), strings.TrimSpace(r.URL.Query().Get("path")))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *SpecsController) history(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/projects/{id}/specs/history")
		return
	}
	relPath := strings.TrimSpace(r.URL.Query().Get("path"))
	versions, err := c.Svc.GetHistory(r.Context(), chi.URLParam(r, "id"), relPath)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, SpecHistoryResponse{Path: relPath, Versions: versions})
}

func (c *SpecsController) version(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/projects/{id}/specs/version")
		return
	}
	q := r.URL.Query()
	res, err := c.Svc.GetVersion(r.Context(), chi.URLParam(r, "id"), strings.TrimSpace(q.Get("path")), strings.TrimSpace(q.Get("sha")))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *SpecsController) diff(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/projects/{id}/specs/diff")
		return
	}
	q := r.URL.Query()
	res, err := c.Svc.GetDiff(r.Context(), chi.URLParam(r, "id"), strings.TrimSpace(q.Get("path")), strings.TrimSpace(q.Get("from")), strings.TrimSpace(q.Get("to")))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *SpecsController) updateFile(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPut, "/api/v1/projects/{id}/specs/file")
		return
	}
	secret, ok := requireDesktopSpecUser(w, r)
	if !ok {
		return
	}
	var req specs.UpdateSpecInput
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	res, err := c.Svc.UpdateFeature(r.Context(), chi.URLParam(r, "id"), req, secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *SpecsController) create(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/projects/{id}/specs")
		return
	}
	secret, ok := requireDesktopSpecUser(w, r)
	if !ok {
		return
	}
	var req specs.CreateSpecInput
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	res, err := c.Svc.CreateFeature(r.Context(), chi.URLParam(r, "id"), req, secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *SpecsController) events(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/projects/{id}/specs/events")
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
				evName = "changed"
			}
			if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", evName, data); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}
