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
	ProjectStatuses(ctx context.Context, projectIDs []domain.ProjectID) ([]crewsvc.ProjectStatus, error)
	ListJobs(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewJob, error)
	CreateJob(ctx context.Context, projectID domain.ProjectID, text string, mentions ...string) (domain.CrewJob, error)
	GetJob(ctx context.Context, projectID domain.ProjectID, jobID string) (domain.CrewJob, error)
	UpdateJob(ctx context.Context, projectID domain.ProjectID, jobID string, input crewsvc.UpdateJobInput) (domain.CrewJob, error)
	SubmitPlan(ctx context.Context, projectID domain.ProjectID, jobID string, input crewsvc.PlanInput) (domain.CrewJob, error)
	ApprovePlan(ctx context.Context, projectID domain.ProjectID, jobID, providedSecret string) (domain.CrewJob, error)
	Handoff(ctx context.Context, projectID domain.ProjectID, jobID string, input crewsvc.HandoffInput) (domain.CrewJob, error)
	CallMember(ctx context.Context, projectID domain.ProjectID, jobID string, input crewsvc.CallMemberInput) (domain.CrewJob, error)
	OpenJobPR(ctx context.Context, projectID domain.ProjectID, jobID string, input crewsvc.OpenJobPRInput) (domain.CrewJob, error)
	MergeSplits(ctx context.Context, projectID domain.ProjectID, jobID string, callerSession domain.SessionID) (crewsvc.MergeSplitsResult, error)
	FinishJob(ctx context.Context, projectID domain.ProjectID, jobID string, callerSession domain.SessionID, note string) (domain.CrewJob, error)
	PauseJob(ctx context.Context, projectID domain.ProjectID, jobID string) (domain.CrewJob, error)
	ResumeJob(ctx context.Context, projectID domain.ProjectID, jobID string) (domain.CrewJob, error)
	CancelJob(ctx context.Context, projectID domain.ProjectID, jobID, reason string) (domain.CrewJob, error)
	ListRoom(ctx context.Context, projectID domain.ProjectID, jobID string, afterSequence int64) ([]domain.CrewRoomMessage, error)
	PostMessage(ctx context.Context, projectID domain.ProjectID, jobID string, input crewsvc.PostInput) (crewsvc.PostResult, error)
	UpsertTask(ctx context.Context, projectID domain.ProjectID, jobID string, input crewsvc.TaskInput) (domain.CrewTask, error)
	ResolveSessionJob(ctx context.Context, sessionID domain.SessionID) (projectID domain.ProjectID, jobID, memberID string, found bool, err error)
	ListRecords(ctx context.Context, projectID domain.ProjectID, kind domain.CrewRecordKind, status string) ([]domain.CrewRecord, error)
	CreateRecord(ctx context.Context, projectID domain.ProjectID, input crewsvc.CreateRecordInput) (domain.CrewRecord, error)
	UpdateRecord(ctx context.Context, projectID domain.ProjectID, recordID string, input crewsvc.UpdateRecordInput) (domain.CrewRecord, error)
	ExportRecords(ctx context.Context, projectID domain.ProjectID) ([]string, error)
	GetProfile(ctx context.Context, projectID domain.ProjectID) (domain.CrewProfile, error)
	PutProfile(ctx context.Context, projectID domain.ProjectID, input domain.CrewProfile) (domain.CrewProfile, error)
	ListMemory(ctx context.Context, projectID domain.ProjectID, includeArchived bool) ([]domain.CrewMemoryNote, error)
	CreateMemory(ctx context.Context, projectID domain.ProjectID, input crewsvc.CreateMemoryInput) (domain.CrewMemoryNote, error)
	UpdateMemory(ctx context.Context, projectID domain.ProjectID, noteID string, input crewsvc.UpdateMemoryInput) (domain.CrewMemoryNote, error)
	DeleteMemory(ctx context.Context, projectID domain.ProjectID, noteID string) error
	CopyCrew(ctx context.Context, dstProjectID domain.ProjectID, input crewsvc.CopyCrewInput) (crewsvc.CopyCrewResult, error)
}

