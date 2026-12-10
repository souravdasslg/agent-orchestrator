package planviz

import (
	"testing"
	"time"
)

func TestStepsEqual(t *testing.T) {
	a := []StepSnapshot{
		{Text: "  Read theme code ", Status: StepInProgress},
		{Text: "Add dark palette", Status: StepPending},
	}
	b := []StepSnapshot{
		{Text: "Read theme code", Status: StepInProgress},
		{Text: "Add dark palette", Status: StepPending},
	}
	if !StepsEqual(a, b) {
		t.Fatalf("expected trimmed equal steps to match")
	}

	c := []StepSnapshot{
		{Text: "read theme code", Status: StepInProgress},
		{Text: "Add dark palette", Status: StepPending},
	}
	if StepsEqual(a, c) {
		t.Fatalf("expected case difference to be treated as changed")
	}

	d := []StepSnapshot{
		{Text: "Read theme code", Status: StepCompleted},
		{Text: "Add dark palette", Status: StepPending},
	}
	if StepsEqual(a, d) {
		t.Fatalf("expected status difference to be treated as changed")
	}
}

func TestStepTimesBasicProgression(t *testing.T) {
	t0 := time.Date(2026, 12, 10, 14, 25, 0, 0, time.UTC)
	t1 := t0.Add(48 * time.Second)
	t2 := t1.Add(2*time.Minute + 10*time.Second)

	res := StepTimes([]Revision{
		{
			Revision:   1,
			RecordedAt: t0,
			Steps: []StepSnapshot{
				{Text: "Read theme code", Status: StepInProgress},
				{Text: "Add dark palette", Status: StepPending},
				{Text: "Run tests", Status: StepPending},
			},
		},
		{
			Revision:   2,
			RecordedAt: t1,
			Steps: []StepSnapshot{
				{Text: "Read theme code", Status: StepCompleted},
				{Text: "Add dark palette", Status: StepInProgress},
				{Text: "Run tests", Status: StepPending},
			},
		},
		{
			Revision:   3,
			RecordedAt: t2,
			Steps: []StepSnapshot{
				{Text: "Read theme code", Status: StepCompleted},
				{Text: "Add dark palette", Status: StepCompleted},
				{Text: "Run tests", Status: StepInProgress},
			},
		},
	})

	if len(res.Steps) != 3 {
		t.Fatalf("got %d steps, want 3", len(res.Steps))
	}
	if res.Revision != 3 {
		t.Fatalf("got revision %d, want 3", res.Revision)
	}
	if res.StartedAt == nil || !res.StartedAt.Equal(t0) {
		t.Fatalf("startedAt = %v, want %v", res.StartedAt, t0)
	}
	if res.UpdatedAt == nil || !res.UpdatedAt.Equal(t2) {
		t.Fatalf("updatedAt = %v, want %v", res.UpdatedAt, t2)
	}

	s0 := res.Steps[0]
	if s0.StartedAt == nil || !s0.StartedAt.Equal(t0) || s0.EndedAt == nil || !s0.EndedAt.Equal(t1) {
		t.Fatalf("step 0 times = (%v, %v), want (%v, %v)", s0.StartedAt, s0.EndedAt, t0, t1)
	}
	s1 := res.Steps[1]
	if s1.StartedAt == nil || !s1.StartedAt.Equal(t1) || s1.EndedAt == nil || !s1.EndedAt.Equal(t2) {
		t.Fatalf("step 1 times = (%v, %v), want (%v, %v)", s1.StartedAt, s1.EndedAt, t1, t2)
	}
	s2 := res.Steps[2]
	if s2.StartedAt == nil || !s2.StartedAt.Equal(t2) || s2.EndedAt != nil {
		t.Fatalf("step 2 times = (%v, %v), want (%v, nil)", s2.StartedAt, s2.EndedAt, t2)
	}
	if len(res.Revisions) != 3 {
		t.Fatalf("got %d revision summaries, want 3", len(res.Revisions))
	}
	if len(res.Revisions[1].CompletedSteps) != 1 || res.Revisions[1].CompletedSteps[0] != 1 {
		t.Fatalf("rev 2 completed steps = %v, want [1]", res.Revisions[1].CompletedSteps)
	}
}

