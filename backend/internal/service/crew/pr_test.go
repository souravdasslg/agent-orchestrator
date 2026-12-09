// Fork addition (Crew): tests for one PR per job (Captain-only, clean
// worktree, merged splits, PR claiming, and idempotent re-run).
package crew_test

import (
	"context"
	"errors"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

type stubPRRunner struct {
	dirty bool
	calls int
	url   string
	num   int
}

func (r *stubPRRunner) IsWorktreeDirty(_ context.Context, _ string) (bool, error) {
	return r.dirty, nil
}
func (r *stubPRRunner) PushAndCreatePR(_ context.Context, _, _, _, _ string, _ bool) (string, int, error) {
	r.calls++
	return r.url, r.num, nil
}

type stubPRClaimer struct {
	claimedSession domain.SessionID
	claimedURL     string
}

func (c *stubPRClaimer) ClaimCrewPR(_ context.Context, sessionID domain.SessionID, prURL string) error {
	c.claimedSession = sessionID
	c.claimedURL = prURL
	return nil
}

func TestOpenJobPR_CaptainOnlyDirtyUnmergedAndIdempotent(t *testing.T) {
	ctx := context.Background()
	store, dir := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	runner := &stubPRRunner{url: "https://github.com/org/repo/pull/42", num: 42}
	claimer := &stubPRClaimer{}
	svc := crewsvc.New(store, spawns,
		crewsvc.WithApprovalSecret("sec"),
		crewsvc.WithPRRunner(runner),
		crewsvc.WithPRClaimer(claimer),
	)

	job, err := svc.CreateJob(ctx, crewtest.Project, "Add settings screen")
	if err != nil {
		t.Fatal(err)
	}
	// Give owner session a workspace path.
	ownerRec, _, _ := store.GetSession(ctx, job.OwnerSessionID)
	ownerRec.Metadata.WorkspacePath = dir
	if err := store.UpdateSession(ctx, ownerRec); err != nil {
		t.Fatal(err)
	}

	captainSess := job.OwnerSessionID
	job, err = svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary:       "Build settings",
		Steps:         []string{"Code"},
		Seats:         []string{"builder"},
		CallerSession: captainSess,
	})
	if err != nil {
		t.Fatal(err)
	}
	job, err = svc.ApprovePlan(ctx, crewtest.Project, job.ID, "sec")
	if err != nil {
		t.Fatal(err)
	}

	var builderSess domain.SessionID
	for _, s := range job.Seats {
		if s.MemberID == "builder" {
			builderSess = s.SessionID
		}
	}

	// 1. Non-Captain writer refused with CREW_CAPTAIN_ONLY.
	if _, err := svc.OpenJobPR(ctx, crewtest.Project, job.ID, crewsvc.OpenJobPRInput{
		Title: "Sneaky PR", CallerSession: builderSess,
	}); err == nil {
		t.Fatal("non-Captain OpenJobPR succeeded")
	} else {
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Code != "CREW_CAPTAIN_ONLY" {
			t.Fatalf("non-Captain err = %v, want CREW_CAPTAIN_ONLY", err)
		}
	}

	// 2. Dirty worktree refused with CREW_WORKTREE_DIRTY.
	runner.dirty = true
	if _, err := svc.OpenJobPR(ctx, crewtest.Project, job.ID, crewsvc.OpenJobPRInput{
		Title: "Settings PR", CallerSession: captainSess,
	}); err == nil {
		t.Fatal("dirty worktree OpenJobPR succeeded")
	} else {
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Code != "CREW_WORKTREE_DIRTY" {
			t.Fatalf("dirty err = %v, want CREW_WORKTREE_DIRTY", err)
		}
	}
	runner.dirty = false

	// 3. Unmerged split branch refused with CREW_SPLITS_UNMERGED.
	if err := store.UpsertCrewJobSeat(ctx, domain.CrewJobSeat{
		JobID: job.ID, MemberID: "builder", Position: 2, SessionID: builderSess,
		SplitBranch: job.Branch + "-ui", SplitMerged: false,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.OpenJobPR(ctx, crewtest.Project, job.ID, crewsvc.OpenJobPRInput{
		Title: "Settings PR", CallerSession: captainSess,
	}); err == nil {
		t.Fatal("unmerged split OpenJobPR succeeded")
	} else {
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Code != "CREW_SPLITS_UNMERGED" {
			t.Fatalf("unmerged split err = %v, want CREW_SPLITS_UNMERGED", err)
		}
	}

	// Mark split merged.
	if err := store.UpsertCrewJobSeat(ctx, domain.CrewJobSeat{
		JobID: job.ID, MemberID: "builder", Position: 2, SessionID: builderSess,
		SplitBranch: job.Branch + "-ui", SplitMerged: true,
	}); err != nil {
		t.Fatal(err)
	}

	// 4. Captain succeeds, records PR URL + number, claims PR on Captain's session.
	job, err = svc.OpenJobPR(ctx, crewtest.Project, job.ID, crewsvc.OpenJobPRInput{
		Title: "Settings PR", Body: "Done!", CallerSession: captainSess,
	})
	if err != nil {
		t.Fatalf("Captain OpenJobPR: %v", err)
	}
	if job.PRURL != "https://github.com/org/repo/pull/42" || job.PRNumber != 42 {
		t.Fatalf("job PR = (%q, %d)", job.PRURL, job.PRNumber)
	}
	if claimer.claimedSession != captainSess || claimer.claimedURL != job.PRURL {
		t.Fatalf("claimer = (%q, %q)", claimer.claimedSession, claimer.claimedURL)
	}

	// 5. Second call is idempotent (no duplicate PR opened).
	if _, err := svc.OpenJobPR(ctx, crewtest.Project, job.ID, crewsvc.OpenJobPRInput{
		Title: "Settings PR", CallerSession: captainSess,
	}); err != nil {
		t.Fatalf("idempotent OpenJobPR: %v", err)
	}
	if runner.calls != 1 {
		t.Fatalf("runner.calls = %d, want 1", runner.calls)
	}
}
