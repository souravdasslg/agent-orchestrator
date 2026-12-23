// Fork addition (Specs): HTTP controller for project spec tree, file, history, version, diff, writes, import, and SSE.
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

	"github.com/aoagents/agent-orchestrator/backend/internal/access"
	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apispec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
)

// SpecsService defines the SpecsService type.
type SpecsService interface {
	GetTree(ctx context.Context, projectID string) (specs.SpecTree, error)
	GetFile(ctx context.Context, projectID, relPath string) (specs.SpecFileDetail, error)
	GetHistory(ctx context.Context, projectID, relPath string) ([]specs.SpecVersionEntry, error)
	GetVersion(ctx context.Context, projectID, relPath string, version int) (specs.SpecVersionContent, error)
	GetDiff(ctx context.Context, projectID, relPath string, from, to int) (specs.SpecDiffResult, error)
	CreateFeature(ctx context.Context, projectID string, input specs.CreateSpecInput, secret string) (specs.SpecWriteResult, error)
	UpdateFeature(ctx context.Context, projectID string, input specs.UpdateSpecInput, secret string) (specs.SpecWriteResult, error)
	ProposeSpec(ctx context.Context, sessionID domain.SessionID, input specs.ProposeSpecInput) (specs.SpecProposalView, error)
	ListProposals(ctx context.Context, projectID, stateFilter string) ([]specs.SpecProposalView, error)
	AcceptProposal(ctx context.Context, projectID, proposalID, secret string) (specs.SpecProposalView, error)
	RejectProposal(ctx context.Context, projectID, proposalID, note, secret string) (specs.SpecProposalView, error)
	ReplyProposal(ctx context.Context, projectID, proposalID, message, secret string) (specs.SpecProposalView, error)
	DismissRecheck(ctx context.Context, projectID string, input specs.DismissRecheckInput, secret string) error
	ExportMarkdown(ctx context.Context, projectID string) (specs.SpecExportResult, error)
	MoveCrewFeatures(ctx context.Context, projectID, secret string) (specs.MoveCrewFeaturesResult, error)
	ImportSpecs(ctx context.Context, projectID string, input specs.ImportSpecsInput) (specs.ImportSpecsResult, error)
	ListSessionSpecs(ctx context.Context, sessionID domain.SessionID, find specs.FindInput) ([]specs.SpecOutline, error)
	GetSessionSpec(ctx context.Context, sessionID domain.SessionID, featureID string, in specs.ReadInput) (specs.SpecText, error)
	Subscribe(projectID string) (<-chan specs.SpecEvent, func())
}

// SpecProposalPathParam defines the SpecProposalPathParam type.
type SpecProposalPathParam struct {
	ID         string `path:"id"`
	ProposalID string `path:"proposalId"`
}

// SpecProposalsQuery defines the SpecProposalsQuery type.
type SpecProposalsQuery struct {
	State string `query:"state" description:"Optional proposal state filter (pending, accepted, rejected, superseded)"`
}

// SpecProposalResponse defines the SpecProposalResponse type.
type SpecProposalResponse struct {
	Proposal specs.SpecProposalView `json:"proposal"`
}

// ListSpecProposalsResponse defines the ListSpecProposalsResponse type.
type ListSpecProposalsResponse struct {
	Proposals []specs.SpecProposalView `json:"proposals"`
}

// SpecPathQuery defines the SpecPathQuery type.
type SpecPathQuery struct {
	Path string `query:"path" description:"Spec path (specs/features/<area>/<slug>.md)"`
}

// SpecVersionQuery defines the SpecVersionQuery type.
type SpecVersionQuery struct {
	Path    string `query:"path" description:"Spec path"`
	Version int    `query:"version" description:"Version number (0 or omitted reads the current version)"`
}

// SpecDiffQuery defines the SpecDiffQuery type.
type SpecDiffQuery struct {
	Path string `query:"path" description:"Spec path"`
	From int    `query:"from" description:"Older version number (0 or omitted compares with an empty text)"`
	To   int    `query:"to" description:"Newer version number (0 or omitted uses the current version)"`
}

// SpecHistoryResponse defines the SpecHistoryResponse type.
type SpecHistoryResponse struct {
	Path     string                   `json:"path"`
	Versions []specs.SpecVersionEntry `json:"versions"`
}

// SessionSpecPathParam defines the SessionSpecPathParam type.
type SessionSpecPathParam struct {
	SessionID string `path:"sessionId"`
	FeatureID string `path:"featureId"`
}

