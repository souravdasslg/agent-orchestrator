// Fork addition (Crew): tests for shared-checkout join (`SpawnConfig.JoinSession`),
// harness allowlist (`claude-code | codex`), and zero extra worktrees/branches.
package sessionmanager

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/adapters/workspace/gitworktree"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

func gitWorktreePaths(t *testing.T, repo string) []string {
	t.Helper()
	out, err := exec.Command("git", "-C", repo, "worktree", "list", "--porcelain").CombinedOutput()
	if err != nil {
		t.Fatalf("git worktree list: %v\n%s", err, out)
	}
	var paths []string
	for _, line := range strings.Split(string(out), "\n") {
		if strings.HasPrefix(line, "worktree ") {
			paths = append(paths, strings.TrimSpace(strings.TrimPrefix(line, "worktree ")))
		}
	}
	return paths
}

func gitBranches(t *testing.T, repo string) []string {
	t.Helper()
	out, err := exec.Command("git", "-C", repo, "for-each-ref", "--format=%(refname:short)", "refs/heads").CombinedOutput()
	if err != nil {
		t.Fatalf("git for-each-ref: %v\n%s", err, out)
	}
	var branches []string
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		if line != "" {
			branches = append(branches, line)
		}
	}
	return branches
}

// Required Part 3 Go test #1: joined session shares owner's exact folder,
// branch, and diff base with zero extra worktrees, zero extra branches, and
// skips postCreate setup scripts.
func TestCrewAttach_JoinedSessionSharesOwnerFolderAndBranch(t *testing.T) {
	ctx := context.Background()
	repo := newManagerGitRepo(t)
	gw, err := gitworktree.New(gitworktree.Options{
		ManagedRoot:  t.TempDir(),
		RepoResolver: gitworktree.StaticRepoResolver{"mer": repo},
	})
	if err != nil {
		t.Fatal(err)
	}
	postCreateMarker := filepath.Join(t.TempDir(), "post-create-count.txt")
	st := newFakeStore()
	cfg := testRoleAgents()
	cfg.DefaultBranch = "main"
	cfg.PostCreate = []string{"echo run >> " + postCreateMarker}
	st.projects["mer"] = domain.ProjectRecord{ID: "mer", Path: repo, Config: cfg}

	m := New(Deps{
		Runtime:   &fakeRuntime{},
		Agents:    fakeAgents{},
		Workspace: gw,
		Store:     st,
		Messenger: &fakeMessenger{},
		Lifecycle: &fakeLCM{store: st},
		LookPath:  func(string) (string, error) { return "/bin/true", nil },
	})

	owner, _, _, err := m.Spawn(ctx, ports.SpawnConfig{
		ProjectID: "mer",
		Kind:      domain.KindWorker,
		Harness:   domain.HarnessClaudeCode,
		Branch:    "crew/shared-feature",
	})
	if err != nil {
		t.Fatalf("spawn owner: %v", err)
	}
	worktreesBefore := gitWorktreePaths(t, repo)
	branchesBefore := gitBranches(t, repo)

	joined, _, _, err := m.Spawn(ctx, ports.SpawnConfig{
		ProjectID:   "mer",
		Kind:        domain.KindWorker,
		Harness:     domain.HarnessCodex,
		JoinSession: owner.ID,
	})
	if err != nil {
		t.Fatalf("spawn joined: %v", err)
	}
	if joined.Metadata.WorkspacePath != owner.Metadata.WorkspacePath {
		t.Fatalf("joined WorkspacePath = %q, want %q", joined.Metadata.WorkspacePath, owner.Metadata.WorkspacePath)
	}
	if joined.Metadata.Branch != owner.Metadata.Branch {
		t.Fatalf("joined Branch = %q, want %q", joined.Metadata.Branch, owner.Metadata.Branch)
	}
	if owner.Metadata.DiffBaseSHA != "" && joined.Metadata.DiffBaseSHA != owner.Metadata.DiffBaseSHA {
		t.Fatalf("joined DiffBaseSHA = %q, want %q", joined.Metadata.DiffBaseSHA, owner.Metadata.DiffBaseSHA)
	}

	worktreesAfter := gitWorktreePaths(t, repo)
	if len(worktreesAfter) != len(worktreesBefore) {
		t.Fatalf("worktree count grew from %d to %d: %v", len(worktreesBefore), len(worktreesAfter), worktreesAfter)
	}
	branchesAfter := gitBranches(t, repo)
	if len(branchesAfter) != len(branchesBefore) {
		t.Fatalf("branch count grew from %d to %d: %v", len(branchesBefore), len(branchesAfter), branchesAfter)
	}

	// postCreate must have run ONCE (for owner), not for joined.
	raw, err := os.ReadFile(postCreateMarker)
	if err != nil {
		t.Fatalf("read postCreate marker: %v", err)
	}
	if lines := strings.Split(strings.TrimSpace(string(raw)), "\n"); len(lines) != 1 {
		t.Fatalf("postCreate ran %d times, want 1 (owner only)", len(lines))
	}
}

