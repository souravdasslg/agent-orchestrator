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
	sess := seedPlanSession(t, st, "proj-rev", "sess-rev", now)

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
	rec, err := svc.TriggerPlanReview(ctx, plan.ID, "rev-secret")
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
	}, "rev-secret")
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
	}, "rev-secret")
	require.NoError(t, err)
	require.Equal(t, "matches", rec.Verdict)

	det, found, err = svc.Get(ctx, plan.ID)
	require.NoError(t, err)
	require.True(t, found)
	require.False(t, det.HasFailedGate)
	require.Equal(t, domain.PlanCheckChecked, det.StructuredPlan.Steps[0].Checks[0].State)
	require.Equal(t, domain.StructuredPlanFinished, det.StructuredPlan.State)
}

func TestPlanReviewerAuthNilLauncherSelfReviewAndSessionIDRace(t *testing.T) {
	ctx := context.Background()
	st, err := sqlite.Open(t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { _ = st.Close() })

	now := time.Now().UTC().Truncate(time.Second)
	sess := seedPlanSession(t, st, "proj-rev-sec", "sess-owner", now)

	svc := planviz.NewService(st, planviz.NewRecorder(st, nil), planviz.WithApprovalSecret("rev-secret"))
	t.Cleanup(svc.Close)

	plan, err := svc.ProposeStructuredPlan(ctx, sess.ID, planviz.ProposeStructuredPlanInput{
		Title: "Security review test",
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-12", Relation: "adds", Draft: joinTestDraft},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{
				ID:     "step-review",
				Title:  "Review",
				Checks: []planviz.ProposeStructuredPlanCheckInput{{ID: "chk-review", Text: "Matches", Kind: "review"}},
			},
		},
	})
	require.NoError(t, err)
	_, err = svc.ApproveStructuredPlan(ctx, plan.ID, "rev-secret")
	require.NoError(t, err)

	// Wrong secret is rejected on TriggerPlanReview and SubmitPlanReview.
	_, err = svc.TriggerPlanReview(ctx, plan.ID, "wrong-secret")
	require.Error(t, err)
	_, err = svc.SubmitPlanReview(ctx, plan.ID, planviz.PlanReviewSubmitInput{Verdict: "matches"}, "wrong-secret")
	require.Error(t, err)

	// Nil reviewLauncher returns 503 Unavailable and does not insert a stranded running row.
	_, err = svc.TriggerPlanReview(ctx, plan.ID, "rev-secret")
	require.Error(t, err)
	revs, err := st.ListPlanReviews(ctx, plan.ID)
	require.NoError(t, err)
	require.Empty(t, revs)

	// Plan owner cannot self-review via SubmitPlanReviewFromSession.
	_, err = svc.SubmitPlanReviewFromSession(ctx, sess.ID, planviz.PlanReviewSubmitInput{Verdict: "matches"})
	require.Error(t, err)

	// Assigned reviewer session succeeds while running; SetPlanReviewSessionID preserves verdict if completed early.
	svc.SetPlanReviewLauncher(func(lCtx context.Context, req planviz.PlanReviewLaunchRequest) (string, error) {
		require.NoError(t, st.SetPlanReviewSessionID(lCtx, req.ReviewID, "sess-reviewer-1"))
		_, submitErr := svc.SubmitPlanReviewFromSession(lCtx, "sess-reviewer-1", planviz.PlanReviewSubmitInput{
			Verdict: "matches",
			Summary: "Fast reviewer finished before launcher returned",
		})
		require.NoError(t, submitErr)
		return "sess-reviewer-1", nil
	})
	_, err = svc.TriggerPlanReview(ctx, plan.ID, "rev-secret")
	require.NoError(t, err)

	latest, ok, err := st.GetLatestPlanReview(ctx, plan.ID)
	require.NoError(t, err)
	require.True(t, ok)
	require.Equal(t, "completed", latest.Status)
	require.Equal(t, "matches", latest.Verdict)
	require.Equal(t, "sess-reviewer-1", latest.ReviewerSessionID)

	// Completed reviewer session cannot re-submit.
	_, err = svc.SubmitPlanReviewFromSession(ctx, "sess-reviewer-1", planviz.PlanReviewSubmitInput{Verdict: "differs"})
	require.Error(t, err)
}
