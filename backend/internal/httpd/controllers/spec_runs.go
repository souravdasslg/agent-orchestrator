// Fork addition (Specs): HTTP controller for runs in which agents write a project's specs.
package controllers

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apispec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/specrun"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// SpecRunsService starts runs and answers their agents.
type SpecRunsService interface {
	Current(ctx context.Context, projectID string) (*specrun.View, error)
	Offer(ctx context.Context, projectID string) (specrun.Offer, error)
	Start(ctx context.Context, projectID string, in specrun.StartInput) (specrun.View, error)
	StartFor(ctx context.Context, sessionID domain.SessionID, in specrun.StartInput) (specrun.View, error)
	Stop(ctx context.Context, projectID, runID string) (specrun.View, error)
	Continue(ctx context.Context, projectID, runID string) (specrun.View, error)
	Keep(ctx context.Context, projectID, runID string, featureIDs []string, secret string) (specrun.View, error)
	Discard(ctx context.Context, projectID, runID, secret string) (specrun.View, error)
	Watch(ctx context.Context, projectID, runID string) (*specrun.Watcher, func(), error)
	EventsAfter(ctx context.Context, runID string, after int64) ([]store.SpecRunEvent, string, error)
	Outline(ctx context.Context, sessionID domain.SessionID, list []specrun.OutlineFeature) (specrun.Answer, error)
	Write(ctx context.Context, sessionID domain.SessionID, in specrun.WriteInput) (specrun.Answer, error)
}

// SpecRunPathParam names one run of a project.
type SpecRunPathParam struct {
	ID    string `path:"id"`
	RunID string `path:"runId"`
}

// SpecRunEventsQuery says where to start in a run's log.
type SpecRunEventsQuery struct {
	After int64 `query:"after" description:"Number of the last event already seen; 0 or omitted sends the whole log first"`
}

// CurrentSpecRunResponse is the project's open run, or what a new one would look like.
type CurrentSpecRunResponse struct {
	Run   *specrun.View  `json:"run,omitempty"`
	Offer *specrun.Offer `json:"offer,omitempty"`
}

// SpecRunResponse is one run.
type SpecRunResponse struct {
	Run specrun.View `json:"run"`
}

// KeepSpecRunRequest names the features to save.
type KeepSpecRunRequest struct {
	FeatureIDs []string `json:"featureIds"`
}

// SpecRunOutlineRequest is what the first agent of a run found.
type SpecRunOutlineRequest struct {
	Features []specrun.OutlineFeature `json:"features"`
}

// SpecRunsController serves runs.
type SpecRunsController struct {
	Svc SpecRunsService
}

// Register wires the routes of runs onto the API router.
func (c *SpecRunsController) Register(r chi.Router) {
	const base = "/projects/{id}/specs/runs"
	r.Post(base, c.start)
	r.Get(base+"/current", c.current)
	r.Post(base+"/{runId}/stop", c.change("stop", func(ctx context.Context, project, run, _ string) (specrun.View, error) {
		return c.Svc.Stop(ctx, project, run)
	}))
	r.Post(base+"/{runId}/continue", c.change("continue", func(ctx context.Context, project, run, _ string) (specrun.View, error) {
		return c.Svc.Continue(ctx, project, run)
	}))
	r.Post(base+"/{runId}/discard", c.change("discard", func(ctx context.Context, project, run, secret string) (specrun.View, error) {
		return c.Svc.Discard(ctx, project, run, secret)
	}))
	r.Post(base+"/{runId}/keep", c.keep)
	r.Post("/sessions/{sessionId}/specs/generate", c.generate)
	r.Post("/sessions/{sessionId}/specs/run/outline", c.outline)
	r.Post("/sessions/{sessionId}/specs/run/write", c.write)
}

// RegisterStream wires the live log, which has no time limit.
func (c *SpecRunsController) RegisterStream(r chi.Router) {
	r.Get("/projects/{id}/specs/runs/{runId}/events", c.events)
}

func (c *SpecRunsController) start(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/projects/{id}/specs/runs")
		return
	}
	var in specrun.StartInput
	if !decodeStructuredJSON(w, r, &in, true) {
		return
	}
	run, err := c.Svc.Start(r.Context(), chi.URLParam(r, "id"), in)
	respondSpecRun(w, r, run, err)
}

func (c *SpecRunsController) generate(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/sessions/{sessionId}/specs/generate")
		return
	}
	var in specrun.StartInput
	if !decodeStructuredJSON(w, r, &in, true) {
		return
	}
	run, err := c.Svc.StartFor(r.Context(), domain.SessionID(chi.URLParam(r, "sessionId")), in)
	respondSpecRun(w, r, run, err)
}

func respondSpecRun(w http.ResponseWriter, r *http.Request, run specrun.View, err error) {
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, SpecRunResponse{Run: run})
}