func TestStepTimesReordersPreserveTiming(t *testing.T) {
	t0 := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Minute)
	t2 := t1.Add(2 * time.Minute)

	res := StepTimes([]Revision{
		{
			Revision:   1,
			RecordedAt: t0,
			Steps: []StepSnapshot{
				{Text: "Step Alpha", Status: StepInProgress},
				{Text: "Step Beta", Status: StepPending},
				{Text: "Step Gamma", Status: StepPending},
			},
		},
		{
			Revision:   2,
			RecordedAt: t1,
			Steps: []StepSnapshot{
				{Text: "Step Beta", Status: StepInProgress},
				{Text: "Step Alpha", Status: StepCompleted},
				{Text: "Step Gamma", Status: StepPending},
			},
		},
		{
			Revision:   3,
			RecordedAt: t2,
			Steps: []StepSnapshot{
				{Text: "Step Gamma", Status: StepInProgress},
				{Text: "Step Beta", Status: StepCompleted},
				{Text: "Step Alpha", Status: StepCompleted},
			},
		},
	})

	if len(res.Steps) != 3 {
		t.Fatalf("got %d steps, want 3", len(res.Steps))
	}
	byText := map[string]TimedStep{}
	for _, s := range res.Steps {
		byText[s.Text] = s
	}

	alpha := byText["Step Alpha"]
	if alpha.StartedAt == nil || !alpha.StartedAt.Equal(t0) || alpha.EndedAt == nil || !alpha.EndedAt.Equal(t1) {
		t.Fatalf("alpha times = (%v, %v), want (%v, %v)", alpha.StartedAt, alpha.EndedAt, t0, t1)
	}
	if alpha.AddedAtRevision != 1 || alpha.IsNew || alpha.Dropped {
		t.Fatalf("alpha lineage unexpected: %+v", alpha)
	}

	beta := byText["Step Beta"]
	if beta.StartedAt == nil || !beta.StartedAt.Equal(t1) || beta.EndedAt == nil || !beta.EndedAt.Equal(t2) {
		t.Fatalf("beta times = (%v, %v), want (%v, %v)", beta.StartedAt, beta.EndedAt, t1, t2)
	}

	gamma := byText["Step Gamma"]
	if gamma.StartedAt == nil || !gamma.StartedAt.Equal(t2) || gamma.EndedAt != nil {
		t.Fatalf("gamma times = (%v, %v), want (%v, nil)", gamma.StartedAt, gamma.EndedAt, t2)
	}
}

func TestStepTimesRewordingAtSamePosition(t *testing.T) {
	t0 := time.Date(2026, 12, 10, 11, 0, 0, 0, time.UTC)
	t1 := t0.Add(90 * time.Second)

	res := StepTimes([]Revision{
		{
			Revision:   1,
			RecordedAt: t0,
			Steps: []StepSnapshot{
				{Text: "Read theme code", Status: StepCompleted},
				{Text: "Add dark palette", Status: StepInProgress},
				{Text: "Run tests", Status: StepPending},
			},
		},
		{
			Revision:   2,
			RecordedAt: t1,
			Steps: []StepSnapshot{
				{Text: "Read theme code", Status: StepCompleted},
				{Text: "Add dark palette to tokens.css", Status: StepCompleted},
				{Text: "Run unit tests", Status: StepInProgress},
			},
		},
	})

	if len(res.Steps) != 3 {
		t.Fatalf("got %d steps, want 3 (no spurious dropped step on rewording): %+v", len(res.Steps), res.Steps)
	}
	s0 := res.Steps[1]
	if s0.Text != "Add dark palette to tokens.css" {
		t.Fatalf("step 1 text = %q", s0.Text)
	}
	if s0.StartedAt == nil || !s0.StartedAt.Equal(t0) || s0.EndedAt == nil || !s0.EndedAt.Equal(t1) {
		t.Fatalf("reworded step 1 lost timing: (%v, %v)", s0.StartedAt, s0.EndedAt)
	}
	if s0.IsNew || s0.AddedAtRevision != 1 {
		t.Fatalf("reworded step 1 should keep rev 1 lineage: %+v", s0)
	}
	s1 := res.Steps[2]
	if s1.AddedAtRevision != 1 || s1.IsNew {
		t.Fatalf("reworded step 2 should keep rev 1 lineage: %+v", s1)
	}
}

