package crew_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/cdc"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func TestCrewServiceRecordsPlanRevisionsThroughCDCFeed(t *testing.T) {
	ctx := context.Background()
	st, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: st}

	var nowMu sync.Mutex
	curNow := time.Date(2026, 12, 10, 14, 0, 0, 0, time.UTC)
	getNow := func() time.Time {
		nowMu.Lock()
		defer nowMu.Unlock()
		return curNow
	}
	advance := func(d time.Duration) {
		nowMu.Lock()
		curNow = curNow.Add(d)
		nowMu.Unlock()
	}

	bc := cdc.NewBroadcaster()
	poller := cdc.NewPoller(st, bc, cdc.PollerConfig{})
	if err := poller.SeekToHead(ctx); err != nil {
		t.Fatal(err)
	}

	rec := planviz.NewRecorder(st, nil).WithClock(getNow)
	planSvc := planviz.NewService(
		st,
		rec,
		planviz.WithServiceClock(getNow),
		planviz.WithClaudeWatcher(planviz.NewClaudeWatcher("", false, nil)),
		planviz.WithCrewFeed(bc),
	)
	defer planSvc.Close()

	events, unsub := planSvc.Subscribe(false)
	defer unsub()

	svc := crew.New(st, spawns,
		crew.WithApprovalSecret("secret-123"),
		crew.WithClock(getNow),
	)

	pollAndWait := func(wantRevs int, jobID string) {
		t.Helper()
		if err := poller.Poll(ctx); err != nil {
			t.Fatalf("Poll: %v", err)
		}
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			rows, err := st.ListPlanvizCrewRevisions(ctx, jobID)
			if err == nil && len(rows) >= wantRevs {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		rows, _ := st.ListPlanvizCrewRevisions(ctx, jobID)
		t.Fatalf("revisions = %d, want >= %d", len(rows), wantRevs)
	}

	job, err := svc.CreateJob(ctx, crewtest.Project, "Export CSV from reports")
	if err != nil {
		t.Fatalf("CreateJob: %v", err)
	}

	advance(time.Minute)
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
	pollAndWait(1, job.ID)

	advance(time.Minute)
	job, err = svc.ApprovePlan(ctx, crewtest.Project, job.ID, "secret-123")
	if err != nil {
		t.Fatalf("ApprovePlan: %v", err)
	}
	if err := poller.Poll(ctx); err != nil {
		t.Fatal(err)
	}

	// Move task 1 to in_progress, then done.
	advance(2 * time.Minute)
	if _, err := svc.UpsertTask(ctx, crewtest.Project, job.ID, crew.TaskInput{
		ID:         job.Tasks[0].ID,
		Title:      job.Tasks[0].Title,
		AssigneeID: new("captain"),
		State:      domain.CrewTaskInProgress,
	}); err != nil {
		t.Fatalf("UpsertTask in_progress: %v", err)
	}
	pollAndWait(2, job.ID)

	advance(3 * time.Minute)
	if _, err := svc.UpsertTask(ctx, crewtest.Project, job.ID, crew.TaskInput{
		ID:         job.Tasks[0].ID,
		Title:      job.Tasks[0].Title,
		AssigneeID: new("captain"),
		State:      domain.CrewTaskDone,
	}); err != nil {
		t.Fatalf("UpsertTask done: %v", err)
	}
	pollAndWait(3, job.ID)

	// Verify SSE hub emitted crew.<jobID>.
	wantPlanID := planviz.CrewPlanID(job.ID)
	select {
	case ev := <-events:
		if ev.PlanID != wantPlanID {
			t.Fatalf("event planId = %q, want %q", ev.PlanID, wantPlanID)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for crew plan event %s", wantPlanID)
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
