package specs_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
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
	st, specSvc, _ := newSpecProject(t)

	// Seed existing F-3.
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
	}, secret)
	require.NoError(t, err)

	now := time.Now().UTC().Truncate(time.Second)
	sess := seedSpecSession(t, st, "sess-cap", "proj-spec", domain.SessionMetadata{Branch: "crew/export-csv"}, now)

	notices := []string{}
	told := []domain.SessionID{}
	specSvc.SetProposerNotifier(func(_ context.Context, sessionID domain.SessionID, message string) {
		told = append(told, sessionID)
		notices = append(notices, message)
	})

	rec := planviz.NewRecorder(st, nil)
	planSvc := planviz.NewService(st, rec, planviz.WithApprovalSecret(secret))
	t.Cleanup(planSvc.Close)
	planSvc.SetPlanSpecHooks(specSvc.SyncPlanProposals, specSvc.AcceptPlanProposals)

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

	pendingForPlan, err := specSvc.ListProposals(ctx, "proj-spec", "pending")
	require.NoError(t, err)
	require.Len(t, pendingForPlan, 2)

	// Approving the plan saves both features at once, with the new one as building.
	_, err = planSvc.ApproveStructuredPlan(ctx, plan.ID, secret)
	require.NoError(t, err)
	f12, err := specSvc.GetFile(ctx, "proj-spec", "specs/features/reports/csv-export.md")
	require.NoError(t, err)
	require.Equal(t, strings.Replace(f12Draft, "planned", "building", 1), f12.Raw)
	f3, err := specSvc.GetFile(ctx, "proj-spec", "specs/features/reports/reports.md")
	require.NoError(t, err)
	require.Equal(t, f3Updated, f3.Raw)
	require.Equal(t, 2, f3.Version)
	accepted12, err := specSvc.ListProposals(ctx, "proj-spec", "accepted")
	require.NoError(t, err)
	require.Len(t, accepted12, 2)

	// Mid-run standalone proposal on F-3, accepted cleanly.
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

	// Another agent proposes a change to F-3 BEFORE the first is accepted, so its proposal becomes stale.
	rival := seedSpecSession(t, st, "sess-rival", "proj-spec", domain.SessionMetadata{}, now)
	staleProp, err := specSvc.ProposeSpec(ctx, rival.ID, specs.ProposeSpecInput{
		FeatureID: "F-3",
		Content:   strings.Replace(f3Updated, "Export button", "Download button", 1),
		Summary:   "conflicting edit",
	})
	require.NoError(t, err)

	accepted, err := specSvc.AcceptProposal(ctx, "proj-spec", midProp.ID, secret)
	require.NoError(t, err)
	require.Equal(t, "accepted", accepted.State)
	f3, err = specSvc.GetFile(ctx, "proj-spec", "specs/features/reports/reports.md")
	require.NoError(t, err)
	require.Equal(t, midProp.NewText, f3.Raw)

	// Now staleProp is stale and AcceptProposal must refuse with SPEC_PROPOSAL_STALE and notify proposer.
	listed, err := specSvc.ListProposals(ctx, "proj-spec", "pending")
	require.NoError(t, err)
	require.Len(t, listed, 1)
	require.True(t, listed[0].Stale)

	_, err = specSvc.AcceptProposal(ctx, "proj-spec", staleProp.ID, secret)
	var apiErr *apierr.Error
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "SPEC_PROPOSAL_STALE", apiErr.Code)
	require.NotEmpty(t, notices)

	// Reply and Reject both notify proposer.
	_, err = specSvc.ReplyProposal(ctx, "proj-spec", staleProp.ID, "please rebase on v2", secret)
	require.NoError(t, err)
	rejected, err := specSvc.RejectProposal(ctx, "proj-spec", staleProp.ID, "superseded by midProp", secret)
	require.NoError(t, err)
	require.Equal(t, "rejected", rejected.State)
	require.GreaterOrEqual(t, len(notices), 3)

	// The plan's session hears about a proposal whose proposer is gone.
	orphan := staleProp.SpecProposal
	orphan.ID, orphan.ProposedBy, orphan.PlanID, orphan.State = "sprop-orphan", "gone", plan.ID, "pending"
	require.NoError(t, st.InsertSpecProposal(ctx, orphan))
	_, err = specSvc.ReplyProposal(ctx, "proj-spec", orphan.ID, "who has this?", secret)
	require.NoError(t, err)
	require.Equal(t, []domain.SessionID{rival.ID, rival.ID, rival.ID, sess.ID}, told)
}

