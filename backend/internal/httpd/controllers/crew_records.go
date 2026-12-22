package controllers

// Fork addition (Crew): HTTP handlers for PM records (decisions D-n, changes C-n,
// features F-n) and explicit user export to <project>/docs/crew/.

import (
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

func (c *CrewController) listRecords(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/crew/records")
		return
	}
	kind := domain.CrewRecordKind(strings.TrimSpace(r.URL.Query().Get("kind")))
	status := strings.TrimSpace(r.URL.Query().Get("status"))
	recs, err := c.Svc.ListRecords(r.Context(), projectID(r), kind, status)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	out := CrewRecordsResponse{Records: make([]CrewRecordView, 0, len(recs))}
	for _, rec := range recs {
		out.Records = append(out.Records, crewRecordView(rec))
	}
	envelope.WriteJSON(w, http.StatusOK, out)
}

func (c *CrewController) createRecord(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/records")
		return
	}
	var req CreateCrewRecordRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	callerSession, ok := resolveCrewCallerSession(w, r)
	if !ok {
		return
	}
	rec, err := c.Svc.CreateRecord(r.Context(), projectID(r), crewsvc.CreateRecordInput{
		Kind:            req.Kind,
		Title:           req.Title,
		Status:          req.Status,
		Body:            req.Body,
		Rationale:       req.Rationale,
		Rejected:        req.Rejected,
		DoneWhen:        req.DoneWhen,
		DecidedBy:       req.DecidedBy,
		SourceMessageID: req.SourceMessageID,
		JobID:           req.JobID,
		PRURL:           req.PRURL,
		FeatureRefs:     req.FeatureRefs,
		CallerSession:   callerSession,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusCreated, crewRecordView(rec))
}

func (c *CrewController) updateRecord(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "PATCH", "/api/v1/projects/{id}/crew/records/{recordId}")
		return
	}
	var req UpdateCrewRecordRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	callerSession, ok := resolveCrewCallerSession(w, r)
	if !ok {
		return
	}
	rec, err := c.Svc.UpdateRecord(r.Context(), projectID(r), chi.URLParam(r, "recordId"), crewsvc.UpdateRecordInput{
		Title:           req.Title,
		Status:          req.Status,
		Body:            req.Body,
		Rationale:       req.Rationale,
		Rejected:        req.Rejected,
		DoneWhen:        req.DoneWhen,
		DecidedBy:       req.DecidedBy,
		SourceMessageID: req.SourceMessageID,
		PRURL:           req.PRURL,
		FeatureRefs:     req.FeatureRefs,
		SupersededBy:    req.SupersededBy,
		CallerSession:   callerSession,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewRecordView(rec))
}

func (c *CrewController) exportRecords(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/records/export")
		return
	}
	who := access.CallerFrom(r.Context())
	if who.Kind == access.CallerSession || who.Kind == access.CallerToken || caller.From(r.Context()) != "" {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", "CREW_USER_ONLY", "Only the user can export crew records to docs/", nil)
		return
	}
	files, err := c.Svc.ExportRecords(r.Context(), projectID(r))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, ExportCrewRecordsResponse{Files: nonNil(files)})
}

func crewRecordView(rec domain.CrewRecord) CrewRecordView {
	return CrewRecordView{
		ID:              rec.ID,
		ProjectID:       string(rec.ProjectID),
		Kind:            rec.Kind,
		Number:          rec.Number,
		Code:            domain.CrewRecordCode(rec.Kind, rec.Number),
		Title:           rec.Title,
		Status:          rec.Status,
		Body:            rec.Body,
		Rationale:       rec.Rationale,
		Rejected:        nonNil(rec.Rejected),
		DoneWhen:        nonNil(rec.DoneWhen),
		DecidedBy:       rec.DecidedBy,
		SourceMessageID: rec.SourceMessageID,
		JobID:           rec.JobID,
		PRURL:           rec.PRURL,
		FeatureRefs:     nonNil(rec.FeatureRefs),
		SupersededBy:    rec.SupersededBy,
		CreatedAt:       rec.CreatedAt.UTC().Format(time.RFC3339),
		UpdatedAt:       rec.UpdatedAt.UTC().Format(time.RFC3339),
	}
}
