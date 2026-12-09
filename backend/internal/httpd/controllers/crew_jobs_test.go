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
