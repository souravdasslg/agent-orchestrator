// Fork addition (Crew). Tests for automatic crew job naming.
package crew_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

type fakeJobNamer struct {
	mu      sync.Mutex
	calls   int
	lastID  domain.SessionID
	lastSys string
	lastMsg string
	gate    chan struct{}
	reply   string
	err     error
}

func (f *fakeJobNamer) RunBackgroundTask(ctx context.Context, id domain.SessionID, systemPrompt, prompt string) (string, error) {
	f.mu.Lock()
	f.calls++
	f.lastID = id
	f.lastSys = systemPrompt
	f.lastMsg = prompt
	gate := f.gate
	reply := f.reply
	err := f.err
	f.mu.Unlock()
	if gate != nil {
		select {
		case <-gate:
		case <-ctx.Done():
			return "", ctx.Err()
		}
	}
	return reply, err
}

func TestCrewJobNamingArrivesAndKeepsBranch(t *testing.T) {
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	gate := make(chan struct{})
	namer := &fakeJobNamer{
		gate:  gate,
		reply: `{"title":"Fix Safari login flicker","slug":"safari-login"}`,
	}
	svc := crew.New(store, spawns, crew.WithTaskNamer(namer))
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "hey captain, the login page flickers on Safari after the last deploy")
	if err != nil {
		t.Fatal(err)
	}
	if job.TitleSource != domain.CrewJobTitlePending {
		t.Fatalf("initial titleSource = %q, want pending", job.TitleSource)
	}
	origBranch := job.Branch
	captainSeat, ok := job.SeatFor(domain.CrewCaptainID)
	if !ok || captainSeat.SessionID == "" {
		t.Fatalf("missing captain seat session: %+v", job.Seats)
	}

	close(gate)
	svc.WaitForJobNaming()

	got, err := svc.GetJob(ctx, crewtest.Project, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "Fix Safari login flicker" || got.TitleSource != domain.CrewJobTitleNamed {
		t.Fatalf("after naming = %q (%q), want named title", got.Title, got.TitleSource)
	}
	if got.Branch != origBranch {
		t.Fatalf("branch changed from %q to %q", origBranch, got.Branch)
	}
	if namer.lastID != captainSeat.SessionID {
		t.Fatalf("namer sessionID = %q, want Captain's session %q", namer.lastID, captainSeat.SessionID)
	}
}

func TestCrewJobNamingFailureFallsBackToInput(t *testing.T) {
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	namer := &fakeJobNamer{err: errors.New("provider unavailable")}
	svc := crew.New(store, spawns, crew.WithTaskNamer(namer))
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "Add dark mode for the editor")
	if err != nil {
		t.Fatal(err)
	}
	svc.WaitForJobNaming()

	got, err := svc.GetJob(ctx, crewtest.Project, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "Add dark mode for the editor" || got.TitleSource != domain.CrewJobTitleInput {
		t.Fatalf("after failed naming = %q (%q), want first line + input", got.Title, got.TitleSource)
	}
	if got.Branch != job.Branch {
		t.Fatalf("branch changed on failure: %q vs %q", got.Branch, job.Branch)
	}
}

func TestCrewJobNamingNeverOverwritesUserRename(t *testing.T) {
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	gate := make(chan struct{})
	namer := &fakeJobNamer{
		gate:  gate,
		reply: `{"title":"Auto generated name","slug":"auto-name"}`,
	}
	svc := crew.New(store, spawns, crew.WithTaskNamer(namer))
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "Rebuild the export pipeline")
	if err != nil {
		t.Fatal(err)
	}
	title := "My custom title"
	if err := store.UpdateCrewJob(ctx, job.ID, &title, domain.CrewJobTitleUser, false, nil, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}

	close(gate)
	svc.WaitForJobNaming()

	got, err := svc.GetJob(ctx, crewtest.Project, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "My custom title" || got.TitleSource != domain.CrewJobTitleUser {
		t.Fatalf("after user rename + late naming = %q (%q), want user title", got.Title, got.TitleSource)
	}
}

func TestCrewJobWithoutNamerStartsAsInput(t *testing.T) {
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	svc := crew.New(store, spawns)
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "Quick bugfix")
	if err != nil {
		t.Fatal(err)
	}
	if job.TitleSource != domain.CrewJobTitleInput {
		t.Fatalf("titleSource without namer = %q, want input", job.TitleSource)
	}
}

type fakeBranchRenamer struct {
	mu        sync.Mutex
	renamedTo string
	lastOld   string
	lastSlug  string
	lastOwner domain.SessionID
	lastSeats []domain.SessionID
}

func (f *fakeBranchRenamer) RenameCrewJobBranch(_ context.Context, owner domain.SessionID, oldBranch, slug string, seatSessionIDs []domain.SessionID) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.lastOwner = owner
	f.lastOld = oldBranch
	f.lastSlug = slug
	f.lastSeats = append([]domain.SessionID(nil), seatSessionIDs...)
	f.renamedTo = "crew/" + slug
	return f.renamedTo, nil
}

func TestCrewJobNamingRenamesBranchContextually(t *testing.T) {
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	namer := &fakeJobNamer{
		reply: `{"title":"Explore codebase and backfill specs","slug":"backfill-specs"}`,
	}
	renamer := &fakeBranchRenamer{}
	svc := crew.New(store, spawns, crew.WithTaskNamer(namer), crew.WithBranchRenamer(renamer))
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "I want you to explore the entire codebase and backfill all missing specs")
	if err != nil {
		t.Fatal(err)
	}
	svc.WaitForJobNaming()

	got, err := svc.GetJob(ctx, crewtest.Project, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Branch != "crew/backfill-specs" {
		t.Fatalf("branch = %q, want crew/backfill-specs", got.Branch)
	}
	if renamer.lastSlug != "backfill-specs" || renamer.lastOwner == "" {
		t.Fatalf("renamer called with slug=%q owner=%q", renamer.lastSlug, renamer.lastOwner)
	}
}
