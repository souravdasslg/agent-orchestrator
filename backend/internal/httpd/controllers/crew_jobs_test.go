package controllers_test

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/config"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

type apiCrewSpawns struct {
	store *sqlite.Store
	next  int
}

func (a *apiCrewSpawns) Spawn(ctx context.Context, cfg ports.SpawnConfig) (domain.Session, int, int, error) {
	a.next++
	id := domain.SessionID(fmt.Sprintf("%s-%d", cfg.ProjectID, a.next))
	rec := domain.SessionRecord{
		ID: id, ProjectID: cfg.ProjectID, Kind: cfg.Kind, Harness: domain.HarnessClaudeCode,
		Mode: domain.SessionModeChat, Activity: domain.Activity{State: domain.ActivityIdle, LastActivityAt: time.Now().UTC()},
		CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
	}
	if _, err := a.store.CreateSession(ctx, rec); err != nil {
		return domain.Session{}, 0, 0, err
	}
	if cfg.CrewMemberID != "" {
		_ = a.store.RecordCrewJobSeat(ctx, id, cfg.CrewMemberID, cfg.CrewJobID)
	}
	return domain.Session{SessionRecord: rec}, 0, 0, nil
}

func newCrewRouter(svc controllers.CrewService) http.Handler {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	return httpd.NewRouterWithControl(config.Config{}, log, nil, httpd.APIDeps{Crew: svc}, httpd.ControlDeps{})
}

func doReqWithHeaders(t *testing.T, h http.Handler, method, path, body string, headers map[string]string) ([]byte, int) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec.Body.Bytes(), rec.Code
}

func TestCrewJobsAPI_ApprovalSecretAndLifecycle(t *testing.T) {
	const secret = "per-launch-desktop-secret"
	st, _ := crewtest.NewStore(t)
	spawns := &apiCrewSpawns{store: st}
	svc := crewsvc.New(st, spawns, crewsvc.WithApprovalSecret(secret))
	srv := newCrewRouter(svc)

	// Create job.
	body, status := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/jobs", `{"text":"Dark mode"}`, nil)
	if status != http.StatusCreated {
		t.Fatalf("createJob = %d: %s", status, body)
	}
	var job controllers.CrewJobView
	mustJSON(t, body, &job)
	captainSession := job.Seats[0].SessionID

	// Session seat lookup resolves job + member.
	seatBody, seatStatus := doReqWithHeaders(t, srv, http.MethodGet, "/api/v1/sessions/"+captainSession+"/crew-seat", "", nil)
	if seatStatus != http.StatusOK || !strings.Contains(string(seatBody), job.ID) {
		t.Fatalf("sessionSeat = %d: %s", seatStatus, seatBody)
	}

	// Captain submits plan.
	planPath := "/api/v1/projects/mer/crew/jobs/" + job.ID + "/plan"
	body, status = doReqWithHeaders(t, srv, http.MethodPost, planPath, `{"summary":"Plan:","steps":["Palette","Switch"],"seats":["builder"]}`, map[string]string{
		caller.Header: captainSession,
	})
	if status != http.StatusOK {
		t.Fatalf("submitPlan = %d: %s", status, body)
	}

	// Approval MUST fail:
	// 1. Bare loopback request with no secret and no session header.
	approvePath := "/api/v1/projects/mer/crew/jobs/" + job.ID + "/approve"
	if body, status := doReqWithHeaders(t, srv, http.MethodPost, approvePath, `{}`, nil); status != http.StatusForbidden || !strings.Contains(string(body), "CREW_APPROVAL_USER_ONLY") {
		t.Fatalf("approve without secret = %d: %s", status, body)
	}
	// 2. Wrong secret header.
	if body, status := doReqWithHeaders(t, srv, http.MethodPost, approvePath, `{}`, map[string]string{
		controllers.CrewApprovalSecretHeader: "wrong-secret",
	}); status != http.StatusForbidden || !strings.Contains(string(body), "CREW_APPROVAL_USER_ONLY") {
		t.Fatalf("approve wrong secret = %d: %s", status, body)
	}
	// 3. Session caller even if carrying the right secret.
	if body, status := doReqWithHeaders(t, srv, http.MethodPost, approvePath, `{}`, map[string]string{
		caller.Header:                        captainSession,
		controllers.CrewApprovalSecretHeader: secret,
	}); status != http.StatusForbidden || !strings.Contains(string(body), "CREW_APPROVAL_USER_ONLY") {
		t.Fatalf("approve from session with secret = %d: %s", status, body)
	}

	// 4. Adopted / headless daemon (no secret configured) fails closed.
	adoptedSrv := newCrewRouter(crewsvc.New(st, spawns))
	if body, status := doReqWithHeaders(t, adoptedSrv, http.MethodPost, approvePath, `{}`, map[string]string{
		controllers.CrewApprovalSecretHeader: secret,
	}); status != http.StatusForbidden || !strings.Contains(string(body), "CREW_APPROVAL_USER_ONLY") {
		t.Fatalf("adopted daemon approve = %d: %s", status, body)
	}

	// 5. Desktop app with right secret and no session header approves cleanly.
	body, status = doReqWithHeaders(t, srv, http.MethodPost, approvePath, `{}`, map[string]string{
		controllers.CrewApprovalSecretHeader: secret,
	})
	if status != http.StatusOK {
		t.Fatalf("desktop approve = %d: %s", status, body)
	}
	mustJSON(t, body, &job)
	if job.Phase != domain.CrewJobPhaseRunning {
		t.Fatalf("phase = %s, want running", job.Phase)
	}

	// Batched status endpoint returns project status.
	statusBody, statusCode := doReqWithHeaders(t, srv, http.MethodGet, "/api/v1/crew/status?projectIds=mer", "", nil)
	if statusCode != http.StatusOK || !strings.Contains(string(statusBody), `"openJobs":1`) {
		t.Fatalf("crew status = %d: %s", statusCode, statusBody)
	}

	// Room incremental fetch with ?after=1.
	roomBody, roomCode := doReqWithHeaders(t, srv, http.MethodGet, "/api/v1/projects/mer/crew/jobs/"+job.ID+"/room?after=1", "", nil)
	if roomCode != http.StatusOK || !strings.Contains(string(roomBody), `"sequence":2`) {
		t.Fatalf("room after=1 = %d: %s", roomCode, roomBody)
	}
}

