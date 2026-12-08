package controllers

// Fork addition (Crew): a project's crew of named agents. The crew service
// returns coded errors itself, so this controller only maps bodies.

import (
	"context"
	"io"
	"net/http"
	"net/url"

	"github.com/go-chi/chi/v5"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apispec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
)

// maxCrewBodyBytes bounds a crew request: a full crew at every limit, where a
// JSON string takes at most six bytes a character (an escaped control
// character), with room for its keys.
const maxCrewBodyBytes = domain.MaxCrewMembers * (6*(domain.MaxCrewIDLength+domain.MaxCrewNameLength+domain.MaxBotColorLength+
	domain.MaxCrewDescriptionLength+domain.MaxCrewInstructions+domain.MaxCrewHints*domain.MaxCrewHintLength+
	domain.MaxCrewModelLength+domain.MaxCrewSourceLength) + 1024)

// CrewService is the controller-facing crew contract.
type CrewService interface {
	List(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error)
	Replace(ctx context.Context, projectID domain.ProjectID, crew []domain.CrewMember) ([]domain.CrewMember, error)
	Importable(ctx context.Context, projectID domain.ProjectID) ([]crewsvc.AgentFile, error)
	Import(ctx context.Context, projectID domain.ProjectID, path, look string) ([]domain.CrewMember, error)
	Start(ctx context.Context, projectID domain.ProjectID, member, prompt string) (domain.CrewMember, domain.Session, error)
}

// CrewController owns the /projects/{id}/crew routes.
type CrewController struct {
	Svc CrewService
}

// Register mounts the crew routes.
func (c *CrewController) Register(r chi.Router) {
	r.Get("/projects/{id}/crew", c.list)
	r.Put("/projects/{id}/crew", c.replace)
	r.Get("/projects/{id}/crew/importable", c.importable)
	r.Post("/projects/{id}/crew/import", c.importFile)
	r.Post("/projects/{id}/crew/{member}/start", c.start)
}

func (c *CrewController) list(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/crew")
		return
	}
	crew, err := c.Svc.List(r.Context(), projectID(r))
	writeCrew(w, r, crew, err)
}

func (c *CrewController) replace(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "PUT", "/api/v1/projects/{id}/crew")
		return
	}
	var req ReplaceCrewRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	crew := make([]domain.CrewMember, 0, len(req.Members))
	for _, member := range req.Members {
		crew = append(crew, domain.CrewMember(member))
	}
	saved, err := c.Svc.Replace(r.Context(), projectID(r), crew)
	writeCrew(w, r, saved, err)
}

func (c *CrewController) importable(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/crew/importable")
		return
	}
	files, err := c.Svc.Importable(r.Context(), projectID(r))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	out := CrewImportableResponse{Files: make([]CrewAgentFileView, 0, len(files))}
	for _, file := range files {
		out.Files = append(out.Files, CrewAgentFileView(file))
	}
	envelope.WriteJSON(w, http.StatusOK, out)
}

func (c *CrewController) importFile(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/import")
		return
	}
	var req ImportCrewMemberRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	crew, err := c.Svc.Import(r.Context(), projectID(r), req.Path, req.Look)
	writeCrew(w, r, crew, err)
}

func (c *CrewController) start(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/{member}/start")
		return
	}
	member, err := url.PathUnescape(chi.URLParam(r, "member"))
	if err != nil || member == "" {
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "CREW_MEMBER_INVALID", "Invalid crew member", nil)
		return
	}
	var req StartCrewMemberRequest
	if !decodeCrewBody(w, r, &req, true) {
		return
	}
	if len(req.Prompt) > maxPromptLen {
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "PROMPT_TOO_LONG", "Prompt must be 100 KiB or fewer", nil)
		return
	}
	found, session, err := c.Svc.Start(r.Context(), projectID(r), member, req.Prompt)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusCreated, StartCrewMemberResponse{SessionID: string(session.ID), MemberID: found.ID, Name: found.Name})
}

// decodeCrewBody reads a JSON body strictly; optional lets an empty body
// stand for the zero request.
func decodeCrewBody(w http.ResponseWriter, r *http.Request, dst any, optional bool) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxCrewBodyBytes)
	err := decodeJSONStrict(r, dst)
	if err == nil || (optional && errors.Is(err, io.EOF)) {
		return true
	}
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		envelope.WriteAPIError(w, r, http.StatusRequestEntityTooLarge, "bad_request", "BODY_TOO_LARGE", "Request body is too large", nil)
		return false
	}
	envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "INVALID_JSON", "Invalid JSON body", nil)
	return false
}

// writeCrew answers with a crew, or with what went wrong.
func writeCrew(w http.ResponseWriter, r *http.Request, crew []domain.CrewMember, err error) {
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	out := CrewResponse{Members: make([]CrewMember, 0, len(crew))}
	for _, member := range crew {
		view := CrewMember(member)
		view.CallWhen = nonNil(view.CallWhen)
		out.Members = append(out.Members, view)
	}
	envelope.WriteJSON(w, http.StatusOK, out)
}