func TestStepTimesNewAndDroppedSteps(t *testing.T) {
	t0 := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	t1 := t0.Add(2 * time.Minute)
	t2 := t1.Add(3 * time.Minute)

	res := StepTimes([]Revision{
		{
			Revision:   1,
			RecordedAt: t0,
			Steps: []StepSnapshot{
				{Text: "List the public endpoints", Status: StepCompleted},
				{Text: "Draft the auth section", Status: StepInProgress},
				{Text: "Write each endpoint by hand", Status: StepPending},
				{Text: "Check every link", Status: StepPending},
			},
		},
		{
			Revision:   2,
			RecordedAt: t1,
			Steps: []StepSnapshot{
				{Text: "List the public endpoints", Status: StepCompleted},
				{Text: "Draft the auth section", Status: StepCompleted},
				{Text: "Generate examples from the OpenAPI file", Status: StepInProgress},
				{Text: "Check every link", Status: StepPending},
			},
		},
		{
			Revision:   3,
			RecordedAt: t2,
			Steps: []StepSnapshot{
				{Text: "List the public endpoints", Status: StepCompleted},
				{Text: "Draft the auth section", Status: StepCompleted},
				{Text: "Generate examples from the OpenAPI file", Status: StepInProgress},
				{Text: "Add rate-limit table", Status: StepPending},
				{Text: "Check every link", Status: StepPending},
			},
		},
	})

	if len(res.Steps) != 6 {
		t.Fatalf("got %d steps, want 6 (5 active + 1 dropped): %+v", len(res.Steps), res.Steps)
	}

	var foundNew, foundDropped, foundLaterNew bool
	for _, s := range res.Steps {
		switch s.Text {
		case "Generate examples from the OpenAPI file":
			foundNew = true
			if !s.IsNew || s.AddedAtRevision != 2 {
				t.Fatalf("expected Generate examples to be New at rev 2, got %+v", s)
			}
			if s.StartedAt == nil || !s.StartedAt.Equal(t1) {
				t.Fatalf("expected Generate examples started at t1, got %v", s.StartedAt)
			}
		case "Write each endpoint by hand":
			foundDropped = true
			if !s.Dropped || s.Status != StepDropped || s.DroppedAtRevision != 2 {
				t.Fatalf("expected Write each endpoint by hand dropped at rev 2, got %+v", s)
			}
		case "Add rate-limit table":
			foundLaterNew = true
			if !s.IsNew || s.AddedAtRevision != 3 {
				t.Fatalf("expected Add rate-limit table New at rev 3, got %+v", s)
			}
		}
	}
	if !foundNew || !foundDropped || !foundLaterNew {
		t.Fatalf("missing expected steps: new=%v dropped=%v laterNew=%v", foundNew, foundDropped, foundLaterNew)
	}
	if res.Revisions[1].Added != 1 || res.Revisions[1].Dropped != 1 {
		t.Fatalf("rev 2 diff = (+%d, -%d), want (+1, -1)", res.Revisions[1].Added, res.Revisions[1].Dropped)
	}
}

