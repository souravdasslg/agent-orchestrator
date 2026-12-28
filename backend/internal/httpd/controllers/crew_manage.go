package controllers

// Fork addition (Crew): HTTP handlers for per-project crew rules, pinned context,
// crew memory notes, and copying crew configuration between projects.

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/aoagents/agent-orchestrator/backend/internal/access"
	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apispec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
)

// requireUser refuses agents with code and message. For the user it returns the approval secret, which the service still has to check.
func requireUser(w http.ResponseWriter, r *http.Request, code, message string) (secret string, ok bool) {
	who := access.CallerFrom(r.Context())
	if who.Kind == access.CallerSession || who.Kind == access.CallerToken || caller.From(r.Context()) != "" {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", code, message, nil)
		return "", false
	}
	return strings.TrimSpace(r.Header.Get(CrewApprovalSecretHeader)), true
}

// userOnly refuses a route to agents, with message as the reason.
func userOnly(message string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if _, ok := requireUser(w, r, "CREW_USER_ONLY", message); ok {
			next(w, r)
		}
	}
}

// resolveCrewCallerSession resolves the caller's crew session ID and blocks
// unbound agent bearer tokens from impersonating the local desktop user.
func resolveCrewCallerSession(w http.ResponseWriter, r *http.Request) (domain.SessionID, bool) {
	who := access.CallerFrom(r.Context())
	sess := domain.SessionID(strings.TrimSpace(caller.From(r.Context())))
	if who.Kind == access.CallerToken && sess == "" {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", "CREW_TOKEN_SESSION_REQUIRED", "Agent tokens must include a bound crew session on crew mutations", nil)
		return "", false
	}
	if who.Kind == access.CallerSession && sess == "" {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", "CREW_SESSION_REQUIRED", "Session caller header is missing", nil)
		return "", false
	}
	return sess, true
}

func (c *CrewController) getProfile(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/crew/profile")
		return
	}
	prof, err := c.Svc.GetProfile(r.Context(), projectID(r))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewProfileResponse(prof))
}

func (c *CrewController) putProfile(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "PUT", "/api/v1/projects/{id}/crew/profile")
		return
	}
	var req PutCrewProfileRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	items := make([]domain.CrewContextItem, 0, len(req.Context))
	for _, item := range req.Context {
		items = append(items, domain.CrewContextItem{
			ID:     item.ID,
			Kind:   item.Kind,
			Title:  item.Title,
			Target: item.Target,
			Note:   item.Note,
		})
	}
	saved, err := c.Svc.PutProfile(r.Context(), projectID(r), domain.CrewProfile{
		Instructions: req.Instructions,
		Context:      items,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewProfileResponse(saved))
}

func (c *CrewController) listMemory(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/crew/memory")
		return
	}
	rawArchived := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("archived")))
	includeArchived := rawArchived == "1" || rawArchived == "true"
	pid := projectID(r)
	notes, err := c.Svc.ListMemory(r.Context(), pid, includeArchived)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	recordCodes := c.recordCodeMap(r.Context(), pid)
	out := CrewMemoryResponse{Notes: make([]CrewMemoryNoteView, 0, len(notes))}
	for _, note := range notes {
		out.Notes = append(out.Notes, crewMemoryNoteView(note, recordCodes[note.SourceRecordID]))
	}
	envelope.WriteJSON(w, http.StatusOK, out)
}

