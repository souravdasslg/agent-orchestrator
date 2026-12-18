package store_test

import (
	"context"
	"database/sql"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

func sampleStructuredPlan(planID string, projectID domain.ProjectID, sessionID domain.SessionID, convID, crewJobID string) domain.StructuredPlan {
	now := time.Now().UTC().Truncate(time.Millisecond)
	exitZero := 0
	return domain.StructuredPlan{
		ID:             planID,
		ProjectID:      projectID,
		SessionID:      sessionID,
		ConversationID: convID,
		CrewJobID:      crewJobID,
		Title:          "Add CSV export",
		Why:            "Export tables cleanly",
		State:          domain.StructuredPlanProposed,
		ProposedBy:     "captain",
		CreatedAt:      now,
		UpdatedAt:      now,
		Features: []domain.StructuredPlanFeature{
			{
				FeatureID: "F-12",
				Relation:  domain.PlanFeatureAdds,
				Draft:     "---\nid: F-12\ntitle: CSV export\nstatus: planned\n---\n",
				Area:      "reports",
				Slug:      "csv-export",
				Path:      "specs/features/reports/csv-export.md",
			},
		},
		Steps: []domain.StructuredPlanStep{
			{
				ID:           "step-1",
				Title:        "Write CSV writer",
				Owner:        "builder",
				Needs:        []string{},
				Requirements: []string{"F-12 R-1"},
				State:        domain.StructuredStepPending,
				Tries:        1,
				Checks: []domain.StructuredPlanCheck{
					{
						ID:          "chk-1",
						StepID:      "step-1",
						Text:        "Export unit test passes",
						Requirement: "F-12 R-1",
						Kind:        domain.PlanCheckCommand,
						Proof:       "go test ./reports/...",
						State:       domain.PlanCheckChecked,
						Evidence: &domain.StructuredPlanCheckEvidence{
							ExitCode:      &exitZero,
							ReportedValue: "1.4 s",
							Source:        "ao_plan_run",
						},
					},
				},
			},
		},
	}
}

func TestStructuredPlanStoreRoundTripAndNotifier(t *testing.T) {
	ctx := context.Background()
	s, session, conv := seededChatConversation(t)

	notified := []string{}
	s.SetPlanvizPlanNotifier(func(planID string) {
		notified = append(notified, planID)
	})

	input := sampleStructuredPlan("session."+string(session.ID), session.ProjectID, session.ID, conv.ID, "")
	saved, err := s.SaveStructuredPlan(ctx, input, domain.PlanRevisionProposed, 200)
	require.NoError(t, err)
	require.Equal(t, 1, saved.Revision)
	require.Equal(t, []string{input.ID}, notified)

	got, ok, err := s.GetStructuredPlan(ctx, input.ID)
	require.NoError(t, err)
	require.True(t, ok)
	require.Equal(t, "Add CSV export", got.Title)
	require.Len(t, got.Features, 1)
	require.Equal(t, "F-12", got.Features[0].FeatureID)
	require.Len(t, got.Steps, 1)
	require.Equal(t, "step-1", got.Steps[0].ID)
	require.Len(t, got.Steps[0].Checks, 1)
	require.NotNil(t, got.Steps[0].Checks[0].Evidence)
	require.Equal(t, "1.4 s", got.Steps[0].Checks[0].Evidence.ReportedValue)

	bySession, ok, err := s.GetStructuredPlanBySession(ctx, session.ID)
	require.NoError(t, err)
	require.True(t, ok)
	require.Equal(t, got.ID, bySession.ID)

	changeDraft := got
	changeDraft.Title = "Add CSV export (revised)"
	rev, err := s.ProposeStructuredPlanChange(ctx, got.ID, changeDraft, time.Now().UTC(), 200)
	require.NoError(t, err)
	require.Equal(t, 2, rev.Revision)
	require.Equal(t, domain.PlanRevisionChangeProposed, rev.State)

	afterChange, ok, err := s.GetStructuredPlan(ctx, got.ID)
	require.NoError(t, err)
	require.True(t, ok)
	require.Equal(t, "Add CSV export", afterChange.Title)
	require.Equal(t, 2, afterChange.PendingChangeRevision)
	require.Len(t, notified, 2)
}

func TestStructuredPlanStoreRevisionCap(t *testing.T) {
	ctx := context.Background()
	s, session, conv := seededChatConversation(t)

	plan := sampleStructuredPlan("session."+string(session.ID), session.ProjectID, session.ID, conv.ID, "")
	const capLimit = 5
	for i := 1; i <= 8; i++ {
		plan.Title = fmt.Sprintf("Plan rev %d", i)
		plan.UpdatedAt = time.Now().UTC().Add(time.Duration(i) * time.Second)
		saved, err := s.SaveStructuredPlan(ctx, plan, domain.PlanRevisionProposed, capLimit)
		require.NoError(t, err)
		require.Equal(t, i, saved.Revision)
	}

	revs, err := s.ListStructuredPlanRevisions(ctx, plan.ID)
	require.NoError(t, err)
	require.Len(t, revs, capLimit)
	require.Equal(t, 1, revs[0].Revision)
	require.Equal(t, 8, revs[len(revs)-1].Revision)
}

func TestStructuredPlanStoreCascades(t *testing.T) {
	ctx := context.Background()
	s, session, conv := seededChatConversation(t)

	plan := sampleStructuredPlan("session."+string(session.ID), session.ProjectID, session.ID, conv.ID, "")
	_, err := s.SaveStructuredPlan(ctx, plan, domain.PlanRevisionProposed, 200)
	require.NoError(t, err)

	session.IsTerminated = true
	require.NoError(t, s.UpdateSession(ctx, session))
	deleted, err := s.DeleteTerminatedSession(ctx, session.ID)
	require.NoError(t, err)
	require.True(t, deleted)

	_, ok, err := s.GetStructuredPlan(ctx, plan.ID)
	require.NoError(t, err)
	require.False(t, ok)

	dataDir := t.TempDir()
	s2, err := sqlite.Open(dataDir)
	require.NoError(t, err)
	t.Cleanup(func() { _ = s2.Close() })
	raw, err := sql.Open("sqlite", "file:"+filepath.Join(dataDir, "ao.db")+"?_pragma=foreign_keys(1)")
	require.NoError(t, err)
	t.Cleanup(func() { _ = raw.Close() })

	seedProject(t, s2, "proj-cas")
	now := time.Now().UTC()
	job := domain.CrewJob{
		ID:        "job-cas",
		ProjectID: "proj-cas",
		Title:     "Crew cascade job",
		InputText: "build csv",
		Phase:     domain.CrewJobPhasePlanning,
		Branch:    "crew/csv",
		Seats:     []domain.CrewJobSeat{{MemberID: "captain", Position: 0, CreatedAt: now}},
		CreatedAt: now,
		UpdatedAt: now,
	}
	require.NoError(t, s2.CreateCrewJob(ctx, job))
	crewPlan := sampleStructuredPlan("crew.job-cas", "proj-cas", "", "", job.ID)
	_, err = s2.SaveStructuredPlan(ctx, crewPlan, domain.PlanRevisionProposed, 200)
	require.NoError(t, err)

	_, ok, err = s2.GetStructuredPlanByCrewJob(ctx, job.ID)
	require.NoError(t, err)
	require.True(t, ok)

	_, err = raw.ExecContext(ctx, `DELETE FROM crew_jobs WHERE id = ?`, job.ID)
	require.NoError(t, err)
	_, ok, err = s2.GetStructuredPlan(ctx, crewPlan.ID)
	require.NoError(t, err)
	require.False(t, ok)

	projPlan := sampleStructuredPlan("proj.only", "proj-cas", "", "", "")
	_, err = s2.SaveStructuredPlan(ctx, projPlan, domain.PlanRevisionProposed, 200)
	require.NoError(t, err)
	_, err = raw.ExecContext(ctx, `DELETE FROM change_log WHERE project_id = ?`, "proj-cas")
	require.NoError(t, err)
	_, err = raw.ExecContext(ctx, `DELETE FROM projects WHERE id = ?`, "proj-cas")
	require.NoError(t, err)
	_, ok, err = s2.GetStructuredPlan(ctx, projPlan.ID)
	require.NoError(t, err)
	require.False(t, ok)
}
