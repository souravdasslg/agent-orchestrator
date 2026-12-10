package crew_test

import (
	"context"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func TestCrewServiceRecordsPlanRevisionsOnTaskChanges(t *testing.T) {
	ctx := context.Background()
	st, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: st}

	now := time.Date(2026, 12, 10, 14, 0, 0, 0, time.UTC)
	rec := planviz.NewRecorder(st, nil).WithClock(func() time.Time { return now })
	svc := crew.New(st, spawns,
		crew.WithApprovalSecret("secret-123"),
		crew.WithClock(func() time.Time { return now }),
		crew.WithPlanRecorder(rec),
	)

	job, err := svc.CreateJob(ctx, crewtest.Project, "Export CSV from reports")
	if err != nil {
		t.Fatalf("CreateJob: %v", err)
	}

	now = now.Add(time.Minute)
	job, err = svc.SubmitPlan(ctx, crewtest.Project, job.ID, crew.PlanInput{
		Summary: "Add CSV export",
		Steps:   []string{"Agree columns", "Write CSV exporter"},
		Seats:   []string{"builder", "qa"},
		Tasks: []crew.PlanTaskInput{
			{Title: "Agree columns", AssigneeID: "captain"},
			{Title: "Write CSV exporter", AssigneeID: "builder"},
		},
	})
	if err != nil {
		t.Fatalf("SubmitPlan: %v", err)
	}

	now = now.Add(time.Minute)
	job, err = svc.ApprovePlan(ctx, crewtest.Project, job.ID, "secret-123")
	if err != nil {
		t.Fatalf("ApprovePlan: %v", err)
	}

	// Move task 1 to in_progress, then done.
	now = now.Add(2 * time.Minute)
	if _, err := svc.UpsertTask(ctx, crewtest.Project, job.ID, crew.TaskInput{
		ID:         job.Tasks[0].ID,
		Title:      job.Tasks[0].Title,
		AssigneeID: "captain",
		State:      domain.CrewTaskInProgress,
	}); err != nil {
		t.Fatalf("UpsertTask in_progress: %v", err)
	}

	now = now.Add(3 * time.Minute)
	if _, err := svc.UpsertTask(ctx, crewtest.Project, job.ID, crew.TaskInput{
		ID:         job.Tasks[0].ID,
		Title:      job.Tasks[0].Title,
		AssigneeID: "captain",
		State:      domain.CrewTaskDone,
	}); err != nil {
		t.Fatalf("UpsertTask done: %v", err)
	}

	rows, err := st.ListPlanvizCrewRevisions(ctx, job.ID)
	if err != nil {
		t.Fatalf("ListPlanvizCrewRevisions: %v", err)
	}
	if len(rows) != 3 {
		t.Fatalf("got %d crew revisions, want 3 (submit, in_progress, done)", len(rows))
	}

	revs := planviz.DecodeRevisions(rows)
	members, _ := svc.List(ctx, crewtest.Project)
	updated, _ := svc.GetJob(ctx, crewtest.Project, job.ID)
	detail := planviz.BuildCrewPlan(updated, "mer", members, nil, revs)
	if detail.Done != 1 || detail.Total != 2 {
		t.Fatalf("progress = %d/%d, want 1/2", detail.Done, detail.Total)
	}
	if detail.Steps[0].StartedAt == nil || detail.Steps[0].EndedAt == nil {
		t.Fatalf("expected step 0 start/end times, got (%v, %v)", detail.Steps[0].StartedAt, detail.Steps[0].EndedAt)
	}
	if d := detail.Steps[0].EndedAt.Sub(*detail.Steps[0].StartedAt); d != 3*time.Minute {
		t.Fatalf("step 0 duration = %v, want 3m", d)
	}
}
