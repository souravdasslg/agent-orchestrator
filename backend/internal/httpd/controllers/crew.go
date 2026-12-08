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

// maxCrewBodyBytes bounds a crew save: two dozen members with long
// instructions.
const maxCrewBodyBytes = 1 << 20

// CrewService is the controller-facing crew contract.
type CrewService interface {
	List(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error)
	Replace(ctx context.Context, projectID domain.ProjectID, crew []domain.CrewMember) ([]domain.CrewMember, error)
	Importable(ctx context.Context, projectID domain.ProjectID) ([]crewsvc.AgentFile, error)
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
	r.Post("/projects/{id}/crew/{memberId}/start", c.start)
}

func (c *CrewController) list(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/crew")
		return
	}
	crew, err := c.Svc.List(r.Context(), projectID(r))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewResponse(crew))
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
	for _, in := range req.Members {
		crew = append(crew, domain.CrewMember{
			ID: in.ID, Role: domain.CrewRole(in.Role), Name: in.Name, Look: in.Look,
			Description: in.Description, Instructions: in.Instructions, CallWhen: in.CallWhen,
			Access: domain.CrewAccess(in.Access), Harness: in.Harness, Model: in.Model, ImportedFrom: in.ImportedFrom,
		})
	}
	saved, err := c.Svc.Replace(r.Context(), projectID(r), crew)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewResponse(saved))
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
		out.Files = append(out.Files, CrewAgentFileView{Path: file.Path, Name: file.Name, Description: file.Description, Instructions: file.Instructions})
	}
	envelope.WriteJSON(w, http.StatusOK, out)
}

func (c *CrewController) start(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/{memberId}/start")
		return
	}
	memberID, err := url.PathUnescape(chi.URLParam(r, "memberId"))
	if err != nil || memberID == "" {
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "CREW_MEMBER_ID_INVALID", "Invalid crew member id", nil)
		return
	}
	var req StartCrewMemberRequest
	if !decodeCrewBody(w, r, &req, true) {
		return
	}
	member, session, err := c.Svc.Start(r.Context(), projectID(r), memberID, req.Prompt)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusCreated, StartCrewMemberResponse{SessionID: string(session.ID), MemberID: member.ID, Name: member.Name})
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

func crewResponse(crew []domain.CrewMember) CrewResponse {
	out := CrewResponse{Members: make([]CrewMemberView, 0, len(crew))}
	for _, member := range crew {
		out.Members = append(out.Members, CrewMemberView{
			ID: member.ID, Role: string(member.Role), Name: member.Name, Look: member.Look,
			Description: member.Description, Instructions: member.Instructions, CallWhen: nonNil(member.CallWhen),
			Access: string(member.Access), Harness: member.Harness, Model: member.Model,
			ImportedFrom: member.ImportedFrom,
		})
	}
	return out
}