func TestStepTimesStraightToCompleted(t *testing.T) {
	t0 := time.Date(2026, 12, 10, 13, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Minute)

	res := StepTimes([]Revision{
		{
			Revision:   1,
			RecordedAt: t0,
			Steps: []StepSnapshot{
				{Text: "Quick check", Status: StepPending},
			},
		},
		{
			Revision:   2,
			RecordedAt: t1,
			Steps: []StepSnapshot{
				{Text: "Quick check", Status: StepCompleted},
			},
		},
	})

	if len(res.Steps) != 1 {
		t.Fatalf("got %d steps, want 1", len(res.Steps))
	}
	s := res.Steps[0]
	if s.StartedAt == nil || s.EndedAt == nil {
		t.Fatalf("expected both startedAt and endedAt set, got (%v, %v)", s.StartedAt, s.EndedAt)
	}
	if !s.StartedAt.Equal(t1) || !s.EndedAt.Equal(t1) {
		t.Fatalf("straight-to-completed times = (%v, %v), want both %v", s.StartedAt, s.EndedAt, t1)
	}
}

func TestStepTimesSeparateSecondListStartsFresh(t *testing.T) {
	t0 := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	t1 := t0.Add(2 * time.Minute)
	t2 := t0.Add(15 * time.Minute)
	t3 := t2.Add(3 * time.Minute)

	res := StepTimes([]Revision{
		{
			Revision:   1,
			RecordedAt: t0,
			Steps: []StepSnapshot{
				{Text: "Inspect schema", Status: StepInProgress},
				{Text: "Run backfill", Status: StepPending},
			},
		},
		{
			Revision:   2,
			RecordedAt: t1,
			Steps: []StepSnapshot{
				{Text: "Inspect schema", Status: StepCompleted},
				{Text: "Run backfill", Status: StepCompleted},
			},
		},
		// Brand-new list in the same conversation with zero text overlap.
		{
			Revision:   3,
			RecordedAt: t2,
			Steps: []StepSnapshot{
				{Text: "Draft release notes", Status: StepInProgress},
				{Text: "Publish tag", Status: StepPending},
			},
		},
		{
			Revision:   4,
			RecordedAt: t3,
			Steps: []StepSnapshot{
				{Text: "Draft release notes", Status: StepCompleted},
				{Text: "Publish tag", Status: StepInProgress},
			},
		},
	})

	if len(res.Steps) != 2 {
		t.Fatalf("got %d steps, want 2 (no dropped rows from first list): %+v", len(res.Steps), res.Steps)
	}
	if res.StartedAt == nil || !res.StartedAt.Equal(t2) {
		t.Fatalf("StartedAt = %v, want %v (strip should start at second list)", res.StartedAt, t2)
	}
	if len(res.Revisions) != 2 {
		t.Fatalf("Revisions = %d, want 2 (only the second list)", len(res.Revisions))
	}
	s0 := res.Steps[0]
	if s0.Text != "Draft release notes" || s0.StartedAt == nil || !s0.StartedAt.Equal(t2) || s0.EndedAt == nil || !s0.EndedAt.Equal(t3) {
		t.Fatalf("second list step 0 = %+v, want times (%v, %v)", s0, t2, t3)
	}
	if s0.IsNew || res.Steps[1].IsNew {
		t.Fatalf("initial steps of second list should not be marked New: %+v", res.Steps)
	}
}

func TestStepTimesBuiltOneStepAtATimeShowsNoNew(t *testing.T) {
	t0 := time.Date(2026, 12, 10, 14, 0, 0, 0, time.UTC)

	res := StepTimes([]Revision{
		{
			Revision:   1,
			RecordedAt: t0,
			Steps: []StepSnapshot{
				{Text: "Read auth middleware", Status: StepPending},
			},
		},
		{
			Revision:   2,
			RecordedAt: t0.Add(2 * time.Second),
			Steps: []StepSnapshot{
				{Text: "Read auth middleware", Status: StepPending},
				{Text: "Add rate limiter", Status: StepPending},
			},
		},
		{
			Revision:   3,
			RecordedAt: t0.Add(4 * time.Second),
			Steps: []StepSnapshot{
				{Text: "Read auth middleware", Status: StepPending},
				{Text: "Add rate limiter", Status: StepPending},
				{Text: "Run unit tests", Status: StepPending},
			},
		},
		{
			Revision:   4,
			RecordedAt: t0.Add(10 * time.Second),
			Steps: []StepSnapshot{
				{Text: "Read auth middleware", Status: StepInProgress},
				{Text: "Add rate limiter", Status: StepPending},
				{Text: "Run unit tests", Status: StepPending},
			},
		},
		{
			Revision:   5,
			RecordedAt: t0.Add(60 * time.Second),
			Steps: []StepSnapshot{
				{Text: "Read auth middleware", Status: StepCompleted},
				{Text: "Add rate limiter", Status: StepInProgress},
				{Text: "Run unit tests", Status: StepPending},
				{Text: "Update docs", Status: StepPending},
			},
		},
	})

	if len(res.Steps) != 4 {
		t.Fatalf("got %d steps, want 4", len(res.Steps))
	}
	for i := 0; i < 3; i++ {
		if res.Steps[i].IsNew {
			t.Fatalf("step %d (%q) built before work started must not be marked New", i, res.Steps[i].Text)
		}
	}
	if !res.Steps[3].IsNew {
		t.Fatalf("step 3 (%q) added after work started should be marked New", res.Steps[3].Text)
	}
}