func (c *CrewController) createMemory(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/memory")
		return
	}
	var req CreateCrewMemoryRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	callerSession, ok := resolveCrewCallerSession(w, r)
	if !ok {
		return
	}
	pid := projectID(r)
	note, err := c.Svc.CreateMemory(r.Context(), pid, crewsvc.CreateMemoryInput{
		Text:           req.Text,
		SourceRecordID: req.SourceRecordID,
		JobID:          req.JobID,
		Pinned:         req.Pinned,
		CallerSession:  callerSession,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	code := ""
	if note.SourceRecordID != "" {
		code = c.recordCodeMap(r.Context(), pid)[note.SourceRecordID]
	}
	envelope.WriteJSON(w, http.StatusCreated, crewMemoryNoteView(note, code))
}

func (c *CrewController) updateMemory(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "PATCH", "/api/v1/projects/{id}/crew/memory/{noteId}")
		return
	}
	var req UpdateCrewMemoryRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	pid := projectID(r)
	note, err := c.Svc.UpdateMemory(r.Context(), pid, chi.URLParam(r, "noteId"), crewsvc.UpdateMemoryInput{
		Text:     req.Text,
		Pinned:   req.Pinned,
		Archived: req.Archived,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	code := ""
	if note.SourceRecordID != "" {
		code = c.recordCodeMap(r.Context(), pid)[note.SourceRecordID]
	}
	envelope.WriteJSON(w, http.StatusOK, crewMemoryNoteView(note, code))
}

func (c *CrewController) deleteMemory(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "DELETE", "/api/v1/projects/{id}/crew/memory/{noteId}")
		return
	}
	if err := c.Svc.DeleteMemory(r.Context(), projectID(r), chi.URLParam(r, "noteId")); err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (c *CrewController) copyCrew(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/copy")
		return
	}
	var req CopyCrewRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	parts := make([]crewsvc.CopyPart, 0, len(req.Parts))
	for _, p := range req.Parts {
		parts = append(parts, crewsvc.CopyPart(strings.TrimSpace(p)))
	}
	res, err := c.Svc.CopyCrew(r.Context(), projectID(r), crewsvc.CopyCrewInput{
		FromProjectID: domain.ProjectID(strings.TrimSpace(req.FromProjectID)),
		Parts:         parts,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	members := make([]CrewMember, 0, len(res.Members))
	for _, m := range res.Members {
		view := CrewMember(m)
		view.CallWhen = nonNil(view.CallWhen)
		members = append(members, view)
	}
	envelope.WriteJSON(w, http.StatusOK, CopyCrewResponse{
		Members: members,
		Profile: crewProfileResponse(res.Profile),
	})
}

func (c *CrewController) recordCodeMap(ctx context.Context, pid domain.ProjectID) map[string]string {
	recs, err := c.Svc.ListRecords(ctx, pid, "", "")
	if err != nil {
		return nil
	}
	out := make(map[string]string, len(recs))
	for _, rec := range recs {
		out[rec.ID] = domain.CrewRecordCode(rec.Kind, rec.Number)
	}
	return out
}

func crewProfileResponse(p domain.CrewProfile) CrewProfileResponse {
	items := make([]CrewContextItemView, 0, len(p.Context))
	for _, item := range p.Context {
		items = append(items, CrewContextItemView{
			ID:       item.ID,
			Kind:     item.Kind,
			Title:    item.Title,
			Target:   item.Target,
			Note:     item.Note,
			LinkKind: item.LinkKind,
		})
	}
	updatedAt := ""
	if !p.UpdatedAt.IsZero() {
		updatedAt = p.UpdatedAt.UTC().Format(time.RFC3339Nano)
	}
	return CrewProfileResponse{
		Instructions: p.Instructions,
		Context:      items,
		UpdatedAt:    updatedAt,
	}
}

func crewMemoryNoteView(n domain.CrewMemoryNote, recordCode string) CrewMemoryNoteView {
	return CrewMemoryNoteView{
		ID:               n.ID,
		ProjectID:        string(n.ProjectID),
		Number:           n.Number,
		Code:             n.Code(),
		Text:             n.Text,
		Source:           n.Source,
		SourceRecordID:   n.SourceRecordID,
		SourceRecordCode: recordCode,
		JobID:            n.JobID,
		Pinned:           n.Pinned,
		Archived:         n.Archived,
		CreatedAt:        n.CreatedAt.UTC().Format(time.RFC3339Nano),
		UpdatedAt:        n.UpdatedAt.UTC().Format(time.RFC3339Nano),
	}
}
