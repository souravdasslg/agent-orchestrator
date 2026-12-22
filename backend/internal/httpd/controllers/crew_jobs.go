package controllers

// Fork addition (Crew): HTTP handlers for crew jobs, room messages, tasks,
// sidebar status, desktop-only plan approval, and session crew-seat lookup.

import (
	"net/http"
	"strconv"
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

func (c *CrewController) status(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/crew/status")
		return
	}
	raw := strings.TrimSpace(r.URL.Query().Get("projectIds"))
	var ids []domain.ProjectID
	if raw != "" {
		for _, part := range strings.Split(raw, ",") {
			if id := strings.TrimSpace(part); id != "" {
				ids = append(ids, domain.ProjectID(id))
			}
		}
	}
	statuses, err := c.Svc.ProjectStatuses(r.Context(), ids)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	out := CrewStatusResponse{Statuses: make([]CrewProjectStatusView, 0, len(statuses))}
	for _, st := range statuses {
		members := make([]CrewStatusMemberView, 0, len(st.Members))
		for _, m := range st.Members {
			members = append(members, CrewStatusMemberView{MemberID: m.MemberID, Look: m.Look, Name: m.Name})
		}
		out.Statuses = append(out.Statuses, CrewProjectStatusView{
			ProjectID:     string(st.ProjectID),
			Working:       st.Working,
			WaitingForYou: st.WaitingForYou,
			OpenJobs:      st.OpenJobs,
			Members:       members,
		})
	}
	envelope.WriteJSON(w, http.StatusOK, out)
}

func (c *CrewController) listJobs(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/crew/jobs")
		return
	}
	jobs, err := c.Svc.ListJobs(r.Context(), projectID(r))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	out := CrewJobsResponse{Jobs: make([]CrewJobView, 0, len(jobs))}
	for _, job := range jobs {
		out.Jobs = append(out.Jobs, crewJobView(job))
	}
	envelope.WriteJSON(w, http.StatusOK, out)
}

func (c *CrewController) createJob(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs")
		return
	}
	var req CreateCrewJobRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	job, err := c.Svc.CreateJob(r.Context(), projectID(r), req.Text, req.Mentions...)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusCreated, crewJobView(job))
}

func (c *CrewController) getJob(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/crew/jobs/{jobId}")
		return
	}
	job, err := c.Svc.GetJob(r.Context(), projectID(r), chi.URLParam(r, "jobId"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewJobView(job))
}

func (c *CrewController) updateJob(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "PATCH", "/api/v1/projects/{id}/crew/jobs/{jobId}")
		return
	}
	who := access.CallerFrom(r.Context())
	if who.Kind == access.CallerSession || who.Kind == access.CallerToken || caller.From(r.Context()) != "" {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", "CREW_USER_ONLY", "Only the user can rename or archive a crew job", nil)
		return
	}
	var req UpdateCrewJobRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	job, err := c.Svc.UpdateJob(r.Context(), projectID(r), chi.URLParam(r, "jobId"), crewsvc.UpdateJobInput{
		Title:    req.Title,
		Archived: req.Archived,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewJobView(job))
}

func (c *CrewController) submitPlan(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/plan")
		return
	}
	var req SubmitCrewPlanRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	tasks := make([]crewsvc.PlanTaskInput, 0, len(req.Tasks))
	for _, t := range req.Tasks {
		tasks = append(tasks, crewsvc.PlanTaskInput{Title: t.Title, AssigneeID: t.AssigneeID})
	}
	splits := make([]domain.CrewPlanSplit, 0, len(req.Splits))
	for _, sp := range req.Splits {
		splits = append(splits, domain.CrewPlanSplit{
			MemberID:     strings.TrimSpace(sp.MemberID),
			BranchSuffix: strings.TrimSpace(sp.BranchSuffix),
		})
	}
	callerSession, ok := resolveCrewCallerSession(w, r)
	if !ok {
		return
	}
	job, err := c.Svc.SubmitPlan(r.Context(), projectID(r), chi.URLParam(r, "jobId"), crewsvc.PlanInput{
		Summary:       req.Summary,
		Steps:         req.Steps,
		PMBrief:       req.PMBrief,
		Seats:         req.Seats,
		Standby:       req.Standby,
		Splits:        splits,
		Tasks:         tasks,
		CallerSession: callerSession,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewJobView(job))
}

