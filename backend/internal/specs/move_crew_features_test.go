package specs_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/gitexec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
)

func TestMoveCrewFeaturesToSpecsAndReadOnlyGuard(t *testing.T) {
	ctx := context.Background()
	st, specSvc, repoDir := initSpecRepo(t)

	crew := crewsvc.New(st, nil, crewsvc.WithFeaturesMovedToSpecs(specSvc.HasMovedCrewFeatures))

	// Seed two crew feature records with done-when lines and one decision record.
	now := time.Now().UTC()
	_, err := st.CreateCrewRecord(ctx, domain.CrewRecord{
		ID:        "rec-f1",
		ProjectID: "proj-spec",
		Kind:      domain.CrewRecordFeature,
		Title:     "CSV export",
		Status:    "building",
		Body:      "Let users export report tables cleanly.",
		DoneWhen:  []string{"Export any report as CSV", "Empty report writes header only"},
		CreatedAt: now,
		UpdatedAt: now,
	})
	require.NoError(t, err)
	_, err = st.CreateCrewRecord(ctx, domain.CrewRecord{
		ID:        "rec-f2",
		ProjectID: "proj-spec",
		Kind:      domain.CrewRecordFeature,
		Title:     "Report emails",
		Status:    "planned",
		Body:      "Weekly report emails.",
		CreatedAt: now,
		UpdatedAt: now,
	})
	require.NoError(t, err)

	// App-only secret required.
	_, err = specSvc.MoveCrewFeatures(ctx, "proj-spec", "wrong-secret")
	var apiErr *apierr.Error
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "SPEC_USER_ONLY", apiErr.Code)

	// Move both records to specs/ in ONE commit preserving F-1 and F-2.
	res, err := specSvc.MoveCrewFeatures(ctx, "proj-spec", "spec-secret-123")
	require.NoError(t, err)
	require.Equal(t, 2, res.MovedCount)
	require.NotEmpty(t, res.CommitSHA)
	require.Len(t, res.Paths, 2)

	logOut, err := gitexec.Run(ctx, repoDir, "log", "-1", "--name-only", "--format=%s")
	require.NoError(t, err)
	require.Contains(t, logOut, "spec: move 2 feature records to specs/")
	require.Contains(t, logOut, "specs/features/general/csv-export.md")
	require.Contains(t, logOut, "specs/features/general/report-emails.md")

	file1, err := specSvc.GetFile(ctx, "proj-spec", "specs/features/general/csv-export.md")
	require.NoError(t, err)
	require.Equal(t, "F-1", file1.Doc.ID)
	require.Len(t, file1.Doc.Requirements, 2)
	require.Equal(t, "R-1", file1.Doc.Requirements[0].ID)
	require.Equal(t, "Export any report as CSV", file1.Doc.Requirements[0].Text)

	// Re-running move is a clean no-op reporting alreadyMoved.
	res2, err := specSvc.MoveCrewFeatures(ctx, "proj-spec", "spec-secret-123")
	require.NoError(t, err)
	require.Equal(t, 0, res2.MovedCount)
	require.True(t, res2.AlreadyMoved)

	// Crew feature records are now read-only (CREW_FEATURES_MOVED_TO_SPECS), while decisions still work.
	_, err = crew.CreateRecord(ctx, "proj-spec", crewsvc.CreateRecordInput{
		Kind:   domain.CrewRecordFeature,
		Title:  "Blocked direct feature",
		Status: "idea",
	})
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "CREW_FEATURES_MOVED_TO_SPECS", apiErr.Code)

	dec, err := crew.CreateRecord(ctx, "proj-spec", crewsvc.CreateRecordInput{
		Kind:        domain.CrewRecordDecision,
		Title:       "CSV only, no Excel",
		Status:      "proposed",
		FeatureRefs: []string{"F-1"},
	})
	require.NoError(t, err)
	require.Equal(t, []string{"F-1"}, dec.FeatureRefs)
}

func TestMoveCrewFeaturesDisambiguatesCollisionsAndBlankTitle(t *testing.T) {
	ctx := context.Background()
	st, specSvc, _ := initSpecRepo(t)
	now := time.Now().UTC()

	for i, title := range []string{"Same title", "Same title", "   "} {
		_, err := st.CreateCrewRecord(ctx, domain.CrewRecord{
			ID:        "rec-col-" + string(rune('a'+i)),
			ProjectID: "proj-spec",
			Kind:      domain.CrewRecordFeature,
			Title:     title,
			Status:    "idea",
			CreatedAt: now,
			UpdatedAt: now,
		})
		require.NoError(t, err)
	}

	res, err := specSvc.MoveCrewFeatures(ctx, "proj-spec", "spec-secret-123")
	require.NoError(t, err)
	require.Equal(t, 3, res.MovedCount)
	require.Len(t, res.Paths, 3)

	tree, err := specSvc.GetTree(ctx, "proj-spec")
	require.NoError(t, err)
	require.Len(t, tree.Features, 3)
}