func TestCrewJobsAPI_PatchRenameArchiveAndAgentRefusal(t *testing.T) {
	st, _ := crewtest.NewStore(t)
	spawns := &apiCrewSpawns{store: st}
	svc := crewsvc.New(st, spawns)
	srv := newCrewRouter(svc)

	// Create open job.
	body, status := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/jobs", `{"text":"Editor dark mode"}`, nil)
	if status != http.StatusCreated {
		t.Fatalf("createJob = %d: %s", status, body)
	}
	var job controllers.CrewJobView
	mustJSON(t, body, &job)
	if job.TitleSource != domain.CrewJobTitleInput || job.ArchivedAt != "" {
		t.Fatalf("initial DTO = titleSource:%q archivedAt:%q", job.TitleSource, job.ArchivedAt)
	}
	captainSession := job.Seats[0].SessionID
	patchPath := "/api/v1/projects/mer/crew/jobs/" + job.ID

	// Session caller is refused.
	body, status = doReqWithHeaders(t, srv, http.MethodPatch, patchPath, `{"title":"Agent rename"}`, map[string]string{
		caller.Header: captainSession,
	})
	if status != http.StatusForbidden || !strings.Contains(string(body), "CREW_USER_ONLY") {
		t.Fatalf("agent patch = %d: %s", status, body)
	}

	// Blank title is refused.
	body, status = doReqWithHeaders(t, srv, http.MethodPatch, patchPath, `{"title":"   "}`, nil)
	if status != http.StatusBadRequest {
		t.Fatalf("blank title = %d: %s", status, body)
	}

	// Archive while open is refused with CREW_JOB_OPEN.
	body, status = doReqWithHeaders(t, srv, http.MethodPatch, patchPath, `{"archived":true}`, nil)
	if status != http.StatusConflict || !strings.Contains(string(body), "CREW_JOB_OPEN") {
		t.Fatalf("archive open job = %d: %s", status, body)
	}

	// Rename succeeds and sets titleSource=user.
	body, status = doReqWithHeaders(t, srv, http.MethodPatch, patchPath, `{"title":"  Dark mode toggle  "}`, nil)
	if status != http.StatusOK {
		t.Fatalf("rename = %d: %s", status, body)
	}
	mustJSON(t, body, &job)
	if job.Title != "Dark mode toggle" || job.TitleSource != domain.CrewJobTitleUser {
		t.Fatalf("after rename = %q (%q)", job.Title, job.TitleSource)
	}

	// Cancel job so it becomes closed, then archive succeeds.
	body, status = doReqWithHeaders(t, srv, http.MethodPost, patchPath+"/cancel", `{}`, nil)
	if status != http.StatusOK {
		t.Fatalf("cancel = %d: %s", status, body)
	}
	body, status = doReqWithHeaders(t, srv, http.MethodPatch, patchPath, `{"archived":true}`, nil)
	if status != http.StatusOK {
		t.Fatalf("archive closed job = %d: %s", status, body)
	}
	mustJSON(t, body, &job)
	if job.ArchivedAt == "" {
		t.Fatalf("expected non-empty archivedAt after archive")
	}

	// Unarchive clears archivedAt.
	body, status = doReqWithHeaders(t, srv, http.MethodPatch, patchPath, `{"archived":false}`, nil)
	if status != http.StatusOK {
		t.Fatalf("unarchive = %d: %s", status, body)
	}
	var unarchived controllers.CrewJobView
	mustJSON(t, body, &unarchived)
	if unarchived.ArchivedAt != "" {
		t.Fatalf("expected empty archivedAt after unarchive, got %q", unarchived.ArchivedAt)
	}
}