func (c *CrewController) approvePlan(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/approve")
		return
	}
	// Defense in depth: reject any session/token caller even if the secret were somehow supplied.
	who := access.CallerFrom(r.Context())
	if who.Kind == access.CallerSession || who.Kind == access.CallerToken || caller.From(r.Context()) != "" {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", "CREW_APPROVAL_USER_ONLY", "Only the desktop app can approve a crew plan", nil)
		return
	}
	secret := strings.TrimSpace(r.Header.Get(CrewApprovalSecretHeader))
	job, err := c.Svc.ApprovePlan(r.Context(), projectID(r), chi.URLParam(r, "jobId"), secret)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewJobView(job))
}

func (c *CrewController) finishJob(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/done")
		return
	}
	var req FinishCrewJobRequest
	if !decodeCrewBody(w, r, &req, true) {
		return
	}
	callerSession, ok := resolveCrewCallerSession(w, r)
	if !ok {
		return
	}
	job, err := c.Svc.FinishJob(r.Context(), projectID(r), chi.URLParam(r, "jobId"), callerSession, req.Note)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewJobView(job))
}

func (c *CrewController) pauseJob(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/pause")
		return
	}
	if rejectAgentForUserOnlyCrewAction(w, r, "Only the user can pause a crew job") {
		return
	}
	job, err := c.Svc.PauseJob(r.Context(), projectID(r), chi.URLParam(r, "jobId"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewJobView(job))
}

func (c *CrewController) resumeJob(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/resume")
		return
	}
	if rejectAgentForUserOnlyCrewAction(w, r, "Only the user can resume a crew job") {
		return
	}
	job, err := c.Svc.ResumeJob(r.Context(), projectID(r), chi.URLParam(r, "jobId"))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewJobView(job))
}

func (c *CrewController) cancelJob(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/cancel")
		return
	}
	who := access.CallerFrom(r.Context())
	if who.Kind == access.CallerSession || who.Kind == access.CallerToken || caller.From(r.Context()) != "" {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", "CREW_USER_ONLY", "Only the user can cancel a crew job", nil)
		return
	}
	var req CancelCrewJobRequest
	if !decodeCrewBody(w, r, &req, true) {
		return
	}
	job, err := c.Svc.CancelJob(r.Context(), projectID(r), chi.URLParam(r, "jobId"), req.Reason)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewJobView(job))
}

func (c *CrewController) listRoom(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/projects/{id}/crew/jobs/{jobId}/room")
		return
	}
	var after int64
	if raw := strings.TrimSpace(r.URL.Query().Get("after")); raw != "" {
		parsed, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || parsed < 0 {
			envelope.WriteAPIError(w, r, http.StatusBadRequest, "bad_request", "INVALID_AFTER", "after must be a non-negative integer", nil)
			return
		}
		after = parsed
	}
	msgs, err := c.Svc.ListRoom(r.Context(), projectID(r), chi.URLParam(r, "jobId"), after)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	out := CrewRoomResponse{Messages: make([]CrewRoomMessageView, 0, len(msgs))}
	for _, msg := range msgs {
		out.Messages = append(out.Messages, crewRoomMessageView(msg, false))
	}
	envelope.WriteJSON(w, http.StatusOK, out)
}

func (c *CrewController) postRoom(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/room")
		return
	}
	var req PostCrewRoomRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	callerSession, ok := resolveCrewCallerSession(w, r)
	if !ok {
		return
	}
	res, err := c.Svc.PostMessage(r.Context(), projectID(r), chi.URLParam(r, "jobId"), crewsvc.PostInput{
		Text:          req.Text,
		Mentions:      req.Mentions,
		MentionAll:    req.MentionAll,
		Kind:          req.Kind,
		CallerSession: callerSession,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	status := http.StatusCreated
	if res.Suppressed {
		status = http.StatusOK
	}
	envelope.WriteJSON(w, status, crewRoomMessageView(res.Message, res.Suppressed))
}

func (c *CrewController) handoffPen(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/handoff")
		return
	}
	var req HandoffCrewPenRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	callerSession, ok := resolveCrewCallerSession(w, r)
	if !ok {
		return
	}
	job, err := c.Svc.Handoff(r.Context(), projectID(r), chi.URLParam(r, "jobId"), crewsvc.HandoffInput{
		ToMemberID:    req.ToMemberID,
		TaskID:        req.TaskID,
		Note:          req.Note,
		CallerSession: callerSession,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewJobView(job))
}

func (c *CrewController) callMember(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/call")
		return
	}
	var req CallCrewMemberRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	callerSession, ok := resolveCrewCallerSession(w, r)
	if !ok {
		return
	}
	job, err := c.Svc.CallMember(r.Context(), projectID(r), chi.URLParam(r, "jobId"), crewsvc.CallMemberInput{
		MemberID:      req.MemberID,
		Note:          req.Note,
		Standby:       req.Standby,
		CallerSession: callerSession,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewJobView(job))
}

func (c *CrewController) openJobPR(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/pr")
		return
	}
	var req OpenCrewJobPRRequest
	if !decodeCrewBody(w, r, &req, true) {
		return
	}
	callerSession, ok := resolveCrewCallerSession(w, r)
	if !ok {
		return
	}
	input := crewsvc.OpenJobPRInput{
		Title:         req.Title,
		Body:          req.Body,
		Draft:         req.Draft,
		PRURL:         req.PRURL,
		CallerSession: callerSession,
	}
	job, err := c.Svc.OpenJobPR(r.Context(), projectID(r), chi.URLParam(r, "jobId"), input)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewJobView(job))
}