func (c *SpecRunsController) current(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/projects/{id}/specs/runs/current")
		return
	}
	run, err := c.Svc.Current(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	out := CurrentSpecRunResponse{Run: run}
	if run == nil {
		offer, err := c.Svc.Offer(r.Context(), chi.URLParam(r, "id"))
		if err != nil {
			envelope.WriteError(w, r, err)
			return
		}
		out.Offer = &offer
	}
	envelope.WriteJSON(w, http.StatusOK, out)
}

func (c *SpecRunsController) change(what string, do func(ctx context.Context, project, run, secret string) (specrun.View, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if c.Svc == nil {
			apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/projects/{id}/specs/runs/{runId}/"+what)
			return
		}
		secret, ok := requireDesktopSpecUser(w, r)
		if !ok {
			return
		}
		run, err := do(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "runId"), secret)
		respondSpecRun(w, r, run, err)
	}
}

func (c *SpecRunsController) keep(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/projects/{id}/specs/runs/{runId}/keep")
		return
	}
	secret, ok := requireDesktopSpecUser(w, r)
	if !ok {
		return
	}
	var in KeepSpecRunRequest
	if !decodeStructuredJSON(w, r, &in, false) {
		return
	}
	run, err := c.Svc.Keep(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "runId"), in.FeatureIDs, secret)
	respondSpecRun(w, r, run, err)
}

func (c *SpecRunsController) outline(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/sessions/{sessionId}/specs/run/outline")
		return
	}
	var in SpecRunOutlineRequest
	if !decodeStructuredJSON(w, r, &in, false) {
		return
	}
	respondSpecAnswer(w, r)(c.Svc.Outline(r.Context(), domain.SessionID(chi.URLParam(r, "sessionId")), in.Features))
}

func (c *SpecRunsController) write(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/sessions/{sessionId}/specs/run/write")
		return
	}
	var in specrun.WriteInput
	if !decodeStructuredJSON(w, r, &in, false) {
		return
	}
	respondSpecAnswer(w, r)(c.Svc.Write(r.Context(), domain.SessionID(chi.URLParam(r, "sessionId")), in))
}

func respondSpecAnswer(w http.ResponseWriter, r *http.Request) func(specrun.Answer, error) {
	return func(answer specrun.Answer, err error) {
		if err != nil {
			envelope.WriteError(w, r, err)
			return
		}
		envelope.WriteJSON(w, http.StatusOK, answer)
	}
}

// events sends the log from where the app left off, then everything new. Each message holds the number of its last
// entry and the state of the run; signs of life are not in the log and repeat the number before them.
func (c *SpecRunsController) events(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/projects/{id}/specs/runs/{runId}/events")
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		envelope.WriteAPIError(w, r, http.StatusInternalServerError, "internal", "SSE_UNSUPPORTED", "Streaming is not supported by this server", nil)
		return
	}
	seq, _ := strconv.ParseInt(strings.TrimSpace(r.URL.Query().Get("after")), 10, 64)
	if last, err := strconv.ParseInt(r.Header.Get("Last-Event-ID"), 10, 64); err == nil && last > seq {
		seq = last
	}
	runID := chi.URLParam(r, "runId")
	watcher, stop, err := c.Svc.Watch(r.Context(), chi.URLParam(r, "id"), runID)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	defer stop()

	h := w.Header()
	h.Set("Content-Type", "text/event-stream; charset=utf-8")
	h.Set("Cache-Control", "no-cache")
	h.Set("Connection", "keep-alive")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	if _, err := fmt.Fprint(w, "event: ready\ndata: {}\n\n"); err != nil {
		return
	}

	state := specrun.StateRunning
	send := func(events []json.RawMessage) bool {
		data, err := json.Marshal(map[string]any{"seq": seq, "state": state, "events": events})
		if err != nil {
			return false
		}
		_, err = fmt.Fprintf(w, "id: %d\nevent: run\ndata: %s\n\n", seq, data)
		flusher.Flush()
		return err == nil
	}
	// catchUp reports whether the run is still open.
	catchUp := func(first bool) bool {
		list, now, err := c.Svc.EventsAfter(r.Context(), runID, seq)
		if err != nil {
			return false
		}
		changed := now != state
		state = now
		events := make([]json.RawMessage, 0, len(list))
		for _, e := range list {
			events, seq = append(events, e.Event), e.Seq
		}
		if (first || changed || len(events) > 0) && !send(events) {
			return false
		}
		return state != specrun.StateKept && state != specrun.StateDiscarded
	}
	if !catchUp(true) {
		return
	}
	heartbeat := time.NewTicker(10 * time.Second)
	defer heartbeat.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-watcher.Wake:
			if !catchUp(false) {
				return
			}
		case live := <-watcher.Live:
			if !send([]json.RawMessage{live.Event}) {
				return
			}
		case <-heartbeat.C:
			if _, err := fmt.Fprint(w, "event: heartbeat\ndata: {}\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}
