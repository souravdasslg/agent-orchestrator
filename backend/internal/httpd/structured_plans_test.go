package httpd_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/access"
	"github.com/aoagents/agent-orchestrator/backend/internal/config"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/controllers"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

const testPlanDraft = `---
id: F-12
title: CSV export
status: planned
---

## Why

Export reports cleanly.

## Requirements

- R-1 Reports export as CSV
`

func setupStructuredPlansRouter(t *testing.T, secret string) (http.Handler, *access.Registry, domain.SessionID) {
	t.Helper()
	ctx := context.Background()
	st, err := sqlite.Open(t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { _ = st.Close() })

	now := time.Now().UTC().Truncate(time.Second)
	require.NoError(t, st.UpsertProject(ctx, domain.ProjectRecord{
		ID:           "proj-1",
		Path:         t.TempDir(),
		RegisteredAt: now,
	}))
	sess, err := st.CreateSession(ctx, domain.SessionRecord{
		ID:        "sess-1",
		ProjectID: "proj-1",
		Harness:   domain.HarnessClaudeCode,
		Kind:      domain.KindWorker,
		Activity:  domain.Activity{State: domain.ActivityActive, LastActivityAt: now},
		CreatedAt: now,
		UpdatedAt: now,
	})
	require.NoError(t, err)

	rec := planviz.NewRecorder(st, nil)
	svc := planviz.NewService(st, rec, planviz.WithApprovalSecret(secret))
	t.Cleanup(svc.Close)

	reg, err := access.LoadRegistry(access.TokensPath(t.TempDir()))
	require.NoError(t, err)

	return httpd.NewRouterWithControl(config.Config{DataDir: t.TempDir()}, nil, nil, httpd.APIDeps{
		Plans:           svc,
		StructuredPlans: svc,
		Access:          reg,
	}, httpd.ControlDeps{}), reg, sess.ID
}

func doJSONReq(t *testing.T, handler http.Handler, method, url string, body any, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		require.NoError(t, json.NewEncoder(&buf).Encode(body))
	}
	req := httptest.NewRequest(method, url, &buf)
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	return rr
}