func (c *CrewController) mergeSplits(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/merge-splits")
		return
	}
	callerSession, ok := resolveCrewCallerSession(w, r)
	if !ok {
		return
	}
	res, err := c.Svc.MergeSplits(r.Context(), projectID(r), chi.URLParam(r, "jobId"), callerSession)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	conflicts := make([]CrewSplitConflictView, 0, len(res.Conflicts))
	for _, cf := range res.Conflicts {
		conflicts = append(conflicts, CrewSplitConflictView{
			MemberID: cf.MemberID,
			Branch:   cf.Branch,
			Files:    nonNil(cf.Files),
		})
	}
	envelope.WriteJSON(w, http.StatusOK, MergeCrewSplitsResponse{
		Merged:    nonNil(res.Merged),
		Conflicts: conflicts,
	})
}

func (c *CrewController) upsertTask(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "POST", "/api/v1/projects/{id}/crew/jobs/{jobId}/tasks")
		return
	}
	var req UpsertCrewTaskRequest
	if !decodeCrewBody(w, r, &req, false) {
		return
	}
	callerSession, ok := resolveCrewCallerSession(w, r)
	if !ok {
		return
	}
	task, err := c.Svc.UpsertTask(r.Context(), projectID(r), chi.URLParam(r, "jobId"), crewsvc.TaskInput{
		ID:            req.ID,
		Title:         req.Title,
		AssigneeID:    req.AssigneeID,
		State:         req.State,
		CallerSession: callerSession,
	})
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, crewTaskView(task))
}

func (c *CrewController) sessionSeat(w http.ResponseWriter, r *http.Request) {
	if c.Svc == nil {
		apispec.NotImplemented(w, r, "GET", "/api/v1/sessions/{sessionId}/crew-seat")
		return
	}
	sessionID := domain.SessionID(chi.URLParam(r, "sessionId"))
	projID, jobID, memberID, found, err := c.Svc.ResolveSessionJob(r.Context(), sessionID)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	if !found {
		envelope.WriteAPIError(w, r, http.StatusNotFound, "not_found", "CREW_SEAT_NOT_FOUND", "Session does not belong to a crew job", nil)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, CrewSessionSeatResponse{
		ProjectID: string(projID),
		JobID:     jobID,
		MemberID:  memberID,
	})
}

