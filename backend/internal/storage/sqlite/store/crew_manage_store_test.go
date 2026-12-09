// Fork addition (Crew): persistence tests for crew profile, context, memory, cascades, and CDC.
package store_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"path/filepath"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/cdc"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

func TestCrewProfileContextMemoryRoundTripAndCascades(t *testing.T) {
	dataDir := t.TempDir()
	s, err := sqlite.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	ctx := context.Background()
	seedProject(t, s, "one")
	seedProject(t, s, "two")

	baseSeq, err := s.LatestSeq(ctx)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)

	// Empty project returns empty profile without error.
	empty, err := s.GetCrewProfile(ctx, "one")
	if err != nil || empty.Instructions != "" || len(empty.Context) != 0 {
		t.Fatalf("empty profile = %+v, err=%v", empty, err)
	}

	// Save profile + context and verify order round-trip.
	saved, err := s.PutCrewProfile(ctx, "one", domain.CrewProfile{
		Instructions: "Answer in British English.",
		Context: []domain.CrewContextItem{
			{ID: "ctx-1", Kind: domain.CrewContextFile, Title: "Arch", Target: "docs/architecture.md", Note: "start here"},
			{ID: "ctx-2", Kind: domain.CrewContextLink, Title: "Design", Target: "https://figma.com/file/1", LinkKind: domain.CrewLinkFigma},
		},
		UpdatedAt: now,
	})
	if err != nil {
		t.Fatal(err)
	}
	gotProf, err := s.GetCrewProfile(ctx, "one")
	if err != nil || gotProf.Instructions != saved.Instructions || len(gotProf.Context) != 2 || gotProf.Context[1].ID != "ctx-2" {
		t.Fatalf("GetCrewProfile = %+v, err=%v", gotProf, err)
	}

	// Seed a job and a PM record to verify ON DELETE SET NULL on crew_memory.
	job := domain.CrewJob{
		ID: "job-1", ProjectID: "one", Title: "Dark mode", InputText: "Dark mode",
		Phase: domain.CrewJobPhaseRunning, Branch: "crew/dark", CreatedAt: now, UpdatedAt: now,
	}
	if err := s.CreateCrewJob(ctx, job); err != nil {
		t.Fatal(err)
	}
	rec, err := s.CreateCrewRecord(ctx, domain.CrewRecord{
		ID: "rec-1", ProjectID: "one", Kind: domain.CrewRecordDecision,
		Title: "Dark setting", Status: "decided", DecidedBy: domain.CrewDecidedByUser,
		CreatedAt: now, UpdatedAt: now,
	})
	if err != nil {
		t.Fatal(err)
	}

	n1, err := s.CreateCrewMemory(ctx, domain.CrewMemoryNote{
		ID: "note-1", ProjectID: "one", Text: "Use --runInBand", Source: domain.CrewMemorySourceUser,
		Pinned: false, CreatedAt: now, UpdatedAt: now,
	})
	if err != nil || n1.Number != 1 {
		t.Fatalf("n1 = %+v, err=%v", n1, err)
	}
	n2, err := s.CreateCrewMemory(ctx, domain.CrewMemoryNote{
		ID: "note-2", ProjectID: "one", Text: "Tokens live in dark.md", Source: domain.CrewMemorySourcePM,
		SourceRecordID: rec.ID, JobID: job.ID, Pinned: true, CreatedAt: now, UpdatedAt: now,
	})
	if err != nil || n2.Number != 2 {
		t.Fatalf("n2 = %+v, err=%v", n2, err)
	}
	// Separate project starts at M-1.
	otherNote, err := s.CreateCrewMemory(ctx, domain.CrewMemoryNote{
		ID: "note-other", ProjectID: "two", Text: "Other", Source: domain.CrewMemorySourceUser,
		CreatedAt: now, UpdatedAt: now,
	})
	if err != nil || otherNote.Number != 1 {
		t.Fatalf("otherNote = %+v, err=%v", otherNote, err)
	}

	// Pinned notes come first.
	listed, err := s.ListCrewMemory(ctx, "one", false)
	if err != nil || len(listed) != 2 || listed[0].ID != "note-2" || listed[1].ID != "note-1" {
		t.Fatalf("listed = %+v, err=%v", listed, err)
	}

	// Archiving hides note from default list, keeps in includeArchived.
	n1.Archived = true
	n1.UpdatedAt = now.Add(time.Minute)
	if ok, err := s.UpdateCrewMemory(ctx, n1); err != nil || !ok {
		t.Fatalf("UpdateCrewMemory = %v, %v", ok, err)
	}
	activeOnly, err := s.ListCrewMemory(ctx, "one", false)
	if err != nil || len(activeOnly) != 1 || activeOnly[0].ID != "note-2" {
		t.Fatalf("activeOnly = %+v, err=%v", activeOnly, err)
	}
	withArchived, err := s.ListCrewMemory(ctx, "one", true)
	if err != nil || len(withArchived) != 2 {
		t.Fatalf("withArchived = %+v, err=%v", withArchived, err)
	}

	// Verify ON DELETE SET NULL when crew_records / crew_jobs rows are removed.
	raw, err := sql.Open("sqlite", "file:"+filepath.Join(dataDir, "ao.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = raw.Close() })
	if _, err := raw.ExecContext(ctx, `DELETE FROM crew_records WHERE id = ?`, rec.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := raw.ExecContext(ctx, `DELETE FROM crew_jobs WHERE id = ?`, job.ID); err != nil {
		t.Fatal(err)
	}
	afterSetNull, found, err := s.GetCrewMemory(ctx, "one", "note-2")
	if err != nil || !found || afterSetNull.SourceRecordID != "" || afterSetNull.JobID != "" {
		t.Fatalf("after SET NULL = %+v, found=%v, err=%v", afterSetNull, found, err)
	}

	// Verify CDC kinds emitted: profile, context, memory.
	events, err := s.EventsAfter(ctx, baseSeq, 200)
	if err != nil {
		t.Fatal(err)
	}
	kinds := map[string]int{}
	for _, ev := range events {
		if ev.Type != cdc.EventCrewUpdated {
			continue
		}
		var payload struct {
			Kind string `json:"kind"`
		}
		_ = json.Unmarshal(ev.Payload, &payload)
		kinds[payload.Kind]++
	}
	for _, want := range []string{"profile", "context", "memory"} {
		if kinds[want] == 0 {
			t.Fatalf("missing CDC kind %q in %+v", want, kinds)
		}
	}

	// Verify cascade on project delete (clear non-cascading change_log rows first).
	if _, err := raw.ExecContext(ctx, `DELETE FROM change_log WHERE project_id = ?`, "one"); err != nil {
		t.Fatal(err)
	}
	if _, err := raw.ExecContext(ctx, `DELETE FROM projects WHERE id = ?`, "one"); err != nil {
		t.Fatal(err)
	}
	afterDelProf, err := s.GetCrewProfile(ctx, "one")
	if err != nil || afterDelProf.Instructions != "" || len(afterDelProf.Context) != 0 {
		t.Fatalf("profile survived project delete: %+v", afterDelProf)
	}
	afterDelMem, err := s.ListCrewMemory(ctx, "one", true)
	if err != nil || len(afterDelMem) != 0 {
		t.Fatalf("memory survived project delete: %+v", afterDelMem)
	}
}
