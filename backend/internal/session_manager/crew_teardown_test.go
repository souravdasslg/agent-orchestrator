// Fork addition (Crew): tests for shared-checkout teardown safety in sync Kill
// (Required Part 3 Go test #2 + concurrent kill race).
package sessionmanager

import (
	"context"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/adapters/workspace/gitworktree"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/lifecycle"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
)

type syncRuntime struct {
	*fakeRuntime
	mu sync.Mutex
}

func (s *syncRuntime) Create(ctx context.Context, cfg ports.RuntimeConfig) (ports.RuntimeHandle, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.fakeRuntime.Create(ctx, cfg)
}
func (s *syncRuntime) Destroy(ctx context.Context, handle ports.RuntimeHandle) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.fakeRuntime.Destroy(ctx, handle)
}
func (s *syncRuntime) IsAlive(ctx context.Context, handle ports.RuntimeHandle) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.fakeRuntime.IsAlive(ctx, handle)
}

func newCrewTeardownManager(t *testing.T, repo string, preRemove []string) (*Manager, string) {
	t.Helper()
	dataDir := t.TempDir()
	managedRoot := filepath.Join(dataDir, "worktrees")
	if err := os.MkdirAll(managedRoot, 0o750); err != nil {
		t.Fatal(err)
	}
	gw, err := gitworktree.New(gitworktree.Options{
		ManagedRoot:  managedRoot,
		RepoResolver: gitworktree.StaticRepoResolver{"mer": repo},
	})
	if err != nil {
		t.Fatal(err)
	}
	st := sqlitetest.MustOpen(t)
	cfg := testRoleAgents()
	cfg.DefaultBranch = "main"
	cfg.PreRemove = preRemove
	if err := st.UpsertProject(context.Background(), domain.ProjectRecord{ID: "mer", Path: repo, Config: cfg}); err != nil {
		t.Fatal(err)
	}
	m := New(Deps{
		DataDir:   dataDir,
		Runtime:   &syncRuntime{fakeRuntime: &fakeRuntime{}},
		Agents:    fakeAgents{},
		Workspace: gw,
		Store:     st,
		Messenger: &fakeMessenger{},
		Lifecycle: lifecycle.New(st, nil),
		LookPath:  func(string) (string, error) { return "/bin/true", nil },
	})
	return m, dataDir
}

// Required Part 3 Go test #2: killing the first member sharing a worktree keeps
// the worktree and uncommitted files intact (and skips PreRemove); killing the
// final member removes the clean worktree and frees it.
func TestKill_SharedWorktreePreservedUntilLastMemberEnds(t *testing.T) {
	ctx := context.Background()
	repo := newManagerGitRepo(t)
	preRemoveMarker := filepath.Join(t.TempDir(), "pre-remove-count.txt")
	m, _ := newCrewTeardownManager(t, repo, []string{"echo rm >> " + preRemoveMarker})

	owner, _, _, err := m.Spawn(ctx, ports.SpawnConfig{
		ProjectID: "mer",
		Kind:      domain.KindWorker,
		Harness:   domain.HarnessClaudeCode,
		Branch:    "crew/shared-kill",
	})
	if err != nil {
		t.Fatalf("spawn owner: %v", err)
	}
	joined, _, _, err := m.Spawn(ctx, ports.SpawnConfig{
		ProjectID:   "mer",
		Kind:        domain.KindWorker,
		Harness:     domain.HarnessCodex,
		JoinSession: owner.ID,
	})
	if err != nil {
		t.Fatalf("spawn joined: %v", err)
	}

	wsPath := owner.Metadata.WorkspacePath
	wipFile := filepath.Join(wsPath, "wip.txt")
	if err := os.WriteFile(wipFile, []byte("in progress"), 0o600); err != nil {
		t.Fatalf("write wip file: %v", err)
	}

	// Kill owner FIRST while joined is still alive: worktree and wip file MUST survive, and PreRemove MUST NOT run.
	freed1, err := m.Kill(ctx, owner.ID)
	if err != nil {
		t.Fatalf("kill owner: %v", err)
	}
	if freed1 {
		t.Fatalf("kill owner returned freed=true while joined session was live")
	}
	if _, err := os.Stat(wipFile); err != nil {
		t.Fatalf("wip file disappeared after killing first of two shared sessions: %v", err)
	}
	if _, err := os.Stat(preRemoveMarker); err == nil {
		t.Fatalf("PreRemove ran while second session was still live")
	}

	// Clean the worktree so the final kill can destroy it cleanly.
	if err := os.Remove(wipFile); err != nil {
		t.Fatalf("remove wip file: %v", err)
	}

	// Kill the last remaining session: now the worktree MUST be destroyed and freed=true.
	freed2, err := m.Kill(ctx, joined.ID)
	if err != nil {
		t.Fatalf("kill joined: %v", err)
	}
	if !freed2 {
		t.Fatalf("kill last session returned freed=false, want true")
	}
	if _, err := os.Stat(wsPath); !os.IsNotExist(err) {
		t.Fatalf("worktree still exists after killing last session: err=%v", err)
	}
}

func TestKill_SharedWorktreeConcurrentKillsRemoveExactlyOnce(t *testing.T) {
	ctx := context.Background()
	repo := newManagerGitRepo(t)
	m, _ := newCrewTeardownManager(t, repo, nil)

	owner, _, _, err := m.Spawn(ctx, ports.SpawnConfig{ProjectID: "mer", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode})
	if err != nil {
		t.Fatalf("spawn owner: %v", err)
	}
	joined, _, _, err := m.Spawn(ctx, ports.SpawnConfig{ProjectID: "mer", Kind: domain.KindWorker, Harness: domain.HarnessCodex, JoinSession: owner.ID})
	if err != nil {
		t.Fatalf("spawn joined: %v", err)
	}

	var wg sync.WaitGroup
	results := make([]bool, 2)
	errs := make([]error, 2)
	ids := []domain.SessionID{owner.ID, joined.ID}
	for i, id := range ids {
		wg.Add(1)
		go func(idx int, sid domain.SessionID) {
			defer wg.Done()
			results[idx], errs[idx] = m.Kill(ctx, sid)
		}(i, id)
	}
	wg.Wait()

	for i, err := range errs {
		if err != nil {
			t.Fatalf("kill %s: %v", ids[i], err)
		}
	}
	freedCount := 0
	for _, freed := range results {
		if freed {
			freedCount++
		}
	}
	if freedCount != 1 {
		t.Fatalf("freedCount = %d, want exactly 1 (results=%+v)", freedCount, results)
	}
}