func TestCrewAttach_ValidationRefusals(t *testing.T) {
	ctx := context.Background()
	repo := newManagerGitRepo(t)
	gw, err := gitworktree.New(gitworktree.Options{
		ManagedRoot:  t.TempDir(),
		RepoResolver: gitworktree.StaticRepoResolver{"mer": repo, "other": repo},
	})
	if err != nil {
		t.Fatal(err)
	}
	st := newFakeStore()
	cfg := testRoleAgents()
	cfg.DefaultBranch = "main"
	st.projects["mer"] = domain.ProjectRecord{ID: "mer", Path: repo, Config: cfg}
	st.projects["other"] = domain.ProjectRecord{ID: "other", Path: repo, Config: cfg}
	st.projects["ws"] = domain.ProjectRecord{ID: "ws", Path: repo, Kind: domain.ProjectKindWorkspace, Config: cfg}

	m := New(Deps{
		Runtime:   &fakeRuntime{},
		Agents:    fakeAgents{},
		Workspace: gw,
		Store:     st,
		Messenger: &fakeMessenger{},
		Lifecycle: &fakeLCM{store: st},
		LookPath:  func(string) (string, error) { return "/bin/true", nil },
	})

	owner, _, _, err := m.Spawn(ctx, ports.SpawnConfig{ProjectID: "mer", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode})
	if err != nil {
		t.Fatalf("spawn owner: %v", err)
	}

	// Unsupported harnesses must fail with CREW_HARNESS_UNSUPPORTED_SHARED.
	for _, h := range []domain.AgentHarness{domain.HarnessCursor, domain.HarnessCrush, domain.HarnessCopilot, domain.HarnessKimi, domain.HarnessAmp} {
		_, _, _, err := m.Spawn(ctx, ports.SpawnConfig{ProjectID: "mer", Kind: domain.KindWorker, Harness: h, JoinSession: owner.ID})
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Code != "CREW_HARNESS_UNSUPPORTED_SHARED" {
			t.Fatalf("harness %s: err = %v, want CREW_HARNESS_UNSUPPORTED_SHARED", h, err)
		}
	}

	// Cross-project join must fail with CREW_JOIN_PROJECT_MISMATCH.
	if _, _, _, err := m.Spawn(ctx, ports.SpawnConfig{ProjectID: "other", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode, JoinSession: owner.ID}); err == nil {
		t.Fatal("cross-project join succeeded")
	} else {
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Code != "CREW_JOIN_PROJECT_MISMATCH" {
			t.Fatalf("cross-project err = %v, want CREW_JOIN_PROJECT_MISMATCH", err)
		}
	}

	// Non-single-repo project must fail with CREW_JOIN_PROJECT_MISMATCH.
	if _, _, _, err := m.Spawn(ctx, ports.SpawnConfig{ProjectID: "ws", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode, JoinSession: owner.ID}); err == nil {
		t.Fatal("workspace-project join succeeded")
	} else {
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Code != "CREW_JOIN_PROJECT_MISMATCH" {
			t.Fatalf("workspace-project err = %v, want CREW_JOIN_PROJECT_MISMATCH", err)
		}
	}

	// Terminated owner must fail with CREW_JOIN_OWNER_DEAD.
	rec := st.sessions[owner.ID]
	rec.IsTerminated = true
	st.sessions[owner.ID] = rec
	if _, _, _, err := m.Spawn(ctx, ports.SpawnConfig{ProjectID: "mer", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode, JoinSession: owner.ID}); err == nil {
		t.Fatal("dead-owner join succeeded")
	} else {
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Code != "CREW_JOIN_OWNER_DEAD" {
			t.Fatalf("dead-owner err = %v, want CREW_JOIN_OWNER_DEAD", err)
		}
	}
}