func TestCrewJobsAPI_CreateWithMentions(t *testing.T) {
	st, _ := crewtest.NewStore(t)
	spawns := &apiCrewSpawns{store: st}
	svc := crewsvc.New(st, spawns)
	srv := newCrewRouter(svc)

	body, status := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/jobs", `{"text":"Check contrast @Designer","mentions":["qa","unknown"]}`, nil)
	if status != http.StatusCreated {
		t.Fatalf("createJob with mentions = %d: %s", status, body)
	}
	var job controllers.CrewJobView
	mustJSON(t, body, &job)
	seen := map[string]bool{}
	for _, s := range job.Seats {
		seen[s.MemberID] = true
	}
	if !seen["qa"] || !seen["designer"] {
		t.Fatalf("expected qa and designer seated, got %+v", job.Seats)
	}
	roomBody, roomStatus := doReqWithHeaders(t, srv, http.MethodGet, "/api/v1/projects/mer/crew/jobs/"+job.ID+"/room", "", nil)
	if roomStatus != http.StatusOK || !strings.Contains(string(roomBody), `"qa"`) || !strings.Contains(string(roomBody), `"designer"`) {
		t.Fatalf("room message #1 missing mentions: %d %s", roomStatus, roomBody)
	}
}

func TestCrewJobsAPI_PauseResumeUserOnlyAndTelemetryFields(t *testing.T) {
	st, _ := crewtest.NewStore(t)
	spawns := &apiCrewSpawns{store: st}
	svc := crewsvc.New(st, spawns)
	srv := newCrewRouter(svc)

	body, status := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/jobs", `{"text":"Audit telemetry"}`, nil)
	if status != http.StatusCreated {
		t.Fatalf("createJob = %d: %s", status, body)
	}
	var job controllers.CrewJobView
	mustJSON(t, body, &job)
	if job.AgentMsgBudget != domain.CrewDefaultAgentMsgBudget {
		t.Fatalf("agentMsgBudget = %d, want %d", job.AgentMsgBudget, domain.CrewDefaultAgentMsgBudget)
	}
	if len(job.Seats) == 0 || job.Seats[0].LastActivityAt == "" {
		t.Fatalf("expected non-empty lastActivityAt on Captain seat: %+v", job.Seats)
	}

	jobPath := "/api/v1/projects/mer/crew/jobs/" + job.ID
	captainSession := job.Seats[0].SessionID

	// Agent session cannot pause or resume a crew job.
	for _, action := range []string{"/pause", "/resume"} {
		b, code := doReqWithHeaders(t, srv, http.MethodPost, jobPath+action, `{}`, map[string]string{
			"X-AO-Caller-Session": captainSession,
		})
		if code != http.StatusForbidden {
			t.Fatalf("agent %s = %d: %s, want 403", action, code, b)
		}
	}

	var sent, resent controllers.CrewRoomMessageView
	for _, message := range []*controllers.CrewRoomMessageView{&sent, &resent} {
		body, status = doReqWithHeaders(t, srv, http.MethodPost, jobPath+"/room", `{"text":"same post","clientMessageId":"c1"}`, nil)
		if status >= http.StatusMultipleChoices {
			t.Fatalf("room post = %d: %s", status, body)
		}
		mustJSON(t, body, message)
	}
	if sent.ID == "" || sent.ID != resent.ID {
		t.Fatalf("resending a post stored %q and %q, want one message", sent.ID, resent.ID)
	}

	// User pauses job -> pausedAt set; agent room post blocked with 409 CREW_JOB_PAUSED.
	body, status = doReqWithHeaders(t, srv, http.MethodPost, jobPath+"/pause", `{}`, nil)
	if status != http.StatusOK {
		t.Fatalf("pause = %d: %s", status, body)
	}
	mustJSON(t, body, &job)
	if job.PausedAt == "" {
		t.Fatalf("expected non-empty pausedAt after pause: %+v", job)
	}
	b, code := doReqWithHeaders(t, srv, http.MethodPost, jobPath+"/room", `{"text":"agent ping"}`, map[string]string{
		"X-AO-Caller-Session": captainSession,
	})
	if code != http.StatusConflict || !strings.Contains(string(b), "CREW_JOB_PAUSED") {
		t.Fatalf("agent room post while paused = %d: %s, want 409 CREW_JOB_PAUSED", code, b)
	}

	// User resumes job -> pausedAt cleared.
	body, status = doReqWithHeaders(t, srv, http.MethodPost, jobPath+"/resume", `{}`, nil)
	if status != http.StatusOK {
		t.Fatalf("resume = %d: %s", status, body)
	}
	var resumed controllers.CrewJobView
	mustJSON(t, body, &resumed)
	if resumed.PausedAt != "" {
		t.Fatalf("expected empty pausedAt after resume, got %q", resumed.PausedAt)
	}
}

