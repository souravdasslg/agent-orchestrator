package planviz_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

func TestPlanReviewerPassDiffersAndMatches(t *testing.T) {
	ctx := context.Background()
	st, err := sqlite.Open(t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { _ = st.Close() })

	now := time.Now().UTC().Truncate(time.Second)
	require.NoError(t, st.UpsertProject(ctx, domain.ProjectRecord{
		ID:           "proj-rev",
		Path:         t.TempDir(),
		RegisteredAt: now,
	}))
	sess, err := st.CreateSession(ctx, domain.SessionRecord{
		ID:        "sess-rev",
		ProjectID: "proj-rev",
		Harness:   domain.HarnessClaudeCode,
		Kind:      domain.KindWorker,
		Activity:  domain.Activity{State: domain.ActivityActive, LastActivityAt: now},
		CreatedAt: now,
		UpdatedAt: now,
	})
	require.NoError(t, err)

	svc := planviz.NewService(st, planviz.NewRecorder(st, nil), planviz.WithApprovalSecret("rev-secret"))
	t.Cleanup(svc.Close)

	var launchedPrompt string
	svc.SetPlanReviewLauncher(func(_ context.Context, req planviz.PlanReviewLaunchRequest) (string, error) {
		launchedPrompt = req.Prompt
		return "rev-sess-1", nil
	})

	plan, err := svc.ProposeStructuredPlan(ctx, sess.ID, planviz.ProposeStructuredPlanInput{
		Title: "Add CSV export",
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-12", Relation: "adds", Draft: joinTestDraft},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{
				ID:    "step-review",
				Title: "Review against approved plan",
				Checks: []planviz.ProposeStructuredPlanCheckInput{
					{ID: "chk-review", Text: "Reviewer: matches the approved plan", Kind: "review"},
				},
			},
		},
	})
	require.NoError(t, err)
	_, err = svc.ApproveStructuredPlan(ctx, plan.ID, "rev-secret")
	require.NoError(t, err)

	// Trigger reviewer pass and verify prompt carries approved plan.
	rec, err := svc.TriggerPlanReview(ctx, plan.ID)
	require.NoError(t, err)
	require.Equal(t, "running", rec.Status)
	require.True(t, strings.Contains(launchedPrompt, "Add CSV export"))
	require.True(t, strings.Contains(launchedPrompt, "plan_review"))

	// Reviewer submits differs with notes -> review check fails and notes are surfaced on detail.
	rec, err = svc.SubmitPlanReview(ctx, plan.ID, planviz.PlanReviewSubmitInput{
		Verdict: "differs",
		Summary: "Missing empty-report header test",
		Notes: []store.PlanReviewNote{
			{Kind: "missing", Text: "No test for empty report header row", StepID: "step-review"},
		},
	})
	require.NoError(t, err)
	require.Equal(t, "differs", rec.Verdict)

	det, found, err := svc.Get(ctx, plan.ID)
	require.NoError(t, err)
	require.True(t, found)
	require.True(t, det.HasFailedGate)
	require.NotNil(t, det.LatestReview)
	require.Equal(t, "differs", det.LatestReview.Verdict)
	require.Len(t, det.LatestReview.Notes, 1)
	require.Equal(t, domain.PlanCheckFailed, det.StructuredPlan.Steps[0].Checks[0].State)

	// Second pass submits matches -> review check closes and plan finishes.
	rec, err = svc.SubmitPlanReview(ctx, plan.ID, planviz.PlanReviewSubmitInput{
		Verdict: "matches",
		Summary: "All approved requirements and checks match",
	})
	require.NoError(t, err)
	require.Equal(t, "matches", rec.Verdict)

	det, found, err = svc.Get(ctx, plan.ID)
	require.NoError(t, err)
	require.True(t, found)
	require.False(t, det.HasFailedGate)
	require.Equal(t, domain.PlanCheckChecked, det.StructuredPlan.Steps[0].Checks[0].State)
	require.Equal(t, domain.StructuredPlanFinished, det.StructuredPlan.State)
}
