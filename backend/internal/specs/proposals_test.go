package specs_test

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/gitexec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

func seedSpecSession(t *testing.T, st *store.Store, id domain.SessionID, projectID domain.ProjectID, meta domain.SessionMetadata, now time.Time) domain.SessionRecord {
	t.Helper()
	sess, err := st.CreateSession(context.Background(), domain.SessionRecord{
		ID:        id,
		ProjectID: projectID,
		Harness:   domain.HarnessClaudeCode,
		Kind:      domain.KindWorker,
		Activity:  domain.Activity{State: domain.ActivityActive, LastActivityAt: now},
		Metadata:  meta,
		CreatedAt: now,
		UpdatedAt: now,
	})
	require.NoError(t, err)
	return sess
}

func TestSpecProposalsApproveWithPlanMidRunStaleAndReject(t *testing.T) {
	ctx := context.Background()
	st, specSvc, repoDir := initSpecRepo(t)

	// Seed existing F-3 on main.
	_, err := specSvc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{
		Area:      "reports",
		Slug:      "reports",
		FeatureID: "F-3",
		Title:     "Reports",
		Status:    specs.StatusShipped,
		Why:       "Core reports view.",
		Requirements: []specs.Requirement{
			{ID: "R-1", Text: "Render table rows"},
		},
	}, "spec-secret-123")
	require.NoError(t, err)

	// Create a worktree on a plan branch so plan commits land on the plan's branch, not main.
	wtDir := t.TempDir()
	_, err = gitexec.Run(ctx, repoDir, "worktree", "add", "-b", "crew/export-csv", wtDir, "main")
	require.NoError(t, err)
	t.Cleanup(func() {
		_, _ = gitexec.Run(ctx, repoDir, "worktree", "remove", "--force", wtDir)
	})

	now := time.Now().UTC().Truncate(time.Second)
	sess := seedSpecSession(t, st, "sess-cap", "proj-spec", domain.SessionMetadata{Branch: "crew/export-csv", WorkspacePath: wtDir}, now)

	notices := []string{}
	specSvc.SetProposerNotifier(func(_ context.Context, _ domain.ProjectID, _, _, message string) {
		notices = append(notices, message)
	})

	rec := planviz.NewRecorder(st, nil)
	planSvc := planviz.NewService(st, rec, planviz.WithApprovalSecret("spec-secret-123"))
	t.Cleanup(planSvc.Close)
	planSvc.SetPlanSpecHooks(specSvc.SyncPlanProposals, func(ctx context.Context, plan domain.StructuredPlan) error {
		_, err := specSvc.AcceptPlanProposals(ctx, plan)
		return err
	})

	f12Draft := "---\nid: F-12\ntitle: CSV export\nstatus: planned\npart_of: F-3\n---\n\n## Why\n\nExport CSV.\n\n## Requirements\n\n- R-1 Any report exports as CSV\n- R-2 A 50k-row report exports in under 2 seconds\n"
	f3Updated := "---\nid: F-3\ntitle: Reports\nstatus: shipped\n---\n\n## Why\n\nCore reports view.\n\n## Requirements\n\n- R-1 Render table rows\n- R-2 Every report toolbar has an Export button\n"

	// Propose a plan touching both F-12 (adds) and F-3 (changes).
	plan, err := planSvc.ProposeStructuredPlan(ctx, sess.ID, planviz.ProposeStructuredPlanInput{
		Title: "Add CSV export",
		Why:   "Let users export reports",
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-12", Relation: "adds", Area: "reports", Slug: "csv-export", Draft: f12Draft},
			{FeatureID: "F-3", Relation: "changes", Draft: f3Updated},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{
				ID:           "step-1",
				Title:        "Write CSV exporter",
				Requirements: []string{"F-12 R-1", "F-3 R-2"},
				Checks: []planviz.ProposeStructuredPlanCheckInput{
					{ID: "chk-1", Text: "CSV unit tests", Kind: "command", Proof: "go test ./..."},
				},
			},
		},
	})
	require.NoError(t, err)

	// Approving the plan commits BOTH F-12 (status: building) and F-3 in ONE commit on crew/export-csv!
	beforeMainSHA, err := gitexec.HeadShortSHA(ctx, repoDir)
	require.NoError(t, err)

	_, err = planSvc.ApproveStructuredPlan(ctx, plan.ID, "spec-secret-123")
	require.NoError(t, err)

	// main did NOT move.
	afterMainSHA, err := gitexec.HeadShortSHA(ctx, repoDir)
	require.NoError(t, err)
	require.Equal(t, beforeMainSHA, afterMainSHA)

	// crew/export-csv has ONE commit touching both files, and F-12 is set to building.
	logOut, err := gitexec.Run(ctx, wtDir, "log", "-1", "--name-only", "--format=%s")
	require.NoError(t, err)
	require.Contains(t, logOut, "spec: F-12 v1, F-3 v2 — Add CSV export")
	require.Contains(t, logOut, "specs/features/reports/csv-export.md")
	require.Contains(t, logOut, "specs/features/reports/reports.md")

	f12OnBranch, err := gitexec.ShowFile(ctx, wtDir, "HEAD", "specs/features/reports/csv-export.md")
	require.NoError(t, err)
	parsedF12, err := specs.Parse(f12OnBranch)
	require.NoError(t, err)
	require.Equal(t, specs.StatusBuilding, parsedF12.Status)

	// Mid-run standalone proposal on F-3 on main (edit), accepted cleanly.
	midProp, err := specSvc.ProposeSpec(ctx, sess.ID, specs.ProposeSpecInput{
		FeatureID: "F-3",
		Content:   strings.Replace(f3Updated, "Export button", "CSV Export button", 1),
		Summary:   "clarify button text",
		Reason:    "clearer wording",
	})
	require.NoError(t, err)
	require.Equal(t, "pending", midProp.State)
	require.False(t, midProp.Stale)
	require.NotEmpty(t, midProp.Patch)

	// Create a second proposal on F-3 BEFORE accepting the first so it becomes stale.
	staleProp, err := specSvc.ProposeSpec(ctx, sess.ID, specs.ProposeSpecInput{
		FeatureID: "F-3",
		Content:   strings.Replace(f3Updated, "Export button", "Download button", 1),
		Summary:   "conflicting edit",
	})
	require.NoError(t, err)

	accepted, err := specSvc.AcceptProposal(ctx, "proj-spec", midProp.ID, "spec-secret-123")
	require.NoError(t, err)
	require.Equal(t, "accepted", accepted.State)
	require.NotEmpty(t, accepted.CommitSHA)

	// Now staleProp is stale and AcceptProposal must refuse with SPEC_PROPOSAL_STALE and notify proposer.
	listed, err := specSvc.ListProposals(ctx, "proj-spec", "pending")
	require.NoError(t, err)
	require.Len(t, listed, 1)
	require.True(t, listed[0].Stale)

	_, err = specSvc.AcceptProposal(ctx, "proj-spec", staleProp.ID, "spec-secret-123")
	var apiErr *apierr.Error
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "SPEC_PROPOSAL_STALE", apiErr.Code)
	require.NotEmpty(t, notices)

	// Reply and Reject both notify proposer.
	_, err = specSvc.ReplyProposal(ctx, "proj-spec", staleProp.ID, "please rebase on v2", "spec-secret-123")
	require.NoError(t, err)
	rejected, err := specSvc.RejectProposal(ctx, "proj-spec", staleProp.ID, "superseded by midProp", "spec-secret-123")
	require.NoError(t, err)
	require.Equal(t, "rejected", rejected.State)
	require.GreaterOrEqual(t, len(notices), 3)
}