type stuckChats struct{ err error }

func (s *stuckChats) PauseSession(context.Context, domain.SessionID) (bool, error) {
	return false, s.err
}
func (s *stuckChats) ResumeSession(context.Context, domain.SessionID) error { return nil }

func TestCrewJobsAPI_AnIncompletePauseNamesTheMemberAndCanBeRetried(t *testing.T) {
	st, _ := crewtest.NewStore(t)
	chats := &stuckChats{err: context.DeadlineExceeded}
	srv := newCrewRouter(crewsvc.New(st, &apiCrewSpawns{store: st}, crewsvc.WithSessionPauser(chats)))
	body, status := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/jobs", `{"text":"Audit"}`, nil)
	if status != http.StatusCreated {
		t.Fatalf("createJob = %d: %s", status, body)
	}
	var job controllers.CrewJobView
	mustJSON(t, body, &job)
	jobPath := "/api/v1/projects/mer/crew/jobs/" + job.ID
	body, status = doReqWithHeaders(t, srv, http.MethodPost, jobPath+"/pause", `{}`, nil)
	if status != http.StatusConflict || !strings.Contains(string(body), "CREW_PAUSE_INCOMPLETE") || !strings.Contains(string(body), "@Captain") {
		t.Fatalf("pause = %d: %s, want 409 CREW_PAUSE_INCOMPLETE naming the Captain", status, body)
	}
	body, _ = doReqWithHeaders(t, srv, http.MethodGet, jobPath, "", nil)
	mustJSON(t, body, &job)
	if job.PausedAt == "" {
		t.Fatal("an incomplete pause must still pause the job")
	}
	chats.err = nil
	if body, status = doReqWithHeaders(t, srv, http.MethodPost, jobPath+"/pause", `{}`, nil); status != http.StatusOK {
		t.Fatalf("second pause = %d: %s", status, body)
	}
}

func TestCrewJobsAPI_AnEmptyAssigneeUnassignsATask(t *testing.T) {
	st, _ := crewtest.NewStore(t)
	srv := newCrewRouter(crewsvc.New(st, &apiCrewSpawns{store: st}))
	body, _ := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/jobs", `{"text":"Audit"}`, nil)
	var job controllers.CrewJobView
	mustJSON(t, body, &job)
	var task controllers.CrewTaskView
	save := func(request string) {
		t.Helper()
		body, status := doReqWithHeaders(t, srv, http.MethodPost, "/api/v1/projects/mer/crew/jobs/"+job.ID+"/tasks", request, nil)
		if status != http.StatusOK {
			t.Fatalf("task = %d: %s", status, body)
		}
		task = controllers.CrewTaskView{}
		mustJSON(t, body, &task)
	}
	save(`{"title":"Ship","assigneeId":"builder"}`)
	save(fmt.Sprintf(`{"id":%q,"state":"in_progress"}`, task.ID))
	if task.AssigneeID != "builder" {
		t.Fatalf("assignee = %q after an update that leaves it out", task.AssigneeID)
	}
	save(fmt.Sprintf(`{"id":%q,"assigneeId":""}`, task.ID))
	if task.AssigneeID != "" || task.State != domain.CrewTaskInProgress {
		t.Fatalf("task = %+v, want it unassigned and otherwise unchanged", task)
	}
}
