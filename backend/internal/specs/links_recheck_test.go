package specs_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/gitexec"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
)

func TestSpecRequirementPropagationShippedCommitRecheckDismissAndExport(t *testing.T) {
	ctx := context.Background()
	st, specSvc, repoDir := initSpecRepo(t)

	// Create F-7 (Sign in) and F-9 (Sessions, needs F-7 + unknown link F-999).
	f7, err := specSvc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{
		Area:      "accounts",
		Slug:      "sign-in",
		FeatureID: "F-7",
		Title:     "Sign in",
		Status:    specs.StatusShipped,
		Why:       "Auth.",
		Requirements: []specs.Requirement{
			{ID: "R-1", Text: "Users can sign in with email and password"},
		},
	}, "spec-secret-123")
	require.NoError(t, err)

	_, err = specSvc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{
		Area:      "accounts",
		Slug:      "sessions",
		FeatureID: "F-9",
		Title:     "Sessions",
		Status:    specs.StatusPlanned,
		Needs:     []string{"F-7", "F-999"},
		Why:       "Session tokens.",
	}, "spec-secret-123")
	require.NoError(t, err)

	// Worktree for plan branch adding F-12.
	wtDir := t.TempDir()
	_, err = gitexec.Run(ctx, repoDir, "worktree", "add", "-b", "feat/csv", wtDir, "main")
	require.NoError(t, err)
	t.Cleanup(func() { _, _ = gitexec.Run(ctx, repoDir, "worktree", "remove", "--force", wtDir) })

	now := time.Now().UTC().Truncate(time.Second)
	sess := seedSpecSession(t, st, "sess-s4", "proj-spec", domain.SessionMetadata{Branch: "feat/csv", WorkspacePath: wtDir}, now)

	planSvc := planviz.NewService(st, planviz.NewRecorder(st, nil), planviz.WithApprovalSecret("spec-secret-123"))
	t.Cleanup(planSvc.Close)
	planSvc.SetPlanSpecHooks(specSvc.SyncPlanProposals, func(ctx context.Context, plan domain.StructuredPlan) error {
		_, err := specSvc.AcceptPlanProposals(ctx, plan)
		return err
	})
	planSvc.SetOnPlanUpdated(specSvc.OnPlanUpdated)

	f12Draft := "---\nid: F-12\ntitle: CSV export\nstatus: planned\n---\n\n## Why\n\nCSV.\n\n## Requirements\n\n- R-1 Export CSV\n"
	plan, err := planSvc.ProposeStructuredPlan(ctx, sess.ID, planviz.ProposeStructuredPlanInput{
		Title: "Add CSV export",
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-12", Relation: "adds", Area: "reports", Slug: "csv-export", Draft: f12Draft},
			{FeatureID: "F-7", Relation: "changes"},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{
				ID:           "step-a",
				Title:        "Part A of R-1",
				Requirements: []string{"F-12 R-1", "F-7 R-1"},
				Checks:       []planviz.ProposeStructuredPlanCheckInput{{ID: "chk-a", Text: "Part A", Requirement: "F-12 R-1", Kind: "manual"}},
			},
			{
				ID:           "step-b",
				Title:        "Part B of R-1",
				Needs:        []string{"step-a"},
				Requirements: []string{"F-12 R-1"},
				Checks:       []planviz.ProposeStructuredPlanCheckInput{{ID: "chk-b", Text: "Part B", Requirement: "F-12 R-1", Kind: "manual"}},
			},
		},
	})
	require.NoError(t, err)

	// Approve -> commits F-12 with status: building on plan branch.
	_, err = planSvc.ApproveStructuredPlan(ctx, plan.ID, "spec-secret-123")
	require.NoError(t, err)

	// Tick step-a -> F-7 R-1 turns checked (only step-a delivers it), while F-12 R-1 waits for step-b!
	_, err = planSvc.DecideStructuredCheck(ctx, plan.ID, "chk-a", planviz.StructuredCheckDecisionInput{Decision: "tick"}, "spec-secret-123")
	require.NoError(t, err)

	states, err := st.ListSpecRequirementStatesByProject(ctx, "proj-spec")
	require.NoError(t, err)
	stateMap := map[string]string{}
	for _, s := range states {
		stateMap[s.FeatureID+" "+s.RequirementID] = s.State
	}
	require.Equal(t, "checked", stateMap["F-7 R-1"])
	require.NotEqual(t, "checked", stateMap["F-12 R-1"])

	// Tick step-b -> F-12 R-1 turns checked AND plan finishes -> commits status: shipped on feat/csv!
	_, err = planSvc.DecideStructuredCheck(ctx, plan.ID, "chk-b", planviz.StructuredCheckDecisionInput{Decision: "tick"}, "spec-secret-123")
	require.NoError(t, err)

	states, err = st.ListSpecRequirementStatesByProject(ctx, "proj-spec")
	require.NoError(t, err)
	stateMap = map[string]string{}
	for _, s := range states {
		stateMap[s.FeatureID+" "+s.RequirementID] = s.State
	}
	require.Equal(t, "checked", stateMap["F-12 R-1"])

	rawShipped, err := gitexec.ShowFile(ctx, wtDir, "HEAD", "specs/features/reports/csv-export.md")
	require.NoError(t, err)
	parsedShipped, err := specs.Parse(rawShipped)
	require.NoError(t, err)
	require.Equal(t, specs.StatusShipped, parsedShipped.Status)

	// Editing F-7's R-1 text marks F-7 R-1 as recheck AND flags dependent F-9 as recheck!
	file7, err := specSvc.GetFile(ctx, "proj-spec", f7.Path)
	require.NoError(t, err)
	_, err = specSvc.UpdateFeature(ctx, "proj-spec", specs.UpdateSpecInput{
		Path:         f7.Path,
		Content:      strings.Replace(file7.Raw, "email and password", "passkey or email", 1),
		ExpectedHash: file7.Hash,
		Summary:      "add passkey login",
	}, "spec-secret-123")
	require.NoError(t, err)

	tree, err := specSvc.GetTree(ctx, "proj-spec")
	require.NoError(t, err)
	byID := map[string]specs.SpecTreeEntry{}
	for _, f := range tree.Features {
		byID[f.FeatureID] = f
	}
	require.Equal(t, "recheck", byID["F-7"].RequirementStates[0].State)
	require.Equal(t, "F-7 changed", byID["F-9"].RecheckReason)
	require.Equal(t, []string{"F-999"}, byID["F-9"].UnknownLinks)

	// Dismiss recheck clears it.
	require.NoError(t, specSvc.DismissRecheck(ctx, "proj-spec", specs.DismissRecheckInput{FeatureID: "F-9"}, "spec-secret-123"))
	require.NoError(t, specSvc.DismissRecheck(ctx, "proj-spec", specs.DismissRecheckInput{FeatureID: "F-7", RequirementID: "R-1"}, "spec-secret-123"))

	treeAfter, err := specSvc.GetTree(ctx, "proj-spec")
	require.NoError(t, err)
	for _, f := range treeAfter.Features {
		if f.FeatureID == "F-9" {
			require.Empty(t, f.RecheckReason)
		}
		if f.FeatureID == "F-7" {
			require.Equal(t, "checked", f.RequirementStates[0].State)
		}
	}

	// Export includes features and live checked state.
	exp, err := specSvc.ExportMarkdown(ctx, "proj-spec")
	require.NoError(t, err)
	require.Contains(t, exp.Markdown, "### F-7: Sign in")
	require.Contains(t, exp.Markdown, "- [x] **R-1**")
}

