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
	updated, err := s.UpsertCrewTask(ctx, domain.CrewTask{
		ID: "t-1", JobID: "job-1", Title: "Palette", AssigneeID: "designer", State: domain.CrewTaskDone, UpdatedAt: now.Add(3 * time.Minute),
	})
	if err != nil || updated.Position != 0 || updated.State != domain.CrewTaskDone {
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