// CrewController owns the /projects/{id}/crew and /crew/status routes.
type CrewController struct {
	Svc CrewService
}

// Register mounts the crew routes.
func (c *CrewController) Register(r chi.Router) {
	r.Get("/crew/status", c.status)
	r.Get("/projects/{id}/crew", c.list)
	r.Put("/projects/{id}/crew", userOnly("Only the user can edit the project crew", c.replace))
	r.Get("/projects/{id}/crew/importable", userOnly("Only the user can list importable crew agent files", c.importable))
	r.Post("/projects/{id}/crew/import", userOnly("Only the user can import crew members", c.importFile))
	r.Post("/projects/{id}/crew/{member}/start", userOnly("Only the user can start a standalone crew member session", c.start))
	r.Get("/projects/{id}/crew/jobs", c.listJobs)
	r.Post("/projects/{id}/crew/jobs", c.createJob)
	r.Get("/projects/{id}/crew/jobs/{jobId}", c.getJob)
	r.Patch("/projects/{id}/crew/jobs/{jobId}", userOnly("Only the user can rename or archive a crew job", c.updateJob))
	r.Post("/projects/{id}/crew/jobs/{jobId}/plan", c.submitPlan)
	r.Post("/projects/{id}/crew/jobs/{jobId}/approve", c.approvePlan)
	r.Post("/projects/{id}/crew/jobs/{jobId}/handoff", c.handoffPen)
	r.Post("/projects/{id}/crew/jobs/{jobId}/call", c.callMember)
	r.Post("/projects/{id}/crew/jobs/{jobId}/pr", c.openJobPR)
	r.Post("/projects/{id}/crew/jobs/{jobId}/merge-splits", c.mergeSplits)
	r.Post("/projects/{id}/crew/jobs/{jobId}/done", c.finishJob)
	r.Post("/projects/{id}/crew/jobs/{jobId}/pause", userOnly("Only the user can pause a crew job", c.pauseJob))
	r.Post("/projects/{id}/crew/jobs/{jobId}/resume", userOnly("Only the user can resume a crew job", c.resumeJob))
	r.Post("/projects/{id}/crew/jobs/{jobId}/cancel", userOnly("Only the user can cancel a crew job", c.cancelJob))
	r.Get("/projects/{id}/crew/jobs/{jobId}/room", c.listRoom)
	r.Post("/projects/{id}/crew/jobs/{jobId}/room", c.postRoom)
	r.Post("/projects/{id}/crew/jobs/{jobId}/tasks", c.upsertTask)
	r.Get("/projects/{id}/crew/records", c.listRecords)
	r.Post("/projects/{id}/crew/records", c.createRecord)
	r.Patch("/projects/{id}/crew/records/{recordId}", c.updateRecord)
	r.Post("/projects/{id}/crew/records/export", userOnly("Only the user can export crew records to docs/", c.exportRecords))
	r.Get("/projects/{id}/crew/profile", c.getProfile)
	r.Put("/projects/{id}/crew/profile", userOnly("Only the user can edit crew rules and pinned context", c.putProfile))
	r.Get("/projects/{id}/crew/memory", c.listMemory)
	r.Post("/projects/{id}/crew/memory", c.createMemory)
	r.Patch("/projects/{id}/crew/memory/{noteId}", userOnly("Only the user can edit, pin, or archive crew memory notes", c.updateMemory))
	r.Delete("/projects/{id}/crew/memory/{noteId}", userOnly("Only the user can delete crew memory notes", c.deleteMemory))
	r.Post("/projects/{id}/crew/copy", userOnly("Only the user can copy a crew from another project", c.copyCrew))
	r.Get("/sessions/{sessionId}/crew-seat", c.sessionSeat)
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
