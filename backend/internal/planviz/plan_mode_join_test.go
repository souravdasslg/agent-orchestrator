package planviz_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

const joinTestDraft = `---
id: F-12
title: CSV export
status: planned
---

## Why

Export CSV.

## Requirements

- R-1 Reports export as CSV
`

func seedPlanModeConversation(t *testing.T, st *sqlite.Store, sessionID domain.SessionID) (domain.SessionID, string) {
	t.Helper()
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	require.NoError(t, st.UpsertProject(ctx, domain.ProjectRecord{
		ID:           "proj-pm",
		Path:         t.TempDir(),
		RegisteredAt: now,
	}))
	sess, err := st.CreateSession(ctx, domain.SessionRecord{
		ID:        sessionID,
		ProjectID: "proj-pm",
		Harness:   domain.HarnessClaudeCode,
		Kind:      domain.KindWorker,
		Activity:  domain.Activity{State: domain.ActivityActive, LastActivityAt: now},
		CreatedAt: now,
		UpdatedAt: now,
	})
	require.NoError(t, err)
	convID := "conv-" + string(sess.ID)
	_, err = st.CreateConversation(ctx, convID, domain.ConversationScopeSession, "proj-pm", sess.ID, now)
	require.NoError(t, err)
	_, err = st.AppendUserMessage(ctx, convID, sess.ID, "gen-1", domain.ConversationMessage{
		ID: "msg-1", Origin: domain.MessageOriginHuman, Text: "Plan CSV export", ClientMessageID: "c-1", CreatedAt: now,
	}, "pt-1", now)
	require.NoError(t, err)
	return sess.ID, convID
}

func proposeMinimalPlan(t *testing.T, svc *planviz.Service, sid domain.SessionID) domain.StructuredPlan {
	t.Helper()
	plan, err := svc.ProposeStructuredPlan(context.Background(), sid, planviz.ProposeStructuredPlanInput{
		Title: "Add CSV export",
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-12", Relation: "adds", Draft: joinTestDraft},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{
				ID:           "step-1",
				Title:        "Write CSV writer",
				Requirements: []string{"F-12 R-1"},
				Checks: []planviz.ProposeStructuredPlanCheckInput{
					{ID: "chk-1", Text: "Tests pass", Kind: "command", Proof: "go test ./..."},
				},
			},
		},
	})
	require.NoError(t, err)
	return plan
}

func TestPlanModeJoinMainApproveRejectAndFallback(t *testing.T) {
	ctx := context.Background()

	// 1. Main path: propose before ExitPlanMode, then switch_mode approval resolves as accepted.
	st1, err := sqlite.Open(t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { _ = st1.Close() })
	sid1, conv1 := seedPlanModeConversation(t, st1, "sess-main-ok")
	svc1 := planviz.NewService(st1, planviz.NewRecorder(st1, nil))
	t.Cleanup(svc1.Close)

	plan1 := proposeMinimalPlan(t, svc1, sid1)
	require.Equal(t, domain.StructuredPlanProposed, plan1.State)

	now := time.Now().UTC().Add(time.Second)
	require.NoError(t, st1.UpsertActivity(ctx, conv1, "pt-1", domain.ConversationActivity{
		ID:        "act-1",
		Kind:      domain.ActivityKindApproval,
		Status:    domain.ActivityStatusResolved,
		Summary:   "Plan approval",
		Detail:    []byte(`{"toolKind":"switch_mode","decision":"approve","input":{"plan":"Add CSV export"}}`),
		CreatedAt: now,
		UpdatedAt: now,
	}, now))

	detail, found, err := svc1.Get(ctx, plan1.ID)
	require.NoError(t, err)
	require.True(t, found)
	require.Equal(t, domain.StructuredPlanApproved, detail.StructuredPlan.State)

	// 2. Main path: switch_mode approval resolves as denied -> plan cancelled.
	st2, err := sqlite.Open(t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { _ = st2.Close() })
	sid2, conv2 := seedPlanModeConversation(t, st2, "sess-main-deny")
	svc2 := planviz.NewService(st2, planviz.NewRecorder(st2, nil))
	t.Cleanup(svc2.Close)

	plan2 := proposeMinimalPlan(t, svc2, sid2)
	now2 := time.Now().UTC().Add(time.Second)
	require.NoError(t, st2.UpsertActivity(ctx, conv2, "pt-1", domain.ConversationActivity{
		ID:        "act-2",
		Kind:      domain.ActivityKindApproval,
		Status:    domain.ActivityStatusResolved,
		Summary:   "Plan approval",
		Detail:    []byte(`{"toolKind":"switch_mode","decision":"deny"}`),
		CreatedAt: now2,
		UpdatedAt: now2,
	}, now2))

	detail2, found, err := svc2.Get(ctx, plan2.ID)
	require.NoError(t, err)
	require.True(t, found)
	require.Equal(t, domain.StructuredPlanCancelled, detail2.StructuredPlan.State)

	// 3. Fallback path: switch_mode was accepted BEFORE plan_propose -> proposal counts as approved.
	st3, err := sqlite.Open(t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { _ = st3.Close() })
	sid3, conv3 := seedPlanModeConversation(t, st3, "sess-fallback")
	svc3 := planviz.NewService(st3, planviz.NewRecorder(st3, nil))
	t.Cleanup(svc3.Close)

	acceptedAt := time.Now().UTC().Add(-2 * time.Second)
	require.NoError(t, st3.UpsertActivity(ctx, conv3, "pt-1", domain.ConversationActivity{
		ID:        "act-3",
		Kind:      domain.ActivityKindApproval,
		Status:    domain.ActivityStatusResolved,
		Summary:   "Plan approval",
		Detail:    []byte(`{"toolKind":"switch_mode","decision":"approve"}`),
		CreatedAt: acceptedAt,
		UpdatedAt: acceptedAt,
	}, acceptedAt))

	plan3 := proposeMinimalPlan(t, svc3, sid3)
	require.Equal(t, domain.StructuredPlanApproved, plan3.State)
	require.NotNil(t, plan3.ApprovedAt)
}