// SessionSpecsQuery says what to look for. Without anything it lists every feature.
type SessionSpecsQuery struct {
	Query string `query:"query" description:"Words to look for in the rules"`
	Files string `query:"files" description:"Files or folders, separated by commas or lines, whose rules to find"`
}

// SessionSpecQuery says how much of a spec to read. Without anything it is the short version.
type SessionSpecQuery struct {
	Rules string `query:"rules" description:"Rule ids, separated by commas or lines, whose exact text to read"`
	Full  bool   `query:"full" description:"Read the whole Markdown text"`
}

// SessionSpecsResponse defines the SessionSpecsResponse type.
type SessionSpecsResponse struct {
	Specs []specs.SpecOutline `json:"specs"`
}

// SpecParseRequest defines the request body for stateless spec Markdown parsing.
type SpecParseRequest struct {
	Content string `json:"content"`
}

// SpecParseResponse defines the result of stateless spec Markdown parsing.
type SpecParseResponse struct {
	Doc        *specs.SpecDoc    `json:"doc,omitempty"`
	ParseError *specs.ParseError `json:"parseError,omitempty"`
}

// SpecsController defines the SpecsController type.
type SpecsController struct {
	Svc SpecsService
}

// Register wires project spec routes onto the API router.
func (c *SpecsController) Register(r chi.Router) {
	const base = "/projects/{id}/specs"
	r.Post("/specs/parse", c.parseSpec)
	r.Post("/sessions/{sessionId}/specs/propose", c.propose)
	r.Get("/sessions/{sessionId}/specs", c.sessionSpecs)
	r.Get("/sessions/{sessionId}/specs/{featureId}", c.sessionSpec)
	r.Get(base, c.tree)
	r.Post(base, c.create)
	r.Get(base+"/file", c.file)
	r.Put(base+"/file", c.updateFile)
	r.Get(base+"/history", c.history)
	r.Get(base+"/version", c.version)
	r.Get(base+"/diff", c.diff)
	r.Get(base+"/export", c.exportSpecs)
	r.Post(base+"/recheck/dismiss", c.dismissRecheck)
	r.Post(base+"/move-crew-features", c.moveCrewFeatures)
	r.Post(base+"/import", c.importSpecs)
	r.Get(base+"/proposals", c.listProposals)
	r.Post(base+"/proposals/{proposalId}/accept", c.acceptProposal)
	r.Post(base+"/proposals/{proposalId}/reject", c.rejectProposal)
	r.Post(base+"/proposals/{proposalId}/reply", c.replyProposal)
}

// RegisterStream implements the RegisterStream operation.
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

func (c *SpecsController) parseSpec(w http.ResponseWriter, r *http.Request) {
	var req SpecParseRequest
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	doc, err := specs.Parse(req.Content)
	if err != nil {
		var pe *specs.ParseError
		if errors.As(err, &pe) {
			envelope.WriteJSON(w, http.StatusOK, SpecParseResponse{ParseError: pe})
			return
		}
		envelope.WriteJSON(w, http.StatusOK, SpecParseResponse{
			ParseError: &specs.ParseError{Code: specs.ErrFrontmatterInvalid, Message: err.Error()},
		})
		return
	}
	envelope.WriteJSON(w, http.StatusOK, SpecParseResponse{Doc: doc})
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
	version, ok := versionQuery(w, r, "version")
	if !ok {
		return
	}
	res, err := c.Svc.GetVersion(r.Context(), chi.URLParam(r, "id"), strings.TrimSpace(r.URL.Query().Get("path")), version)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func versionQuery(w http.ResponseWriter, r *http.Request, name string) (int, bool) {
	raw := strings.TrimSpace(r.URL.Query().Get(name))
	if raw == "" {
		return 0, true
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 0 {
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "SPEC_VERSION_INVALID", name+" must be a version number", nil)
		return 0, false
	}
	return n, true
}

func (c *SpecsController) diff(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/projects/{id}/specs/diff")
		return
	}
	from, ok := versionQuery(w, r, "from")
	if !ok {
		return
	}
	to, ok := versionQuery(w, r, "to")
	if !ok {
		return
	}
	res, err := c.Svc.GetDiff(r.Context(), chi.URLParam(r, "id"), strings.TrimSpace(r.URL.Query().Get("path")), from, to)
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

func (c *SpecsController) propose(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/sessions/{sessionId}/specs/propose")
		return
	}
	var req specs.ProposeSpecInput
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	sid := domain.SessionID(strings.TrimSpace(chi.URLParam(r, "sessionId")))
	res, err := c.Svc.ProposeSpec(r.Context(), sid, req)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, SpecProposalResponse{Proposal: res})
}

