// Fork addition (Crew): Required Part 3 Go test #3 — file rollback and
// per-turn file snapshots are disabled when a worktree is shared.
package chat_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	chatsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/chat"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

func TestRollback_RefusedInSharedWorktree(t *testing.T) {
	recorder := newHistoryRecorder()
	workspace := gitWorkspace(t)
	h := newGitHarness(t, recorder, workspace)
	ctx := context.Background()

	// Register a second live session sharing the exact same workspacePath.
	peer := domain.SessionRecord{
		ID:        "mer-peer",
		ProjectID: testProject,
		Kind:      domain.KindWorker,
		Harness:   domain.HarnessClaudeCode,
		Mode:      domain.SessionModeChat,
		Metadata:  domain.SessionMetadata{WorkspacePath: workspace, Branch: "crew/shared"},
		Activity:  domain.Activity{State: domain.ActivityIdle, LastActivityAt: time.Now().UTC()},
		CreatedAt: time.Now().UTC(),
		UpdatedAt: time.Now().UTC(),
	}
	if _, err := h.st.CreateSession(ctx, peer); err != nil {
		t.Fatalf("create peer session: %v", err)
	}

	completeTurn(t, h, "first", "provider-turn-1")
	h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool { return len(s.Messages) == 2 })
	writeWorkspaceFile(t, workspace, "a.txt", "teammate work\n")
	second := completeTurn(t, h, "second", "provider-turn-2")
	h.awaitSnapshot(t, func(s store.ConversationSnapshot) bool { return len(s.Messages) == 4 })
	writeWorkspaceFile(t, workspace, "a.txt", "latest edit\n")

	preview, err := h.svc.RollbackPreview(ctx, testSession, second)
	if err != nil {
		t.Fatalf("RollbackPreview: %v", err)
	}
	if preview.Unavailable != "files are shared with the crew" {
		t.Fatalf("preview.Unavailable = %q, want %q", preview.Unavailable, "files are shared with the crew")
	}
	if preview.PlanID != "" {
		t.Fatalf("expected empty PlanID in shared worktree, got %q", preview.PlanID)
	}

	// Attempting a rollback with a file plan must refuse with ErrFilesNotRestorable and leave files untouched.
	if _, err := h.svc.Rollback(ctx, testSession, second, "forged-plan-id"); !errors.Is(err, chatsvc.ErrFilesNotRestorable) {
		t.Fatalf("Rollback err = %v, want ErrFilesNotRestorable", err)
	}
	raw, err := os.ReadFile(filepath.Join(workspace, "a.txt"))
	if err != nil || string(raw) != "latest edit\n" {
		t.Fatalf("a.txt = %q (err=%v), want untouched %q", string(raw), err, "latest edit\n")
	}
}