func TestSpecProposalsSecurityGuardsAndDeletedEditTarget(t *testing.T) {
	ctx := context.Background()
	st, specSvc, repoDir := initSpecRepo(t)

	// Seed F-3 in proj-spec.
	created, err := specSvc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{
		Area:      "reports",
		Slug:      "reports",
		FeatureID: "F-3",
		Title:     "Reports",
		Status:    specs.StatusShipped,
		Why:       "Core reports.",
	}, "spec-secret-123")
	require.NoError(t, err)

	// Seed a second project with its own plan to test cross-project planId refusal.
	otherDir := t.TempDir()
	now := time.Now().UTC().Truncate(time.Second)
	require.NoError(t, st.UpsertProject(ctx, domain.ProjectRecord{ID: "proj-other", Path: otherDir, RegisteredAt: now}))
	otherSess := seedSpecSession(t, st, "sess-other", "proj-other", domain.SessionMetadata{}, now)
	planSvc := planviz.NewService(st, planviz.NewRecorder(st, nil), planviz.WithApprovalSecret("spec-secret-123"))
	t.Cleanup(planSvc.Close)
	otherPlan, err := planSvc.ProposeStructuredPlan(ctx, otherSess.ID, planviz.ProposeStructuredPlanInput{
		Title: "Other project plan",
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-1", Relation: "adds", Draft: "---\nid: F-1\ntitle: Other\nstatus: planned\n---\n\n## Why\n\nOther.\n"},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{ID: "s1", Title: "Do", Checks: []planviz.ProposeStructuredPlanCheckInput{{ID: "c1", Text: "ok", Kind: "manual"}}},
		},
	})
	require.NoError(t, err)

	sess := seedSpecSession(t, st, "sess-proj1", "proj-spec", domain.SessionMetadata{}, now)

	// Cross-project planId must be rejected.
	_, err = specSvc.ProposeSpec(ctx, sess.ID, specs.ProposeSpecInput{
		FeatureID: "F-4",
		PlanID:    otherPlan.ID,
		Content:   "---\nid: F-4\ntitle: New feature\nstatus: planned\n---\n\n## Why\n\nNew.\n",
	})
	var apiErr *apierr.Error
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, apierr.KindForbidden, apiErr.Kind)

	// kind=new with burned ID <= HighestFeatureNum (F-2 <= 3) must be rejected.
	_, err = specSvc.ProposeSpec(ctx, sess.ID, specs.ProposeSpecInput{
		FeatureID: "F-2",
		Area:      "reports",
		Slug:      "fresh-slug",
		Content:   "---\nid: F-2\ntitle: Burned ID\nstatus: planned\n---\n\n## Why\n\nBurned.\n",
	})
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "SPEC_ID_REUSED", apiErr.Code)

	// kind=new targeting an existing relPath on disk must be rejected.
	_, err = specSvc.ProposeSpec(ctx, sess.ID, specs.ProposeSpecInput{
		FeatureID: "F-4",
		Path:      created.Path,
		Content:   "---\nid: F-4\ntitle: Clobber reports\nstatus: planned\n---\n\n## Why\n\nClobber.\n",
	})
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "SPEC_FILE_EXISTS", apiErr.Code)

	// ReplyProposal without configured notifier returns 503 Unavailable.
	editProp, err := specSvc.ProposeSpec(ctx, sess.ID, specs.ProposeSpecInput{
		FeatureID: "F-3",
		Content:   "---\nid: F-3\ntitle: Reports updated\nstatus: shipped\n---\n\n## Why\n\nUpdated.\n",
	})
	require.NoError(t, err)
	require.Contains(t, editProp.Patch, "--- a/"+created.Path)
	require.Contains(t, editProp.Patch, "+++ b/"+created.Path)

	_, err = specSvc.ReplyProposal(ctx, "proj-spec", editProp.ID, "hello", "spec-secret-123")
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, apierr.KindUnavailable, apiErr.Kind)

	// Deleting edit target on disk makes AcceptProposal fail with SPEC_PROPOSAL_STALE.
	require.NoError(t, os.Remove(filepath.Join(repoDir, filepath.FromSlash(created.Path))))
	_, err = specSvc.AcceptProposal(ctx, "proj-spec", editProp.ID, "spec-secret-123")
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "SPEC_PROPOSAL_STALE", apiErr.Code)
}