func TestStructuredPlanRoutesLifecycleAndSecurity(t *testing.T) {
	const desktopSecret = "desktop-secret-for-test-999"
	router, reg, sid := setupStructuredPlansRouter(t, desktopSecret)
	planID := "session." + string(sid)

	proposePayload := map[string]any{
		"title": "Add CSV export",
		"why":   "Users need CSV files",
		"features": []map[string]any{
			{"featureId": "F-12", "relation": "adds", "draft": testPlanDraft},
		},
		"steps": []map[string]any{
			{
				"id":           "step-writer",
				"title":        "Write CSV writer",
				"requirements": []string{"F-12 R-1"},
				"checks": []map[string]any{
					{
						"id":          "chk-export",
						"text":        "Export test passes",
						"requirement": "F-12 R-1",
						"kind":        "command",
						"proof":       "echo ok",
					},
				},
			},
			{
				"id":           "step-verify",
				"title":        "Verify empty CSV",
				"needs":        []string{"step-writer"},
				"requirements": []string{"F-12 R-1"},
				"checks": []map[string]any{
					{
						"id":   "chk-manual",
						"text": "Visual check",
						"kind": "manual",
					},
				},
			},
		},
	}

	// Token with read-only grant is refused on write routes.
	readGrant, err := access.NewGrant(access.LevelRead, nil, time.Time{})
	require.NoError(t, err)
	_, readSecret, err := reg.Create("read-only", readGrant, time.Now().UTC())
	require.NoError(t, err)
	rr := doJSONReq(t, router, http.MethodPost, "/api/v1/sessions/"+string(sid)+"/plan", proposePayload, map[string]string{
		"Authorization":       "Bearer " + readSecret,
		"X-AO-Caller-Session": string(sid),
	})
	require.Equal(t, http.StatusForbidden, rr.Code)

	// Session caller with operate grant succeeds.
	opGrant, err := access.NewGrant(access.LevelOperate, nil, time.Time{})
	require.NoError(t, err)
	_, opSecret, err := reg.Create("operate", opGrant, time.Now().UTC())
	require.NoError(t, err)
	rr = doJSONReq(t, router, http.MethodPost, "/api/v1/sessions/"+string(sid)+"/plan", proposePayload, map[string]string{
		"Authorization":       "Bearer " + opSecret,
		"X-AO-Caller-Session": string(sid),
	})
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())

	// App-only routes must refuse: no secret, wrong secret, and session caller even with secret.
	appOnlyCases := []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodPost, "/api/v1/plans/" + planID + "/approve", nil},
		{http.MethodPost, "/api/v1/plans/" + planID + "/checks/chk-export/decide", map[string]any{"decision": "accept"}},
		{http.MethodPost, "/api/v1/plans/" + planID + "/steps/step-writer/send-back", map[string]any{"note": "retry"}},
	}
	for _, tc := range appOnlyCases {
		rr = doJSONReq(t, router, tc.method, tc.path, tc.body, nil)
		require.Equal(t, http.StatusForbidden, rr.Code, "no secret on %s", tc.path)
		rr = doJSONReq(t, router, tc.method, tc.path, tc.body, map[string]string{
			controllers.CrewApprovalSecretHeader: "wrong-secret",
		})
		require.Equal(t, http.StatusForbidden, rr.Code, "wrong secret on %s", tc.path)
		rr = doJSONReq(t, router, tc.method, tc.path, tc.body, map[string]string{
			controllers.CrewApprovalSecretHeader: desktopSecret,
			"X-AO-Caller-Session":                string(sid),
		})
		require.Equal(t, http.StatusForbidden, rr.Code, "session caller on %s", tc.path)
	}

	// Desktop app approves with valid secret.
	rr = doJSONReq(t, router, http.MethodPost, "/api/v1/plans/"+planID+"/approve", nil, map[string]string{
		controllers.CrewApprovalSecretHeader: desktopSecret,
	})
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())

	// Session starts step and records a failing check run -> step fails and downstream step blocks.
	rr = doJSONReq(t, router, http.MethodPost, "/api/v1/sessions/"+string(sid)+"/plan/steps/step-writer", map[string]any{
		"action": "start",
	}, map[string]string{"X-AO-Caller-Session": string(sid)})
	require.Equal(t, http.StatusOK, rr.Code)

	rr = doJSONReq(t, router, http.MethodPost, "/api/v1/sessions/"+string(sid)+"/plan/checks/chk-export/runs", map[string]any{
		"exitCode": 1,
		"value":    "5.8 s",
	}, map[string]string{"X-AO-Caller-Session": string(sid)})
	require.Equal(t, http.StatusOK, rr.Code)

	// GET /api/v1/plans/{planId} reflects failed gate and blocked downstream step.
	rr = doJSONReq(t, router, http.MethodGet, "/api/v1/plans/"+planID, nil, nil)
	require.Equal(t, http.StatusOK, rr.Code)
	var detail controllers.PlanDetailResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &detail))
	require.True(t, detail.Structured)
	require.True(t, detail.HasFailedGate)
	require.NotNil(t, detail.StructuredPlan)
	require.Equal(t, domain.StructuredStepFailed, detail.StructuredPlan.Steps[0].State)
	require.Equal(t, domain.StructuredStepBlocked, detail.StructuredPlan.Steps[1].State)

	// Desktop sends back step-writer -> step running, tries=2, downstream unblocked.
	rr = doJSONReq(t, router, http.MethodPost, "/api/v1/plans/"+planID+"/steps/step-writer/send-back", map[string]any{
		"note": "optimize chunk flush",
	}, map[string]string{controllers.CrewApprovalSecretHeader: desktopSecret})
	require.Equal(t, http.StatusOK, rr.Code)

	// Passing run closes step-writer; desktop ticks manual check on step-verify -> plan finishes.
	rr = doJSONReq(t, router, http.MethodPost, "/api/v1/sessions/"+string(sid)+"/plan/checks/chk-export/runs", map[string]any{
		"exitCode": 0,
		"value":    "1.4 s",
	}, map[string]string{"X-AO-Caller-Session": string(sid)})
	require.Equal(t, http.StatusOK, rr.Code)

	rr = doJSONReq(t, router, http.MethodPost, "/api/v1/plans/"+planID+"/checks/chk-manual/decide", map[string]any{
		"decision": "tick",
	}, map[string]string{controllers.CrewApprovalSecretHeader: desktopSecret})
	require.Equal(t, http.StatusOK, rr.Code)

	rr = doJSONReq(t, router, http.MethodGet, "/api/v1/plans/"+planID, nil, nil)
	require.Equal(t, http.StatusOK, rr.Code)
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &detail))
	require.Equal(t, domain.StructuredPlanFinished, detail.StructuredPlan.State)
}