func (c *SpecsController) listProposals(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/projects/{id}/specs/proposals")
		return
	}
	items, err := c.Svc.ListProposals(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("state"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, ListSpecProposalsResponse{Proposals: items})
}

func (c *SpecsController) acceptProposal(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/projects/{id}/specs/proposals/{proposalId}/accept")
		return
	}
	secret, ok := requireDesktopSpecUser(w, r)
	if !ok {
		return
	}
	res, err := c.Svc.AcceptProposal(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "proposalId"), secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, SpecProposalResponse{Proposal: res})
}

func (c *SpecsController) rejectProposal(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/projects/{id}/specs/proposals/{proposalId}/reject")
		return
	}
	secret, ok := requireDesktopSpecUser(w, r)
	if !ok {
		return
	}
	var req specs.ProposalDecisionInput
	if !decodeStructuredJSON(w, r, &req, true) {
		return
	}
	res, err := c.Svc.RejectProposal(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "proposalId"), req.Note, secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, SpecProposalResponse{Proposal: res})
}

func (c *SpecsController) replyProposal(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/projects/{id}/specs/proposals/{proposalId}/reply")
		return
	}
	secret, ok := requireDesktopSpecUser(w, r)
	if !ok {
		return
	}
	var req specs.ProposalDecisionInput
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	res, err := c.Svc.ReplyProposal(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "proposalId"), req.Message, secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, SpecProposalResponse{Proposal: res})
}

func (c *SpecsController) dismissRecheck(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/projects/{id}/specs/recheck/dismiss")
		return
	}
	secret, ok := requireDesktopSpecUser(w, r)
	if !ok {
		return
	}
	var req specs.DismissRecheckInput
	if !decodeStructuredJSON(w, r, &req, false) {
		return
	}
	if err := c.Svc.DismissRecheck(r.Context(), chi.URLParam(r, "id"), req, secret); err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (c *SpecsController) exportSpecs(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/projects/{id}/specs/export")
		return
	}
	res, err := c.Svc.ExportMarkdown(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

func (c *SpecsController) moveCrewFeatures(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/projects/{id}/specs/move-crew-features")
		return
	}
	secret, ok := requireDesktopSpecUser(w, r)
	if !ok {
		return
	}
	res, err := c.Svc.MoveCrewFeatures(r.Context(), chi.URLParam(r, "id"), secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

// importSpecs needs no approval secret, so the CLI can run it: it only fills a project without specs.
func (c *SpecsController) importSpecs(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodPost, "/api/v1/projects/{id}/specs/import")
		return
	}
	if _, ok := requireDesktopSpecUser(w, r); !ok {
		return
	}
	var req specs.ImportSpecsInput
	if !decodeStructuredJSON(w, r, &req, true) {
		return
	}
	res, err := c.Svc.ImportSpecs(r.Context(), chi.URLParam(r, "id"), req)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, res)
}

// listQuery reads a query value that holds several entries, separated by commas.
func listQuery(r *http.Request, name string) []string {
	var out []string
	for _, item := range strings.FieldsFunc(r.URL.Query().Get(name), func(c rune) bool { return c == ',' || c == '\n' }) {
		if item = strings.TrimSpace(item); item != "" {
			out = append(out, item)
		}
	}
	return out
}

func (c *SpecsController) sessionSpecs(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/sessions/{sessionId}/specs")
		return
	}
	list, err := c.Svc.ListSessionSpecs(r.Context(), domain.SessionID(chi.URLParam(r, "sessionId")), specs.FindInput{Words: r.URL.Query().Get("query"), Files: listQuery(r, "files")})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, SessionSpecsResponse{Specs: list})
}

func (c *SpecsController) sessionSpec(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, http.MethodGet, "/api/v1/sessions/{sessionId}/specs/{featureId}")
		return
	}
	res, err := c.Svc.GetSessionSpec(r.Context(), domain.SessionID(chi.URLParam(r, "sessionId")), chi.URLParam(r, "featureId"), specs.ReadInput{
		Rules: listQuery(r, "rules"), Full: r.URL.Query().Get("full") == "true",
	})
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
