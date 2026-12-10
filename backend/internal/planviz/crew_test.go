package planviz

import (
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

func TestBuildCrewPlanSampleJobShape(t *testing.T) {
	t0 := time.Date(2026, 12, 10, 14, 37, 0, 0, time.UTC)
	t1 := t0.Add(3*time.Minute + 20*time.Second)
	members := domain.DefaultCrew()

	job := domain.CrewJob{
		ID:        "job-csv",
		ProjectID: "ao-demo",
		Title:     "Export CSV from reports",
		Phase:     domain.CrewJobPhaseRunning,
		Pen:       "builder",
		Plan: &domain.CrewPlan{
			Summary:    "Agree CSV columns, add writer and Export button, test, review, open PR.",
			ApprovedAt: &t0,
			Steps: []string{
				"Read the reports page and agree the CSV columns",
				"Add the CSV writer and the Export button",
				"Test the export with empty and large reports",
				"Read the branch before the PR",
				"Open the PR from crew/export-csv",
			},
		},
		Seats: []domain.CrewJobSeat{
			{JobID: "job-csv", MemberID: "captain", Position: 0},
			{JobID: "job-csv", MemberID: "builder", Position: 1},
			{JobID: "job-csv", MemberID: "qa", Position: 2},
			{JobID: "job-csv", MemberID: "reviewer", Position: 3, Standby: true},
		},
		Tasks: []domain.CrewTask{
			{ID: "t1", JobID: "job-csv", Position: 0, Title: "Read the reports page and agree the CSV columns", AssigneeID: "captain", State: domain.CrewTaskDone},
			{ID: "t2", JobID: "job-csv", Position: 1, Title: "Add the CSV writer and the Export button", AssigneeID: "builder", State: domain.CrewTaskInProgress},
			{ID: "t3", JobID: "job-csv", Position: 2, Title: "Test the export with empty and large reports", AssigneeID: "qa", State: domain.CrewTaskPending},
			{ID: "t4", JobID: "job-csv", Position: 3, Title: "Read the branch before the PR", AssigneeID: "reviewer", State: domain.CrewTaskPending},
			{ID: "t5", JobID: "job-csv", Position: 4, Title: "Open the PR from crew/export-csv", AssigneeID: "captain", State: domain.CrewTaskPending},
		},
		CreatedAt: t0,
		UpdatedAt: t1,
	}

	messages := []domain.CrewRoomMessage{
		{
			ID:          "m1",
			JobID:       "job-csv",
			Sequence:    1,
			AuthorKind:  domain.CrewAuthorMember,
			AuthorID:    "captain",
			Kind:        domain.CrewMessageHandoff,
			Text:        "Columns agreed, handing the pen to Builder.",
			HandoffToID: "builder",
			CreatedAt:   t1,
		},
		{
			ID:         "m2",
			JobID:      "job-csv",
			Sequence:   2,
			AuthorKind: domain.CrewAuthorMember,
			AuthorID:   "builder",
			Kind:       domain.CrewMessagePost,
			Text:       "Writer is in reports/export.ts. Adding the button next, then @QA.",
			CreatedAt:  t1.Add(time.Minute),
		},
	}

	revs := []Revision{
		{
			Revision:   1,
			RecordedAt: t0,
			Steps: []StepSnapshot{
				{Text: "Read the reports page and agree the CSV columns", Status: StepInProgress, OwnerID: "captain", OwnerName: "Captain"},
				{Text: "Add the CSV writer and the Export button", Status: StepPending, OwnerID: "builder", OwnerName: "Builder"},
				{Text: "Test the export with empty and large reports", Status: StepPending, OwnerID: "qa", OwnerName: "QA"},
				{Text: "Read the branch before the PR", Status: StepPending, OwnerID: "reviewer", OwnerName: "Reviewer"},
				{Text: "Open the PR from crew/export-csv", Status: StepPending, OwnerID: "captain", OwnerName: "Captain"},
			},
		},
		{
			Revision:   2,
			RecordedAt: t1,
			Steps: []StepSnapshot{
				{Text: "Read the reports page and agree the CSV columns", Status: StepCompleted, OwnerID: "captain", OwnerName: "Captain"},
				{Text: "Add the CSV writer and the Export button", Status: StepInProgress, OwnerID: "builder", OwnerName: "Builder"},
				{Text: "Test the export with empty and large reports", Status: StepPending, OwnerID: "qa", OwnerName: "QA"},
				{Text: "Read the branch before the PR", Status: StepPending, OwnerID: "reviewer", OwnerName: "Reviewer"},
				{Text: "Open the PR from crew/export-csv", Status: StepPending, OwnerID: "captain", OwnerName: "Captain"},
			},
		},
	}

	detail := BuildCrewPlan(job, "ao-demo", members, messages, revs)

	if detail.ID != "crew.job-csv" || detail.Source != SourceCrew || detail.State != StateRunning {
		t.Fatalf("unexpected header: id=%q source=%q state=%q", detail.ID, detail.Source, detail.State)
	}
	if detail.Done != 1 || detail.Total != 5 {
		t.Fatalf("progress = %d/%d, want 1/5", detail.Done, detail.Total)
	}
	if len(detail.Faces) != 4 {
		t.Fatalf("faces = %d, want 4", len(detail.Faces))
	}
	if detail.Pen == nil || detail.Pen.MemberID != "builder" || detail.Pen.Since == nil || !detail.Pen.Since.Equal(t1) {
		t.Fatalf("pen = %+v, want builder since %v", detail.Pen, t1)
	}
	if len(detail.Handoffs) != 1 || detail.Handoffs[0].AfterStepIndex != 1 || detail.Handoffs[0].To.ID != "builder" {
		t.Fatalf("handoffs = %+v, want 1 after step 1 to builder", detail.Handoffs)
	}
	if !detail.Steps[1].PenHolder {
		t.Fatalf("expected step 2 to hold the pen")
	}
	if detail.Steps[1].NextOwner == nil || detail.Steps[1].NextOwner.ID != "qa" {
		t.Fatalf("expected step 2 next owner qa, got %+v", detail.Steps[1].NextOwner)
	}
	if detail.Steps[3].StandbyNote == "" {
		t.Fatalf("expected standby note on reviewer step 4")
	}
	if detail.RoomNote == nil || detail.RoomNote.Author.ID != "builder" {
		t.Fatalf("roomNote = %+v, want builder's note", detail.RoomNote)
	}
}
