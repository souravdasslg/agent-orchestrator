package codemap

import (
	"context"
	"errors"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

type fakeCrewReader struct {
	jobs    map[string]domain.CrewJob
	members []domain.CrewMember
	msgs    map[string][]domain.CrewRoomMessage
	attr    map[domain.SessionID]string
}

func (f *fakeCrewReader) GetCrewJob(_ context.Context, jobID string) (domain.CrewJob, bool, error) {
	j, ok := f.jobs[jobID]
	return j, ok, nil
}
func (f *fakeCrewReader) CrewMembers(_ context.Context, _ domain.ProjectID) ([]domain.CrewMember, error) {
	return f.members, nil
}
func (f *fakeCrewReader) ListCrewMessagesAfter(_ context.Context, jobID string, _ int64) ([]domain.CrewRoomMessage, error) {
	return f.msgs[jobID], nil
}
func (f *fakeCrewReader) SessionCommitAttribution(_ context.Context, id domain.SessionID) (string, error) {
	return f.attr[id], nil
}

func TestCrewOverlayAttributedAndUnattributedFallback(t *testing.T) {
	ctx := context.Background()
	repo := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		writeTestFile(t, repo, rel, body)
	}
	gitRun := func(args ...string) {
		t.Helper()
		runTestGit(t, repo, args...)
	}

	mustWrite("frontend/src/renderer/components/Palette.ts", "export const P = 1;\n")
	mustWrite("frontend/src/renderer/components/Switch.tsx", "export const S = 1;\n")
	gitRun("init", "-q", "-b", "main")
	gitRun("add", ".")
	gitRun("commit", "-m", "base")
	gitRun("checkout", "-q", "-b", "crew/dark-mode")

	// Designer commits Palette.ts with co-author trailer
	mustWrite("frontend/src/renderer/components/Palette.ts", "export const P = 2;\n")
	gitRun("add", ".")
	gitRun("commit", "-m", "update palette\n\nCo-authored-by: Designer <designer@ao.local>")

	// Builder has uncommitted edit in Switch.tsx
	mustWrite("frontend/src/renderer/components/Switch.tsx", "export const S = 2;\n")

	t0 := time.Now().UTC().Add(-31 * time.Minute)
	doneAt := t0.Add(9 * time.Minute)
	reader := &fakeCrewReader{
		members: []domain.CrewMember{
			{ID: "designer", Name: "Designer", Role: domain.CrewRoleMember},
			{ID: "builder", Name: "Builder", Role: domain.CrewRoleMember},
		},
		jobs: map[string]domain.CrewJob{
			"job-1": {
				ID:        "job-1",
				ProjectID: "proj-crew",
				Title:     "Dark mode for the editor",
				Branch:    "crew/dark-mode",
				Phase:     domain.CrewJobPhaseRunning,
				Pen:       "builder",
				CreatedAt: t0,
				UpdatedAt: t0.Add(31 * time.Minute),
				Seats: []domain.CrewJobSeat{
					{MemberID: "designer", SessionID: "s-des", CompletedAt: &doneAt},
					{MemberID: "builder", SessionID: "s-bld"},
				},
			},
			"job-unattr": {
				ID:        "job-unattr",
				ProjectID: "proj-crew",
				Title:     "Legacy job",
				Branch:    "crew/dark-mode",
				Phase:     domain.CrewJobPhaseDone,
				Pen:       "",
				CreatedAt: t0,
				UpdatedAt: t0.Add(10 * time.Minute),
				Seats:     []domain.CrewJobSeat{{MemberID: "designer", SessionID: "s-none"}},
			},
		},
		msgs: map[string][]domain.CrewRoomMessage{
			"job-1": {
				{ID: "m1", JobID: "job-1", Sequence: 1, Kind: domain.CrewMessageHandoff, AuthorID: "designer", HandoffToID: "builder", CreatedAt: doneAt},
			},
		},
		attr: map[domain.SessionID]string{
			"s-des": "Co-authored-by: Designer <designer@ao.local>",
		},
	}

	svc := NewService(t.TempDir(), staticResolver{root: repo, name: "crew"}, WithCrewReader(reader))
	defer svc.Close()

	res, err := svc.CrewOverlay(ctx, "proj-crew", "", "job-1")
	if err != nil {
		t.Fatalf("CrewOverlay: %v", err)
	}
	if !res.Attributed || len(res.Timeline) != 2 || res.DurationMinutes != 31 {
		t.Fatalf("unexpected overlay header: attr=%v timeline=%+v dur=%d", res.Attributed, res.Timeline, res.DurationMinutes)
	}
	if !slices.Contains(res.Members[0].Files, "frontend/src/renderer/components/Palette.ts") {
		t.Fatalf("expected Designer to own Palette.ts, got %+v", res.Members[0])
	}
	if !slices.Contains(res.Members[1].Files, "frontend/src/renderer/components/Switch.tsx") {
		t.Fatalf("expected Builder to own uncommitted Switch.tsx, got %+v", res.Members[1])
	}

	// Unattributed fallback: no member attribution and no pen -> returns diff without faces + note.
	unattr, err := svc.CrewOverlay(ctx, "proj-crew", "", "job-unattr")
	if err != nil {
		t.Fatalf("CrewOverlay unattr: %v", err)
	}
	if unattr.Attributed || unattr.AttributionNote == "" || len(unattr.UnattributedFiles) < 2 {
		t.Fatalf("expected unattributed fallback with note and files, got %+v", unattr)
	}

	// Cross-project job access must be rejected with not-found.
	_, err = svc.CrewOverlay(ctx, "other-project", "", "job-1")
	var ae *apierr.Error
	if !errors.As(err, &ae) || ae.Code != "CODEMAP_CREW_JOB_NOT_FOUND" {
		t.Fatalf("expected CODEMAP_CREW_JOB_NOT_FOUND for mismatched projectID, got %v", err)
	}
}