func crewTimestamp(t *time.Time) string {
	if t == nil || t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

func observedModelField(obs *domain.ObservedModelReport) string {
	if obs == nil {
		return ""
	}
	return obs.Model
}

func observedEffortField(obs *domain.ObservedModelReport) string {
	if obs == nil {
		return ""
	}
	return obs.Effort
}

func observedModelAtField(obs *domain.ObservedModelReport) *string {
	if obs == nil || obs.ObservedAt.IsZero() {
		return nil
	}
	formatted := obs.ObservedAt.UTC().Format(time.RFC3339)
	return &formatted
}

func crewJobView(job domain.CrewJob) CrewJobView {
	links := make([]CrewLinkView, 0, len(job.InputLinks))
	for _, l := range job.InputLinks {
		links = append(links, CrewLinkView{URL: l.URL, Kind: l.Kind})
	}
	var plan *CrewPlanView
	if job.Plan != nil {
		p := &CrewPlanView{
			Summary: job.Plan.Summary,
			Steps:   nonNil(job.Plan.Steps),
			PMBrief: job.Plan.PMBrief,
		}
		if job.Plan.ApprovedAt != nil {
			p.ApprovedAt = job.Plan.ApprovedAt.UTC().Format(time.RFC3339)
		}
		plan = p
	}
	seats := make([]CrewSeatView, 0, len(job.Seats))
	var splits []CrewSplitView
	for _, seat := range job.Seats {
		v := CrewSeatView{
			MemberID:         seat.MemberID,
			SessionID:        string(seat.SessionID),
			State:            seat.State,
			Doing:            seat.Doing,
			Standby:          seat.Standby,
			SplitBranch:      seat.SplitBranch,
			LastActivityAt:   crewTimestamp(seat.LastActivityAt),
			Harness:          seat.Harness,
			ObservedModel:    seat.ObservedModel,
			ObservedEffort:   seat.ObservedEffort,
			ConfiguredModel:  seat.ConfiguredModel,
			ConfiguredEffort: seat.ConfiguredEffort,
		}
		if seat.SplitBranch != "" {
			splits = append(splits, CrewSplitView{
				MemberID: seat.MemberID,
				Branch:   seat.SplitBranch,
				Merged:   seat.SplitMerged,
			})
		}
		if seat.Waiting != nil {
			v.Waiting = &CrewSeatWaitingView{
				Kind:          seat.Waiting.Kind,
				AfterMemberID: seat.Waiting.AfterMemberID,
			}
		}
		seats = append(seats, v)
	}
	tasks := make([]CrewTaskView, 0, len(job.Tasks))
	for _, task := range job.Tasks {
		tasks = append(tasks, crewTaskView(task))
	}
	titleSource := job.TitleSource
	if titleSource == "" {
		titleSource = domain.CrewJobTitleInput
	}
	penQueue := make([]CrewPenQueueItemView, 0, len(job.PenQueue))
	for _, item := range job.PenQueue {
		penQueue = append(penQueue, CrewPenQueueItemView{MemberID: item.MemberID})
	}
	return CrewJobView{
		ID:             job.ID,
		ProjectID:      string(job.ProjectID),
		Title:          job.Title,
		TitleSource:    titleSource,
		Input:          CrewJobInputView{Text: job.InputText, Links: links},
		Phase:          job.Phase,
		Plan:           plan,
		Seats:          seats,
		Tasks:          tasks,
		Branch:         job.Branch,
		OwnerSessionID: string(job.OwnerSessionID),
		Pen:            job.Pen,
		PenQueue:       penQueue,
		PRURL:          job.PRURL,
		PRNumber:       job.PRNumber,
		Splits:         splits,
		AgentMsgCount:  job.AgentMsgCount,
		AgentMsgBudget: job.AgentMsgBudget,
		BudgetBlocked:  job.BudgetBlocked,
		LatestSequence: job.LatestSequence,
		ArchivedAt:     crewTimestamp(job.ArchivedAt),
		PausedAt:       crewTimestamp(job.PausedAt),
		CreatedAt:      job.CreatedAt.UTC().Format(time.RFC3339),
		UpdatedAt:      job.UpdatedAt.UTC().Format(time.RFC3339),
	}
}

func crewTaskView(task domain.CrewTask) CrewTaskView {
	return CrewTaskView{
		ID:         task.ID,
		JobID:      task.JobID,
		Title:      task.Title,
		AssigneeID: task.AssigneeID,
		State:      task.State,
		UpdatedAt:  task.UpdatedAt.UTC().Format(time.RFC3339),
	}
}

func crewRoomMessageView(msg domain.CrewRoomMessage, suppressed bool) CrewRoomMessageView {
	var handoff *CrewHandoffView
	if msg.HandoffToID != "" {
		handoff = &CrewHandoffView{ToID: msg.HandoffToID, TaskID: msg.HandoffTaskID}
	}
	return CrewRoomMessageView{
		ID:        msg.ID,
		JobID:     msg.JobID,
		Sequence:  msg.Sequence,
		CreatedAt: msg.CreatedAt.UTC().Format(time.RFC3339),
		Author: CrewAuthorView{
			Kind:     msg.AuthorKind,
			MemberID: msg.AuthorID,
		},
		Kind:       msg.Kind,
		Text:       msg.Text,
		Mentions:   nonNil(msg.Mentions),
		Handoff:    handoff,
		Suppressed: suppressed,
	}
}