func TestRecheckPreservedAgainstOlderPlanUpdateAndRemovedReqDetected(t *testing.T) {
	ctx := context.Background()
	st, specSvc, _ := initSpecRepo(t)

	f7, err := specSvc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{
		Area:      "accounts",
		Slug:      "sign-in",
		FeatureID: "F-7",
		Title:     "Sign in",
		Status:    specs.StatusShipped,
		Why:       "Auth.",
		Requirements: []specs.Requirement{
			{ID: "R-1", Text: "Email login"},
			{ID: "R-2", Text: "Password reset"},
		},
	}, "spec-secret-123")
	require.NoError(t, err)

	_, err = specSvc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{
		Area:      "accounts",
		Slug:      "sessions",
		FeatureID: "F-9",
		Title:     "Sessions",
		Status:    specs.StatusPlanned,
		Needs:     []string{"F-7"},
		Why:       "Tokens.",
	}, "spec-secret-123")
	require.NoError(t, err)

	t1 := time.Now().UTC().Add(-2 * time.Minute)
	plan := domain.StructuredPlan{
		ID:        "session.recheck-test",
		ProjectID: "proj-spec",
		Title:     "Verify auth",
		State:     domain.StructuredPlanRunning,
		UpdatedAt: t1,
		Steps: []domain.StructuredPlanStep{
			{
				ID:        "step-1",
				Title:     "Check R-1 via check requirement",
				State:     domain.StructuredStepChecked,
				CheckedAt: &t1,
				Checks: []domain.StructuredPlanCheck{
					{ID: "chk-1", Text: "Login test", Requirement: "F-7 R-1", Kind: domain.PlanCheckManual, State: domain.PlanCheckChecked},
				},
			},
		},
	}

	// OnPlanUpdated must pick up ck.Requirement even when st.Requirements is empty.
	specSvc.OnPlanUpdated(ctx, plan)
	states, err := st.ListSpecRequirementStatesByProject(ctx, "proj-spec")
	require.NoError(t, err)
	require.Len(t, states, 1)
	require.Equal(t, "checked", states[0].State)

	// Editing F-7 to remove R-2 and change R-1 flags both R-1 recheck and F-9 recheck.
	file7, err := specSvc.GetFile(ctx, "proj-spec", f7.Path)
	require.NoError(t, err)
	updatedRaw := strings.Replace(file7.Raw, "Email login", "Passkey login", 1)
	updatedRaw = strings.Replace(updatedRaw, "\n- R-2 Password reset", "", 1)
	_, err = specSvc.UpdateFeature(ctx, "proj-spec", specs.UpdateSpecInput{
		Path:         f7.Path,
		Content:      updatedRaw,
		ExpectedHash: file7.Hash,
	}, "spec-secret-123")
	require.NoError(t, err)

	// Re-running OnPlanUpdated with the older checkedAt (t1) must NOT overwrite the newer recheck state!
	specSvc.OnPlanUpdated(ctx, plan)
	states, err = st.ListSpecRequirementStatesByProject(ctx, "proj-spec")
	require.NoError(t, err)
	require.Equal(t, "recheck", states[0].State)
}