type mapCheckoutResolver struct {
	checkouts map[string]string
}

func (r mapCheckoutResolver) ResolveCheckout(_ context.Context, _, checkout string) (string, string, error) {
	if checkout == "" {
		return r.checkouts["default"], "demo", nil
	}
	if p, ok := r.checkouts[checkout]; ok {
		return p, "demo", nil
	}
	return "", "", apierr.NotFound("CODEMAP_CHECKOUT_NOT_FOUND", "missing checkout")
}

func TestCrewOverlayResolvesJobWorktreeAndFallsBackToJobBranchWithoutMainDirtyFiles(t *testing.T) {
	ctx := context.Background()
	mainRepo := t.TempDir()
	worktreeDir := filepath.Join(t.TempDir(), "wt-job")

	writeTestFile(t, mainRepo, "frontend/src/renderer/components/Base.ts", "export const B = 1;\n")
	writeTestFile(t, mainRepo, "frontend/src/renderer/components/MainOnly.ts", "export const M = 1;\n")
	runTestGit(t, mainRepo, "init", "-q", "-b", "main")
	runTestGit(t, mainRepo, "add", ".")
	runTestGit(t, mainRepo, "commit", "-m", "base")
	runTestGit(t, mainRepo, "worktree", "add", "-b", "crew/feat", worktreeDir)

	// Commit on crew/feat inside the job worktree, plus an uncommitted edit inside the job worktree.
	writeTestFile(t, worktreeDir, "frontend/src/renderer/components/Base.ts", "export const B = 2;\n")
	runTestGit(t, worktreeDir, "add", ".")
	runTestGit(t, worktreeDir, "commit", "-m", "job commit\n\nCo-authored-by: Designer <designer@ao.local>")
	writeTestFile(t, worktreeDir, "frontend/src/renderer/components/WtDirty.ts", "export const W = 1;\n")

	// Dirty uncommitted edit on main checkout must NOT be attributed when falling back to main.
	writeTestFile(t, mainRepo, "frontend/src/renderer/components/MainOnly.ts", "export const M = 999;\n")

	t0 := time.Now().UTC().Add(-15 * time.Minute)
	reader := &fakeCrewReader{
		members: []domain.CrewMember{
			{ID: "designer", Name: "Designer", Role: domain.CrewRoleMember},
			{ID: "builder", Name: "Builder", Role: domain.CrewRoleMember},
		},
		jobs: map[string]domain.CrewJob{
			"job-wt": {
				ID:             "job-wt",
				ProjectID:      "proj-wt",
				Title:          "Worktree job",
				Branch:         "crew/feat",
				OwnerSessionID: "sess-owner",
				Phase:          domain.CrewJobPhaseRunning,
				Pen:            "builder",
				CreatedAt:      t0,
				UpdatedAt:      t0.Add(15 * time.Minute),
				Seats: []domain.CrewJobSeat{
					{MemberID: "designer", SessionID: "s-des"},
					{MemberID: "builder", SessionID: "s-bld"},
				},
			},
			"job-main-fallback": {
				ID:        "job-main-fallback",
				ProjectID: "proj-wt",
				Title:     "Fallback job",
				Branch:    "crew/feat",
				Phase:     domain.CrewJobPhaseRunning,
				Pen:       "builder",
				CreatedAt: t0,
				UpdatedAt: t0.Add(15 * time.Minute),
				Seats: []domain.CrewJobSeat{
					{MemberID: "designer", SessionID: "s-des"},
					{MemberID: "builder", SessionID: "s-bld"},
				},
			},
		},
		attr: map[domain.SessionID]string{
			"s-des": "Co-authored-by: Designer <designer@ao.local>",
		},
	}

	svc := NewService(
		t.TempDir(),
		mapCheckoutResolver{checkouts: map[string]string{
			"default":    mainRepo,
			"sess-owner": worktreeDir,
		}},
		WithDebounce(50*time.Millisecond),
		WithCrewReader(reader),
	)
	defer svc.Close()

	// 1. With checkout == "", Service.CrewOverlay resolves job.OwnerSessionID's worktree.
	resWT, err := svc.CrewOverlay(ctx, "proj-wt", "", "job-wt")
	if err != nil {
		t.Fatalf("CrewOverlay job-wt: %v", err)
	}
	if !slices.Contains(resWT.Members[0].Files, "frontend/src/renderer/components/Base.ts") {
		t.Fatalf("expected Designer to own committed Base.ts, got %+v", resWT.Members[0])
	}
	if !slices.Contains(resWT.Members[1].Files, "frontend/src/renderer/components/WtDirty.ts") {
		t.Fatalf("expected Builder to own worktree uncommitted WtDirty.ts, got %+v", resWT.Members[1])
	}
	if slices.Contains(resWT.Members[1].Files, "frontend/src/renderer/components/MainOnly.ts") {
		t.Fatalf("must not leak main checkout uncommitted file into worktree overlay: %+v", resWT.Members[1])
	}

	// 2. Fallback to main checkout diffs against job.Branch (crew/feat) and ignores main's uncommitted files.
	resFallback, err := svc.CrewOverlay(ctx, "proj-wt", "", "job-main-fallback")
	if err != nil {
		t.Fatalf("CrewOverlay job-main-fallback: %v", err)
	}
	if !slices.Contains(resFallback.Members[0].Files, "frontend/src/renderer/components/Base.ts") {
		t.Fatalf("expected fallback to diff job.Branch and find Base.ts, got %+v", resFallback.Members[0])
	}
	if slices.Contains(resFallback.Members[1].Files, "frontend/src/renderer/components/MainOnly.ts") {
		t.Fatalf("fallback on main checkout must not attribute main uncommitted files: %+v", resFallback.Members[1])
	}
}
