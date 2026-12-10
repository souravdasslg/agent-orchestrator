package store_test

import (
	"context"
	"fmt"
	"testing"
	"time"
)

func TestPlanvizRevisionStoreDedupCapAndCascade(t *testing.T) {
	ctx := context.Background()
	s, session, conv := seededChatConversation(t)
	base := time.Date(2026, 12, 10, 14, 0, 0, 0, time.UTC)

	rev, recorded, err := s.AppendPlanvizRevision(ctx, conv.ID, "turn-1", `{"steps":[{"text":"A","status":"in_progress"}]}`, base, 200, nil)
	if err != nil || !recorded || rev != 1 {
		t.Fatalf("first append = (%d, %v, %v), want (1, true, nil)", rev, recorded, err)
	}

	// Duplicate skipped via isSame.
	rev, recorded, err = s.AppendPlanvizRevision(ctx, conv.ID, "turn-1", `{"steps":[{"text":"A","status":"in_progress"}]}`, base.Add(time.Second), 200, func(prev string) bool {
		return prev == `{"steps":[{"text":"A","status":"in_progress"}]}`
	})
	if err != nil || recorded || rev != 1 {
		t.Fatalf("duplicate append = (%d, %v, %v), want (1, false, nil)", rev, recorded, err)
	}

	// Cap at 5 revisions: first and last 4 kept.
	for i := 2; i <= 8; i++ {
		payload := fmt.Sprintf(`{"steps":[{"text":"Step %d","status":"in_progress"}]}`, i)
		r, rec, err := s.AppendPlanvizRevision(ctx, conv.ID, "turn-1", payload, base.Add(time.Duration(i)*time.Second), 5, nil)
		if err != nil || !rec || r != i {
			t.Fatalf("append %d = (%d, %v, %v)", i, r, rec, err)
		}
	}
	rows, err := s.ListPlanvizRevisions(ctx, conv.ID, "turn-1")
	if err != nil {
		t.Fatalf("ListPlanvizRevisions: %v", err)
	}
	if len(rows) != 5 {
		t.Fatalf("got %d rows, want 5", len(rows))
	}
	wantRevs := []int{1, 5, 6, 7, 8}
	for i, want := range wantRevs {
		if rows[i].Revision != want {
			t.Fatalf("row[%d].Revision = %d, want %d (all: %+v)", i, rows[i].Revision, want, rows)
		}
	}

	// Deleting the session cascades through conversations to planviz_revisions.
	session.IsTerminated = true
	if err := s.UpdateSession(ctx, session); err != nil {
		t.Fatalf("UpdateSession: %v", err)
	}
	if deleted, err := s.DeleteTerminatedSession(ctx, session.ID); err != nil || !deleted {
		t.Fatalf("DeleteTerminatedSession = (%v, %v), want (true, nil)", deleted, err)
	}
	rows, err = s.ListPlanvizRevisions(ctx, conv.ID, "turn-1")
	if err != nil {
		t.Fatalf("ListPlanvizRevisions after cascade: %v", err)
	}
	if len(rows) != 0 {
		t.Fatalf("expected 0 revisions after conversation delete cascade, got %d", len(rows))
	}
}
