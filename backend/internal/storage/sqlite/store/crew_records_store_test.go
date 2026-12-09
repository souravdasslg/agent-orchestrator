package store_test

import (
	"context"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/cdc"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

func TestCrewRecordsNumberingAndFiltering(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	seedProject(t, s, "one")
	seedProject(t, s, "two")

	baseSeq, err := s.LatestSeq(ctx)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)

	d1, err := s.CreateCrewRecord(ctx, domain.CrewRecord{
		ID: "rec-d1", ProjectID: "one", Kind: domain.CrewRecordDecision,
		Title: "Use dark surface", Status: "decided", Rationale: "Matches spec",
		DecidedBy: domain.CrewDecidedByCrew, CreatedAt: now, UpdatedAt: now,
	})
	if err != nil || d1.Number != 1 {
		t.Fatalf("d1 = %+v, err=%v", d1, err)
	}
	d2, err := s.CreateCrewRecord(ctx, domain.CrewRecord{
		ID: "rec-d2", ProjectID: "one", Kind: domain.CrewRecordDecision,
		Title: "Keep toggle in View menu", Status: "proposed",
		DecidedBy: domain.CrewDecidedByNone, CreatedAt: now, UpdatedAt: now,
	})
	if err != nil || d2.Number != 2 {
		t.Fatalf("d2 = %+v, err=%v", d2, err)
	}
	// Separate project and separate kind each start at 1.
	f1, err := s.CreateCrewRecord(ctx, domain.CrewRecord{
		ID: "rec-f1", ProjectID: "one", Kind: domain.CrewRecordFeature,
		Title: "Dark mode", Status: "building", DoneWhen: []string{"Contrast passes"},
		CreatedAt: now, UpdatedAt: now,
	})
	if err != nil || f1.Number != 1 {
		t.Fatalf("f1 = %+v, err=%v", f1, err)
	}
	otherD1, err := s.CreateCrewRecord(ctx, domain.CrewRecord{
		ID: "rec-other-d1", ProjectID: "two", Kind: domain.CrewRecordDecision,
		Title: "Other project decision", Status: "proposed", CreatedAt: now, UpdatedAt: now,
	})
	if err != nil || otherD1.Number != 1 {
		t.Fatalf("otherD1 = %+v, err=%v", otherD1, err)
	}

	// Filtering by kind and status.
	decisions, err := s.ListCrewRecords(ctx, "one", domain.CrewRecordDecision, "")
	if err != nil || len(decisions) != 2 || decisions[0].Number != 2 || decisions[1].Number != 1 {
		t.Fatalf("decisions = %+v, err=%v", decisions, err)
	}
	decidedOnly, err := s.ListCrewRecords(ctx, "one", domain.CrewRecordDecision, "decided")
	if err != nil || len(decidedOnly) != 1 || decidedOnly[0].ID != "rec-d1" {
		t.Fatalf("decidedOnly = %+v, err=%v", decidedOnly, err)
	}

	// Update existing feature record.
	f1.Status = "shipped"
	f1.PRURL = "https://github.com/example/repo/pull/12"
	f1.UpdatedAt = now.Add(time.Minute)
	if err := s.UpdateCrewRecord(ctx, f1); err != nil {
		t.Fatal(err)
	}
	got, found, err := s.GetCrewRecord(ctx, "rec-f1")
	if err != nil || !found || got.Status != "shipped" || got.PRURL != f1.PRURL {
		t.Fatalf("GetCrewRecord = %+v, %v, %v", got, found, err)
	}

	// Verify CDC events emitted.
	events, err := s.EventsAfter(ctx, baseSeq, 100)
	if err != nil {
		t.Fatal(err)
	}
	recordEvents := 0
	for _, ev := range events {
		if ev.Type == cdc.EventCrewUpdated {
			recordEvents++
		}
	}
	if recordEvents < 5 {
		t.Fatalf("record CDC events = %d, want >= 5", recordEvents)
	}
}
