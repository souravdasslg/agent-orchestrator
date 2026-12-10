package codemap

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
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
		full := filepath.Join(repo, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	gitRun := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		cmd.Env = append(os.Environ(),
			"GIT_AUTHOR_NAME=Test", "GIT_AUTHOR_EMAIL=test@example.com",
			"GIT_COMMITTER_NAME=Test", "GIT_COMMITTER_EMAIL=test@example.com",
			"GIT_CONFIG_COUNT=1", "GIT_CONFIG_KEY_0=commit.gpgsign", "GIT_CONFIG_VALUE_0=false",
		)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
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

	st, err := OpenStore(t.TempDir(), "proj-crew", repo)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if _, err := BuildFull(ctx, st, repo, nil); err != nil {
		t.Fatal(err)
	}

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

	res, err := ComputeCrewOverlay(ctx, st, repo, "proj-crew", "job-1", reader)
	if err != nil {
		t.Fatalf("ComputeCrewOverlay: %v", err)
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
	unattr, err := ComputeCrewOverlay(ctx, st, repo, "proj-crew", "job-unattr", reader)
	if err != nil {
		t.Fatalf("ComputeCrewOverlay unattr: %v", err)
	}
	if unattr.Attributed || unattr.AttributionNote == "" || len(unattr.UnattributedFiles) < 2 {
		t.Fatalf("expected unattributed fallback with note and files, got %+v", unattr)
	}
}
