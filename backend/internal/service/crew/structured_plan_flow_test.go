package crew_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

type fakeCrewSpawner struct {
	store *sqlite.Store
	next  int
}

func (f *fakeCrewSpawner) Spawn(ctx context.Context, cfg ports.SpawnConfig) (domain.Session, int, int, error) {
	f.next++
	id := domain.SessionID(string(cfg.ProjectID) + "-seat-" + string(rune('0'+f.next)))
	now := time.Now().UTC()
	rec := domain.SessionRecord{
		ID: id, ProjectID: cfg.ProjectID, Kind: cfg.Kind, Harness: domain.HarnessClaudeCode,
		Mode: domain.SessionModeChat, Activity: domain.Activity{State: domain.ActivityIdle, LastActivityAt: now},
		CreatedAt: now, UpdatedAt: now,
	}
	saved, err := f.store.CreateSession(ctx, rec)
	if err != nil {
		return domain.Session{}, 0, 0, err
	}
	if cfg.CrewMemberID != "" {
		_ = f.store.RecordCrewJobSeat(ctx, saved.ID, cfg.CrewMemberID, cfg.CrewJobID)
	}
	return domain.Session{SessionRecord: saved}, 0, 0, nil
}

func TestCrewCaptainStructuredPlanSubmitAndApproveFlow(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	const secret = "crew-structured-secret"
	st, _ := crewtest.NewStore(t)
	spawner := &fakeCrewSpawner{store: st}

	planSvc := planviz.NewService(st, planviz.NewRecorder(st, nil), planviz.WithApprovalSecret(secret))
	t.Cleanup(planSvc.Close)

	crewSvc := crewsvc.New(st, spawner,
		crewsvc.WithApprovalSecret(secret),
		crewsvc.WithStructuredPlanApprover(func(ctx context.Context, jobID, providedSecret string) error {
			_, err := planSvc.ApproveStructuredPlan(ctx, planviz.CrewPlanID(jobID), providedSecret)
			return err
		}),
	)

	job, err := crewSvc.CreateJob(ctx, "mer", "Add CSV export")
	require.NoError(t, err)
	capSeat, ok := job.SeatFor("captain")
	require.True(t, ok)

	// Captain proposes a structured plan with jobId.
	draft := "---\nid: F-12\ntitle: CSV export\nstatus: planned\n---\n\n## Why\n\nCSV.\n\n## Requirements\n\n- R-1 Export CSV\n"
	_, err = planSvc.ProposeStructuredPlan(ctx, capSeat.SessionID, planviz.ProposeStructuredPlanInput{
		JobID: job.ID,
		Title: "Add CSV export",
		Why:   "Let users export reports",
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-12", Relation: "adds", Area: "reports", Slug: "csv-export", Draft: draft},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{
				ID:           "step-columns",
				Title:        "Agree CSV columns",
				Owner:        "captain",
				Requirements: []string{"F-12 R-1"},
				Checks:       []planviz.ProposeStructuredPlanCheckInput{{ID: "chk-cols", Text: "Columns agreed", Kind: "manual"}},
			},
			{
				ID:           "step-writer",
				Title:        "Write CSV writer",
				Owner:        "builder",
				Needs:        []string{"step-columns"},
				Requirements: []string{"F-12 R-1"},
				Checks:       []planviz.ProposeStructuredPlanCheckInput{{ID: "chk-unit", Text: "Unit tests", Kind: "command", Proof: "go test ./..."}},
			},
		},
	})
	require.NoError(t, err)

	// SubmitPlan reads the stored structured plan and creates tasks with step IDs & owners.
	submitted, err := crewSvc.SubmitPlan(ctx, "mer", job.ID, crewsvc.PlanInput{
		CallerSession: capSeat.SessionID,
	})
	require.NoError(t, err)
	require.Equal(t, domain.CrewJobPhaseAwaitingApproval, submitted.Phase)
	require.Len(t, submitted.Tasks, 2)
	require.Equal(t, "step-columns", submitted.Tasks[0].ID)
	require.Equal(t, "captain", submitted.Tasks[0].AssigneeID)
	require.Equal(t, "step-writer", submitted.Tasks[1].ID)
	require.Equal(t, "builder", submitted.Tasks[1].AssigneeID)

	// Wrong secret is refused; valid secret approves BOTH the crew job and the structured plan.
	_, err = crewSvc.ApprovePlan(ctx, "mer", job.ID, "wrong-secret")
	require.Error(t, err)

	approved, err := crewSvc.ApprovePlan(ctx, "mer", job.ID, secret)
	require.NoError(t, err)
	require.Equal(t, domain.CrewJobPhaseRunning, approved.Phase)

	detail, found, err := planSvc.Get(ctx, planviz.CrewPlanID(job.ID))
	require.NoError(t, err)
	require.True(t, found)
	require.Equal(t, domain.StructuredPlanApproved, detail.StructuredPlan.State)
}
