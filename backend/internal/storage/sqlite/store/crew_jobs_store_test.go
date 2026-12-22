package store_test

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/cdc"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

func TestCrewJobsRoomTasksAndCDC(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	seedProject(t, s, "mer")

	baseSeq, err := s.LatestSeq(ctx)
	if err != nil {
		t.Fatal(err)
	}

	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	job := domain.CrewJob{
		ID:        "job-1",
		ProjectID: "mer",
		Title:     "Dark mode for the editor",
		InputText: "Add dark mode https://www.figma.com/design/abc",
		InputLinks: []domain.CrewLink{
			{URL: "https://www.figma.com/design/abc", Kind: domain.CrewLinkFigma},
		},
		Phase:  domain.CrewJobPhasePlanning,
		Branch: "crew/dark-mode",
		Seats: []domain.CrewJobSeat{
			{MemberID: "captain", Position: 0, CreatedAt: now},
			{MemberID: "pm", Position: 1, CreatedAt: now},
		},
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := s.CreateCrewJob(ctx, job); err != nil {
		t.Fatal(err)
	}

	got, found, err := s.GetCrewJob(ctx, "job-1")
	if err != nil || !found {
		t.Fatalf("GetCrewJob = %v, %v", found, err)
	}
	if got.Title != job.Title || got.Phase != domain.CrewJobPhasePlanning || len(got.Seats) != 2 || len(got.InputLinks) != 1 {
		t.Fatalf("hydrated job = %+v", got)
	}

	// Submit plan with tasks and a standby seat.
	planAt := now.Add(time.Minute)
	if err := s.UpdateCrewJobPlan(ctx, "job-1", domain.CrewJobPhaseAwaitingApproval,
		domain.CrewPlan{Summary: "Short plan", Steps: []string{"Palette", "Switch"}, PMBrief: "Keep contrast AA"},
		nil,
		[]domain.CrewJobSeat{
			{MemberID: "designer", Position: 2, CreatedAt: planAt},
			{MemberID: "reviewer", Position: 3, Standby: true, CreatedAt: planAt},
		},
		[]domain.CrewTask{
			{ID: "t-1", JobID: "job-1", Position: 0, Title: "Palette", AssigneeID: "designer", State: domain.CrewTaskPending, UpdatedAt: planAt},
			{ID: "t-2", JobID: "job-1", Position: 1, Title: "Switch", AssigneeID: "builder", State: domain.CrewTaskPending, UpdatedAt: planAt},
		},
		planAt,
	); err != nil {
		t.Fatal(err)
	}

	got, _, err = s.GetCrewJob(ctx, "job-1")
	if err != nil {
		t.Fatal(err)
	}
	if got.Phase != domain.CrewJobPhaseAwaitingApproval || got.Plan == nil || got.Plan.PMBrief != "Keep contrast AA" || len(got.Seats) != 4 || len(got.Tasks) != 2 {
		t.Fatalf("after plan = %+v", got)
	}
	if !got.Seats[3].Standby {
		t.Fatalf("reviewer seat should be standby: %+v", got.Seats[3])
	}

	// Approve job and link a real session seat with job_id.
	sess, err := s.CreateSession(ctx, sampleRecord("mer"))
	if err != nil {
		t.Fatal(err)
	}
	if err := s.RecordCrewJobSeat(ctx, sess.ID, "captain", "job-1"); err != nil {
		t.Fatal(err)
	}
	memberID, jobID, found, err := s.CrewSeatDetails(ctx, sess.ID)
	if err != nil || !found || memberID != "captain" || jobID != "job-1" {
		t.Fatalf("CrewSeatDetails = %q %q %v %v", memberID, jobID, found, err)
	}
	if err := s.ApproveCrewJob(ctx, "job-1", now.Add(2*time.Minute)); err != nil {
		t.Fatal(err)
	}

	// Concurrent message appends must produce strictly contiguous sequences 1..N.
	const n = 12
	var wg sync.WaitGroup
	errs := make(chan error, n)
	for i := range n {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_, err := s.AppendCrewMessage(ctx, domain.CrewRoomMessage{
				ID:         fmt.Sprintf("msg-%d", idx),
				JobID:      "job-1",
				AuthorKind: domain.CrewAuthorMember,
				AuthorID:   "captain",
				Kind:       domain.CrewMessagePost,
				Text:       fmt.Sprintf("update %d", idx),
				Mentions:   []string{"designer"},
				CreatedAt:  now.Add(time.Duration(idx+1) * time.Second),
			}, 1, 0)
			if err != nil {
				errs <- err
			}
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("concurrent AppendCrewMessage: %v", err)
	}

	allMsgs, err := s.ListCrewMessagesAfter(ctx, "job-1", 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(allMsgs) != n {
		t.Fatalf("messages = %d, want %d", len(allMsgs), n)
	}
	for i, m := range allMsgs {
		if m.Sequence != int64(i+1) {
			t.Fatalf("message[%d].Sequence = %d, want %d", i, m.Sequence, i+1)
		}
	}
	tail, err := s.ListCrewMessagesAfter(ctx, "job-1", 9)
	if err != nil || len(tail) != 3 || tail[0].Sequence != 10 {
		t.Fatalf("afterSequence(9) = %+v, err=%v", tail, err)
	}

	// Upsert task updates existing row without duplicating.
	updated, err := s.UpsertCrewTask(ctx, "job-1", "t-1", func(existing *domain.CrewTask) (domain.CrewTask, error) {
		task := *existing
		task.State, task.UpdatedAt = domain.CrewTaskDone, now.Add(3*time.Minute)
		return task, nil
	})
	if err != nil || updated.Position != 0 || updated.State != domain.CrewTaskDone || updated.Title == "" {
		t.Fatalf("UpsertCrewTask = %+v, %v", updated, err)
	}

	// Verify crew_updated CDC events landed in change_log.
	events, err := s.EventsAfter(ctx, baseSeq, 200)
	if err != nil {
		t.Fatal(err)
	}
	crewEvents := 0
	for _, ev := range events {
		if ev.Type == cdc.EventCrewUpdated && ev.ProjectID == "mer" {
			crewEvents++
		}
	}
	if crewEvents < n {
		t.Fatalf("crew_updated CDC events = %d, want at least %d", crewEvents, n)
	}
}

func TestCrewJobTitleSourceAndArchive(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	seedProject(t, s, "mer")

	now := time.Date(2026, 12, 10, 7, 0, 0, 0, time.UTC)
	if err := s.CreateCrewJob(ctx, domain.CrewJob{
		ID:        "job-default",
		ProjectID: "mer",
		Title:     "First line fallback",
		InputText: "First line fallback",
		Phase:     domain.CrewJobPhasePlanning,
		Branch:    "crew/first-line-fallback",
		CreatedAt: now,
		UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	gotDefault, found, err := s.GetCrewJob(ctx, "job-default")
	if err != nil || !found {
		t.Fatalf("GetCrewJob default = %v, %v", found, err)
	}
	if gotDefault.TitleSource != domain.CrewJobTitleInput || gotDefault.ArchivedAt != nil {
		t.Fatalf("default titleSource=%q archivedAt=%v, want input/nil", gotDefault.TitleSource, gotDefault.ArchivedAt)
	}

	if err := s.CreateCrewJob(ctx, domain.CrewJob{
		ID:          "job-named",
		ProjectID:   "mer",
		Title:       "hey captain, login flickers",
		TitleSource: domain.CrewJobTitlePending,
		InputText:   "hey captain, login flickers",
		Phase:       domain.CrewJobPhaseDone,
		Branch:      "crew/login-flickers",
		CreatedAt:   now,
		UpdatedAt:   now,
	}); err != nil {
		t.Fatal(err)
	}
	got, _, err := s.GetCrewJob(ctx, "job-named")
	if err != nil {
		t.Fatal(err)
	}
	if got.TitleSource != domain.CrewJobTitlePending {
		t.Fatalf("initial titleSource = %q, want pending", got.TitleSource)
	}

	baseSeq, err := s.LatestSeq(ctx)
	if err != nil {
		t.Fatal(err)
	}

	applied, err := s.ApplyCrewJobGeneratedTitle(ctx, "job-named", "Fix Safari login flicker", domain.CrewJobTitleNamed, now.Add(time.Minute))
	if err != nil || !applied {
		t.Fatalf("ApplyCrewJobGeneratedTitle = %v, %v, want true", applied, err)
	}
	got, _, err = s.GetCrewJob(ctx, "job-named")
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "Fix Safari login flicker" || got.TitleSource != domain.CrewJobTitleNamed {
		t.Fatalf("after generated title = %q (%q)", got.Title, got.TitleSource)
	}

	// User rename wins and cannot be overwritten by a late naming result.
	title := "Safari login flash"
	if err := s.UpdateCrewJob(ctx, "job-named", &title, domain.CrewJobTitleUser, false, nil, now.Add(2*time.Minute)); err != nil {
		t.Fatal(err)
	}
	applied, err = s.ApplyCrewJobGeneratedTitle(ctx, "job-named", "Late generated title", domain.CrewJobTitleNamed, now.Add(3*time.Minute))
	if err != nil || applied {
		t.Fatalf("ApplyCrewJobGeneratedTitle after user rename = %v, %v, want false", applied, err)
	}
	got, _, err = s.GetCrewJob(ctx, "job-named")
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "Safari login flash" || got.TitleSource != domain.CrewJobTitleUser {
		t.Fatalf("after late naming = %q (%q), want user title", got.Title, got.TitleSource)
	}

	// Archive and unarchive persist archived_at and emit crew_updated CDC.
	archivedAt := now.Add(4 * time.Minute)
	if err := s.UpdateCrewJob(ctx, "job-named", nil, "", true, &archivedAt, archivedAt); err != nil {
		t.Fatal(err)
	}
	got, _, err = s.GetCrewJob(ctx, "job-named")
	if err != nil {
		t.Fatal(err)
	}
	if got.ArchivedAt == nil || !got.ArchivedAt.Equal(archivedAt) {
		t.Fatalf("archivedAt = %v, want %v", got.ArchivedAt, archivedAt)
	}

	if err := s.UpdateCrewJob(ctx, "job-named", nil, "", true, nil, now.Add(5*time.Minute)); err != nil {
		t.Fatal(err)
	}
	got, _, err = s.GetCrewJob(ctx, "job-named")
	if err != nil {
		t.Fatal(err)
	}
	if got.ArchivedAt != nil {
		t.Fatalf("archivedAt after unarchive = %v, want nil", got.ArchivedAt)
	}

	events, err := s.EventsAfter(ctx, baseSeq, 50)
	if err != nil {
		t.Fatal(err)
	}
	crewUpdates := 0
	for _, ev := range events {
		if ev.Type == cdc.EventCrewUpdated && ev.ProjectID == "mer" {
			crewUpdates++
		}
	}
	if crewUpdates < 4 {
		t.Fatalf("crew_updated events after title/archive updates = %d, want >= 4", crewUpdates)
	}

	// Atomic combined rename + archive update in a single transaction.
	combinedTitle := "Combined rename and archive"
	archTime := now.Add(10 * time.Minute)
	if err := s.UpdateCrewJob(ctx, "job-named", &combinedTitle, domain.CrewJobTitleUser, true, &archTime, archTime); err != nil {
		t.Fatalf("UpdateCrewJob: %v", err)
	}
	got, _, err = s.GetCrewJob(ctx, "job-named")
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != combinedTitle || got.TitleSource != domain.CrewJobTitleUser || got.ArchivedAt == nil {
		t.Fatalf("after atomic UpdateCrewJob: title=%q source=%q archivedAt=%v", got.Title, got.TitleSource, got.ArchivedAt)
	}
}

func TestCrewTasksCompositePKAndPlanResubmissionReplacesTasks(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	seedProject(t, s, "mer")
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)

	for _, id := range []string{"job-a", "job-b"} {
		if err := s.CreateCrewJob(ctx, domain.CrewJob{
			ID: id, ProjectID: "mer", Title: id, InputText: id, Phase: domain.CrewJobPhasePlanning, Branch: "crew/" + id, CreatedAt: now, UpdatedAt: now,
		}); err != nil {
			t.Fatal(err)
		}
	}
	// Two different jobs reusing the same structured step ID ("step-1") must stay isolated.
	if err := s.UpdateCrewJobPlan(ctx, "job-a", domain.CrewJobPhaseAwaitingApproval, domain.CrewPlan{Summary: "Plan A", Steps: []string{"S1"}}, nil, nil, []domain.CrewTask{
		{ID: "step-1", JobID: "job-a", Position: 0, Title: "Job A step 1", State: domain.CrewTaskDone, UpdatedAt: now},
	}, now); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateCrewJobPlan(ctx, "job-b", domain.CrewJobPhaseAwaitingApproval, domain.CrewPlan{Summary: "Plan B", Steps: []string{"S1"}}, nil, nil, []domain.CrewTask{
		{ID: "step-1", JobID: "job-b", Position: 0, Title: "Job B step 1", State: domain.CrewTaskPending, UpdatedAt: now},
	}, now); err != nil {
		t.Fatal(err)
	}
	jobA, _, err := s.GetCrewJob(ctx, "job-a")
	if err != nil {
		t.Fatal(err)
	}
	jobB, _, err := s.GetCrewJob(ctx, "job-b")
	if err != nil {
		t.Fatal(err)
	}
	if len(jobA.Tasks) != 1 || jobA.Tasks[0].Title != "Job A step 1" || jobA.Tasks[0].State != domain.CrewTaskDone {
		t.Fatalf("job-a tasks corrupted by job-b: %+v", jobA.Tasks)
	}
	if len(jobB.Tasks) != 1 || jobB.Tasks[0].Title != "Job B step 1" || jobB.Tasks[0].State != domain.CrewTaskPending {
		t.Fatalf("job-b tasks missing: %+v", jobB.Tasks)
	}

	// Resubmitting a revised plan replaces previous tasks instead of duplicating them.
	if err := s.UpdateCrewJobPlan(ctx, "job-b", domain.CrewJobPhaseAwaitingApproval, domain.CrewPlan{Summary: "Plan B v2", Steps: []string{"Revised"}}, nil, nil, []domain.CrewTask{
		{ID: "task-v2", JobID: "job-b", Position: 0, Title: "Revised task", State: domain.CrewTaskPending, UpdatedAt: now.Add(time.Minute)},
	}, now.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	jobB, _, err = s.GetCrewJob(ctx, "job-b")
	if err != nil {
		t.Fatal(err)
	}
	if len(jobB.Tasks) != 1 || jobB.Tasks[0].ID != "task-v2" {
		t.Fatalf("resubmitted plan duplicated tasks: %+v", jobB.Tasks)
	}
}