func TestStepTimesRenamedCrewTaskWithStableIDKeepsTimes(t *testing.T) {
	t0 := time.Date(2026, 12, 10, 14, 0, 0, 0, time.UTC)
	t1 := t0.Add(90 * time.Second)

	res := StepTimes([]Revision{
		{
			Revision:   1,
			RecordedAt: t0,
			Steps: []StepSnapshot{
				{ID: "task-1", Text: "Draft schema", Status: StepInProgress, OwnerID: "builder"},
				{ID: "task-2", Text: "Write tests", Status: StepPending, OwnerID: "qa"},
			},
		},
		{
			Revision:   2,
			RecordedAt: t1,
			Steps: []StepSnapshot{
				// Completely different title, same stable task ID.
				{ID: "task-1", Text: "Completely renamed migration work", Status: StepCompleted, OwnerID: "builder"},
				{ID: "task-2", Text: "Write tests", Status: StepInProgress, OwnerID: "qa"},
			},
		},
	})

	if len(res.Steps) != 2 {
		t.Fatalf("got %d steps, want 2 (renamed task with stable ID must not be dropped): %+v", len(res.Steps), res.Steps)
	}
	s0 := res.Steps[0]
	if s0.TaskID != "task-1" || s0.Text != "Completely renamed migration work" || s0.IsNew || s0.Dropped {
		t.Fatalf("renamed task 0 unexpected: %+v", s0)
	}
	if s0.StartedAt == nil || !s0.StartedAt.Equal(t0) || s0.EndedAt == nil || !s0.EndedAt.Equal(t1) {
		t.Fatalf("renamed task 0 lost timing: (%v, %v), want (%v, %v)", s0.StartedAt, s0.EndedAt, t0, t1)
	}
}

func TestStepTimesAddTestsVsAddDocsDoNotPair(t *testing.T) {
	t0 := time.Date(2026, 12, 10, 14, 0, 0, 0, time.UTC)
	t1 := t0.Add(60 * time.Second)

	res := StepTimes([]Revision{
		{
			Revision:   1,
			RecordedAt: t0,
			Steps: []StepSnapshot{
				{Text: "Build parser", Status: StepCompleted},
				{Text: "Add tests", Status: StepPending},
			},
		},
		{
			Revision:   2,
			RecordedAt: t1,
			Steps: []StepSnapshot{
				{Text: "Build parser", Status: StepCompleted},
				{Text: "Add docs", Status: StepPending},
			},
		},
	})

	if len(res.Steps) != 3 {
		t.Fatalf("Add tests vs Add docs must not pair up as a rewording; got %d steps: %+v", len(res.Steps), res.Steps)
	}
	var sawNewDocs, sawDroppedTests bool
	for _, s := range res.Steps {
		if s.Text == "Add docs" && s.IsNew {
			sawNewDocs = true
		}
		if s.Text == "Add tests" && s.Dropped {
			sawDroppedTests = true
		}
	}
	if !sawNewDocs || !sawDroppedTests {
		t.Fatalf("expected Add docs (New) + Add tests (Dropped), got %+v", res.Steps)
	}
}