func TestSpecProposalsSecurityGuards(t *testing.T) {
	ctx := context.Background()
	st, specSvc, _ := newSpecProject(t)

	// Seed F-3 in proj-spec.
	created, err := specSvc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{
		Area:      "reports",
		Slug:      "reports",
		FeatureID: "F-3",
		Title:     "Reports",
		Status:    specs.StatusShipped,
		Why:       "Core reports.",
	}, secret)
	require.NoError(t, err)

	// Seed a second project with its own plan to test cross-project planId refusal.
	otherDir := t.TempDir()
	now := time.Now().UTC().Truncate(time.Second)
	require.NoError(t, st.UpsertProject(ctx, domain.ProjectRecord{ID: "proj-other", Path: otherDir, RegisteredAt: now}))
	otherSess := seedSpecSession(t, st, "sess-other", "proj-other", domain.SessionMetadata{}, now)
	planSvc := planviz.NewService(st, planviz.NewRecorder(st, nil), planviz.WithApprovalSecret(secret))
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

	// kind=new targeting an path of another feature must be rejected.
	_, err = specSvc.ProposeSpec(ctx, sess.ID, specs.ProposeSpecInput{
		FeatureID: "F-4",
		Path:      created.Path,
		Content:   "---\nid: F-4\ntitle: Clobber reports\nstatus: planned\n---\n\n## Why\n\nClobber.\n",
	})
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "SPEC_PATH_TAKEN", apiErr.Code)

	// ReplyProposal without configured notifier returns 503 Unavailable.
	editProp, err := specSvc.ProposeSpec(ctx, sess.ID, specs.ProposeSpecInput{
		FeatureID: "F-3",
		Content:   "---\nid: F-3\ntitle: Reports updated\nstatus: shipped\n---\n\n## Why\n\nUpdated.\n",
	})
	require.NoError(t, err)
	require.Contains(t, editProp.Patch, "--- a/"+created.Path)
	require.Contains(t, editProp.Patch, "+++ b/"+created.Path)

	_, err = specSvc.ReplyProposal(ctx, "proj-spec", editProp.ID, "hello", secret)
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, apierr.KindUnavailable, apiErr.Kind)
}

func TestFailedPlanApprovalSavesNothing(t *testing.T) {
	ctx := context.Background()
	st, specSvc, _ := newSpecProject(t)
	reports := createSpec(t, specSvc, specs.CreateSpecInput{FeatureID: "F-1", Area: "reports", Title: "Reports"})
	sess := seedSpecSession(t, st, "sess-plan", "proj-spec", domain.SessionMetadata{}, time.Now().UTC())
	planSvc := planviz.NewService(st, planviz.NewRecorder(st, nil), planviz.WithApprovalSecret(secret))
	t.Cleanup(planSvc.Close)
	planSvc.SetPlanSpecHooks(specSvc.SyncPlanProposals, specSvc.AcceptPlanProposals)
	text := func(id, title string) string {
		return "---\nid: " + id + "\ntitle: " + title + "\nstatus: planned\n---\n"
	}
	plan, err := planSvc.ProposeStructuredPlan(ctx, sess.ID, planviz.ProposeStructuredPlanInput{
		Title: "Add emails",
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-2", Relation: "adds", Area: "reports", Slug: "emails", Draft: text("F-2", "Emails")},
			{FeatureID: "F-1", Relation: "changes", Draft: text("F-1", "Reports by email")},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{ID: "s1", Title: "Do", Checks: []planviz.ProposeStructuredPlanCheckInput{{ID: "c1", Text: "ok", Kind: "manual"}}},
		},
	})
	require.NoError(t, err)
	_, err = specSvc.UpdateFeature(ctx, "proj-spec", specs.UpdateSpecInput{Path: reports.Path, Content: text("F-1", "Edited meanwhile")}, secret)
	require.NoError(t, err)

	_, err = planSvc.ApproveStructuredPlan(ctx, plan.ID, secret)
	requireCode(t, err, "SPEC_PROPOSAL_STALE")

	tree, err := specSvc.GetTree(ctx, "proj-spec")
	require.NoError(t, err)
	require.Len(t, tree.Features, 1)
	require.Equal(t, 1, tree.HighestFeatureID)
	pending, err := specSvc.ListProposals(ctx, "proj-spec", "pending")
	require.NoError(t, err)
	require.Len(t, pending, 2)
}

func TestProposalForAnImportedFeatureCannotBeAccepted(t *testing.T) {
	ctx := context.Background()
	st, specSvc, _ := newSpecProject(t)
	created := createSpec(t, specSvc, specs.CreateSpecInput{FeatureID: "F-1", Area: "reports", Title: "Reports"})
	now := time.Now().UTC()
	require.NoError(t, st.InsertSpecProposal(ctx, store.SpecProposal{
		ID: "sprop-old", ProjectID: "proj-spec", FeatureID: "F-1", RelPath: created.Path, Kind: "new", State: "pending",
		NewText: "---\nid: F-1\ntitle: Clobber\nstatus: planned\n---\n", CreatedAt: now, UpdatedAt: now,
	}))
	listed, err := specSvc.ListProposals(ctx, "proj-spec", "pending")
	require.NoError(t, err)
	require.Len(t, listed, 1)
	require.True(t, listed[0].Stale)
	_, err = specSvc.AcceptProposal(ctx, "proj-spec", "sprop-old", secret)
	requireCode(t, err, "SPEC_ID_EXISTS")
}
