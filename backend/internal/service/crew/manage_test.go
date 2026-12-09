// Fork addition (Crew): service tests for crew rules, context, memory, and copy.
package crew_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func hasAPIErrCode(err error, code string) bool {
	var ae *apierr.Error
	return errors.As(err, &ae) && ae.Code == code
}

func TestCrewManageService_ProfileMemoryAndCopy(t *testing.T) {
	store, _ := crewtest.NewStore(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	if err := store.UpsertProject(ctx, domain.ProjectRecord{ID: "dst", Path: t.TempDir(), RegisteredAt: now}); err != nil {
		t.Fatal(err)
	}
	svc := crewsvc.New(store, &crewtest.Spawns{}, crewsvc.WithClock(func() time.Time { return now }))

	// Save profile + context on source project.
	prof, err := svc.PutProfile(ctx, crewtest.Project, domain.CrewProfile{
		Instructions: "Answer in British English.",
		Context: []domain.CrewContextItem{
			{Kind: domain.CrewContextFile, Title: "Arch", Target: "docs/architecture.md", Note: "start here"},
			{Kind: domain.CrewContextLink, Title: "Designs", Target: "https://figma.com/design/1/app"},
		},
	})
	if err != nil {
		t.Fatalf("PutProfile: %v", err)
	}
	if prof.Instructions != "Answer in British English." || len(prof.Context) != 2 || prof.Context[1].LinkKind != domain.CrewLinkFigma {
		t.Fatalf("prof = %+v", prof)
	}

	// Create a PM record and a memory note citing it by code (D-1).
	rec, err := svc.CreateRecord(ctx, crewtest.Project, crewsvc.CreateRecordInput{
		Kind: domain.CrewRecordDecision, Title: "Dark setting", Status: "decided", DecidedBy: domain.CrewDecidedByCrew,
	})
	if err != nil {
		t.Fatal(err)
	}
	note, err := svc.CreateMemory(ctx, crewtest.Project, crewsvc.CreateMemoryInput{
		Text:           "Dark tokens live in dark.md",
		SourceRecordID: "D-1",
		Pinned:         true,
	})
	if err != nil {
		t.Fatalf("CreateMemory: %v", err)
	}
	if note.Number != 1 || note.SourceRecordID != rec.ID || !note.Pinned || note.Source != domain.CrewMemorySourceUser {
		t.Fatalf("note = %+v", note)
	}

	// Non-PM agent seat cannot write memory.
	createdSess, err := store.CreateSession(ctx, domain.SessionRecord{ProjectID: crewtest.Project, Kind: "worker", Metadata: domain.SessionMetadata{Branch: "b"}, CreatedAt: now, UpdatedAt: now})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.RecordCrewSeat(ctx, createdSess.ID, "builder"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreateMemory(ctx, crewtest.Project, crewsvc.CreateMemoryInput{
		Text: "Sneaky note", CallerSession: createdSess.ID,
	}); !hasAPIErrCode(err, "CREW_PM_ONLY") {
		t.Fatalf("builder write err = %v, want CREW_PM_ONLY", err)
	}

	// Copy members + rules + context to dst; memory never copies.
	custom := domain.DefaultCrew()
	custom[1].Name = "Pixel"
	if _, err := svc.Replace(ctx, crewtest.Project, custom); err != nil {
		t.Fatal(err)
	}
	copied, err := svc.CopyCrew(ctx, "dst", crewsvc.CopyCrewInput{
		FromProjectID: crewtest.Project,
		Parts:         []crewsvc.CrewCopyPart{crewsvc.CrewCopyMembers, crewsvc.CrewCopyRules, crewsvc.CrewCopyContext},
	})
	if err != nil {
		t.Fatalf("CopyCrew: %v", err)
	}
	if copied.Members[1].Name != "Pixel" || copied.Profile.Instructions != "Answer in British English." || len(copied.Profile.Context) != 2 {
		t.Fatalf("copied = %+v", copied)
	}
	dstMem, err := svc.ListMemory(ctx, "dst", true)
	if err != nil || len(dstMem) != 0 {
		t.Fatalf("memory leaked on copy: %+v, err=%v", dstMem, err)
	}

	// Copy refuses while destination has an open job.
	if err := store.CreateCrewJob(ctx, domain.CrewJob{
		ID: "open-job", ProjectID: "dst", Title: "Open", InputText: "Open",
		Phase: domain.CrewJobPhaseRunning, Branch: "crew/open", CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CopyCrew(ctx, "dst", crewsvc.CopyCrewInput{
		FromProjectID: crewtest.Project,
		Parts:         []crewsvc.CrewCopyPart{crewsvc.CrewCopyMembers},
	}); !hasAPIErrCode(err, "CREW_JOB_OPEN") {
		t.Fatalf("copy with open job err = %v, want CREW_JOB_OPEN", err)
	}
}
