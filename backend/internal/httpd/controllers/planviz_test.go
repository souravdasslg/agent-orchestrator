package controllers_test

// Fork addition (Plans): tests /api/v1/plans, /api/v1/plans/{planId},
// /api/v1/plans/events, and agent-token refusal through the real router.

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/access"
	"github.com/aoagents/agent-orchestrator/backend/internal/config"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func newPlansTestServer(t *testing.T) (*httptest.Server, *planviz.Service, *planviz.ChatStoreHook, domain.SessionID, *access.Registry) {
	t.Helper()
	st, _ := crewtest.NewStore(t)
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)
	ctx := context.Background()

	// Seed a chat session with a plan revision.
	sess, err := st.CreateSession(ctx, domain.SessionRecord{
		ProjectID:   crewtest.Project,
		Kind:        domain.KindWorker,
		Harness:     domain.HarnessClaudeCode,
		Mode:        domain.SessionModeChat,
		DisplayName: "Dark mode toggle",
		Activity:    domain.Activity{State: domain.ActivityActive, LastActivityAt: now},
		CreatedAt:   now,
		UpdatedAt:   now,
		Metadata:    domain.SessionMetadata{ControllerGeneration: "gen-1"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateConversation(ctx, "conv-p1", domain.ConversationScopeSession, crewtest.Project, sess.ID, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.AppendUserMessage(ctx, "conv-p1", sess.ID, "gen-1", domain.ConversationMessage{
		ID: "msg-1", Origin: domain.MessageOriginHuman, Text: "Add dark mode", ClientMessageID: "cli-1",
	}, "turn-1", now); err != nil {
		t.Fatal(err)
	}
	if err := st.BindTurnToProvider(ctx, "turn-1", "pt-1", now); err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	rec := planviz.NewRecorder(st, nil).WithClock(func() time.Time { return now })
	watcher := planviz.NewClaudeWatcher(t.TempDir(), false, nil)
	planSvc := planviz.NewService(st, rec, planviz.WithServiceClock(func() time.Time { return now }), planviz.WithClaudeWatcher(watcher))
	t.Cleanup(planSvc.Close)

	hook := planviz.WrapChatStore(st, rec, log)
	if _, err := hook.SetTurnPlan(ctx, "conv-p1", "pt-1", domain.ConversationPlan{
		Steps: []domain.ConversationPlanStep{
			{Text: "Read tokens", Status: domain.PlanStepCompleted},
			{Text: "Add dark mode", Status: domain.PlanStepInProgress},
		},
	}); err != nil {
		t.Fatal(err)
	}

	reg, err := access.LoadRegistry(filepath.Join(t.TempDir(), "tokens.json"))
	if err != nil {
		t.Fatal(err)
	}

	srv := httptest.NewServer(httpd.NewRouterWithControl(
		config.Config{},
		log,
		nil,
		httpd.APIDeps{Plans: planSvc, Access: reg},
		httpd.ControlDeps{},
	))
	t.Cleanup(srv.Close)
	return srv, planSvc, hook, sess.ID, reg
}

func TestPlansAPI_ListGetAndNotFound(t *testing.T) {
	srv, _, _, sessID, _ := newPlansTestServer(t)
	wantPlanID := planviz.SessionPlanID(sessID)

	body, status, _ := doRequest(t, srv, http.MethodGet, "/api/v1/plans", "")
	if status != http.StatusOK {
		t.Fatalf("GET /api/v1/plans = %d; body=%s", status, body)
	}
	var listResp controllers.ListPlansResponse
	mustJSON(t, body, &listResp)
	if len(listResp.Plans) != 1 || listResp.Plans[0].ID != wantPlanID {
		t.Fatalf("plans = %+v, want %q", listResp.Plans, wantPlanID)
	}
	if listResp.Plans[0].Done != 1 || listResp.Plans[0].Total != 2 {
		t.Fatalf("counts = %d/%d, want 1/2", listResp.Plans[0].Done, listResp.Plans[0].Total)
	}

	body, status, _ = doRequest(t, srv, http.MethodGet, "/api/v1/plans/"+wantPlanID, "")
	if status != http.StatusOK {
		t.Fatalf("GET /api/v1/plans/%s = %d; body=%s", wantPlanID, status, body)
	}
	var detailResp controllers.PlanDetailResponse
	mustJSON(t, body, &detailResp)
	if detailResp.ID != wantPlanID || len(detailResp.Steps) != 2 {
		t.Fatalf("detail = %+v", detailResp)
	}

	body, status, _ = doRequest(t, srv, http.MethodGet, "/api/v1/plans/session.does-not-exist", "")
	assertErrorCode(t, body, status, http.StatusNotFound, "PLAN_NOT_FOUND")
}

func TestPlansAPI_StreamEmitsReadyAndPlansChangedFromChatSetTurnPlan(t *testing.T) {
	srv, _, hook, sessID, _ := newPlansTestServer(t)
	wantPlanID := planviz.SessionPlanID(sessID)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+"/api/v1/plans/events?source=ao", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET /api/v1/plans/events: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("SSE status = %d, want 200", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("Content-Type = %q, want text/event-stream", ct)
	}

	reader := bufio.NewReader(resp.Body)
	readEvent := func() (string, string) {
		var evName, evData string
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				t.Fatalf("read SSE line: %v", err)
			}
			line = strings.TrimRight(line, "\r\n")
			if line == "" {
				return evName, evData
			}
			if after, ok := strings.CutPrefix(line, "event: "); ok {
				evName = after
			} else if after, ok := strings.CutPrefix(line, "data: "); ok {
				evData = after
			}
		}
	}

	name, _ := readEvent()
	if name != "ready" {
		t.Fatalf("first event = %q, want ready", name)
	}

	// Drive the real chat projection -> ChatStoreHook.SetTurnPlan -> Recorder -> Hub -> SSE path.
	projected, err := hook.ProjectProviderEvent(
		ctx, "conv-p1", sessID, "gen-1", "ev-sse-plan", "plan/updated", `{}`,
		time.Now().UTC(),
		func(txCtx context.Context) error {
			found, setErr := hook.SetTurnPlan(txCtx, "conv-p1", "pt-1", domain.ConversationPlan{
				Steps: []domain.ConversationPlanStep{
					{Text: "Read tokens", Status: domain.PlanStepCompleted},
					{Text: "Add dark mode", Status: domain.PlanStepCompleted},
				},
			})
			if setErr != nil || !found {
				t.Fatalf("SetTurnPlan = (%v, %v)", found, setErr)
			}
			return nil
		},
	)
	if err != nil || !projected {
		t.Fatalf("ProjectProviderEvent = (%v, %v)", projected, err)
	}

	name, data := readEvent()
	if name != "plans_changed" {
		t.Fatalf("second event = %q, want plans_changed", name)
	}
	var payload planviz.Event
	if err := json.Unmarshal([]byte(data), &payload); err != nil || payload.PlanID != wantPlanID {
		t.Fatalf("payload = %q (err=%v), want planId %s", data, err, wantPlanID)
	}
}

func TestPlansAPI_RefusesAgentTokens(t *testing.T) {
	srv, _, _, _, reg := newPlansTestServer(t)

	_, secret, err := reg.Create("test-agent", access.Grant{
		Level:    access.LevelOperate,
		Projects: []string{string(crewtest.Project)},
	}, time.Now().UTC())
	if err != nil {
		t.Fatalf("create agent token: %v", err)
	}

	for _, path := range []string{
		"/api/v1/plans",
		"/api/v1/plans/session.mer-plan-1",
		"/api/v1/plans/events",
	} {
		req, err := http.NewRequest(http.MethodGet, srv.URL+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+secret)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("GET %s with agent token: %v", path, err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusForbidden {
			t.Fatalf("GET %s with agent token = %d, want 403 Forbidden", path, resp.StatusCode)
		}
		if action, ok := access.ActionForRoute(http.MethodGet, path); ok {
			t.Fatalf("%s must not be in access catalog, found %s", path, action.ID)
		}
	}
}
