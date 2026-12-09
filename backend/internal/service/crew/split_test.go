// Fork addition (Crew): real-git tests for opt-in parallel split worktrees,
// clean merge-back, and clean abort on conflict.
package crew_test

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func runGit(t *testing.T, dir string, args ...string) string {
	t.Helper()
	full := append([]string{"-C", dir, "-c", "user.name=Dev", "-c", "user.email=dev@example.com", "-c", "commit.gpgsign=false"}, args...)
	out, err := exec.Command("git", full...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func TestSplits_CleanMergeAndConflictAbort(t *testing.T) {
	ctx := context.Background()
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	relay := &fakeRelay{}
	svc := crewsvc.New(store, spawns, crewsvc.WithRelay(relay), crewsvc.WithApprovalSecret("sec"))

	// Create a real temp git repo for the job branch and two split branches.
	repo := t.TempDir()
	runGit(t, repo, "init", "-q", "-b", "main")
	if err := os.WriteFile(filepath.Join(repo, "shared.txt"), []byte("base\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "add", ".")
	runGit(t, repo, "commit", "-q", "-m", "initial")

	job, err := svc.CreateJob(ctx, crewtest.Project, "Parallel backend and docs")
	if err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "checkout", "-q", "-b", job.Branch)

	// Point Captain's owner session at this real repo checkout.
	ownerRec, _, _ := store.GetSession(ctx, job.OwnerSessionID)
	ownerRec.Metadata.WorkspacePath = repo
	if err := store.UpdateSession(ctx, ownerRec); err != nil {
		t.Fatal(err)
	}

	captainSess := job.OwnerSessionID
	job, err = svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary: "Split QA onto parallel branch",
		Steps:   []string{"Build feature", "Write parallel docs"},
		Seats:   []string{"builder", "qa"},
		Splits: []domain.CrewPlanSplit{
			{MemberID: "qa", BranchSuffix: "tests"},
		},
		CallerSession: captainSess,
	})
	if err != nil {
		t.Fatalf("SubmitPlan: %v", err)
	}
	job, err = svc.ApprovePlan(ctx, crewtest.Project, job.ID, "sec")
	if err != nil {
		t.Fatalf("ApprovePlan: %v", err)
	}

	// Verify QA spawned with BaseBranch=job.Branch, Branch=job.Branch+"-tests", JoinSession="".
	qaSplitBranch := job.Branch + "-tests"
	var qaSpawned bool
	for _, cfg := range spawns.spawned {
		if cfg.CrewMemberID == "qa" {
			qaSpawned = true
			if cfg.BaseBranch != job.Branch || cfg.Branch != qaSplitBranch || cfg.JoinSession != "" {
				t.Fatalf("qa split spawn = %+v", cfg)
			}
		}
	}
	if !qaSpawned {
		t.Fatal("qa was not spawned")
	}

	// Because QA has its own split branch, messaging @QA while Builder holds the pen delivers immediately!
	var qaSess domain.SessionID
	for _, s := range job.Seats {
		if s.MemberID == "qa" {
			qaSess = s.SessionID
		}
	}
	relay.deliveries = nil
	if _, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "@QA start writing tests in your parallel checkout",
	}); err != nil {
		t.Fatal(err)
	}
	if relay.countFor(qaSess) != 1 {
		t.Fatalf("split member QA was blocked by main checkout pen: deliveries=%d", relay.countFor(qaSess))
	}

	// 1. Clean split merge: commit disjoint file on qaSplitBranch and merge into job.Branch.
	runGit(t, repo, "checkout", "-q", "-b", qaSplitBranch)
	if err := os.WriteFile(filepath.Join(repo, "qa_test.txt"), []byte("ok\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "add", "qa_test.txt")
	runGit(t, repo, "commit", "-q", "-m", "add qa tests")
	runGit(t, repo, "checkout", "-q", job.Branch)

	res, err := svc.MergeSplits(ctx, crewtest.Project, job.ID, captainSess)
	if err != nil {
		t.Fatalf("MergeSplits clean: %v", err)
	}
	if len(res.Merged) != 1 || res.Merged[0] != qaSplitBranch || len(res.Conflicts) != 0 {
		t.Fatalf("MergeSplits clean result = %+v", res)
	}
	if _, err := os.Stat(filepath.Join(repo, "qa_test.txt")); err != nil {
		t.Fatalf("merged file qa_test.txt missing from job branch: %v", err)
	}

	// 2. Conflicting split merge: register a conflicting split for designer, verify clean abort + room notice.
	conflictBranch := job.Branch + "-conflict"
	runGit(t, repo, "checkout", "-q", "-b", conflictBranch)
	if err := os.WriteFile(filepath.Join(repo, "shared.txt"), []byte("from-split\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "add", "shared.txt")
	runGit(t, repo, "commit", "-q", "-m", "split edit")
	runGit(t, repo, "checkout", "-q", job.Branch)
	if err := os.WriteFile(filepath.Join(repo, "shared.txt"), []byte("from-main\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "add", "shared.txt")
	runGit(t, repo, "commit", "-q", "-m", "main edit")

	if err := store.UpsertCrewJobSeat(ctx, domain.CrewJobSeat{
		JobID: job.ID, MemberID: "designer", Position: 4,
		SplitBranch: conflictBranch, SplitMerged: false,
	}); err != nil {
		t.Fatal(err)
	}

	res2, err := svc.MergeSplits(ctx, crewtest.Project, job.ID, captainSess)
	if err != nil {
		t.Fatalf("MergeSplits conflict: %v", err)
	}
	if len(res2.Conflicts) != 1 || res2.Conflicts[0].MemberID != "designer" || len(res2.Conflicts[0].Files) == 0 || res2.Conflicts[0].Files[0] != "shared.txt" {
		t.Fatalf("MergeSplits conflict result = %+v", res2)
	}
	// Working tree must be completely clean (no MERGE_HEAD left behind).
	if status := runGit(t, repo, "status", "--porcelain"); status != "" {
		t.Fatalf("worktree dirty after conflict abort: %q", status)
	}
	if _, err := os.Stat(filepath.Join(repo, ".git", "MERGE_HEAD")); err == nil {
		t.Fatalf("MERGE_HEAD still exists after conflict abort")
	}
}
