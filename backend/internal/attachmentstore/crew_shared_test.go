// Fork addition (Crew): Required Part 3 Go test #4 — per-session attachment
// isolation inside a shared worktree (`.ao/attachments/<sessionID>/`).
package attachmentstore

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

func TestAttachments_SharedWorktreeNoCollision(t *testing.T) {
	ctx := context.Background()
	dataDir := t.TempDir()
	workspace := t.TempDir()
	st := New(dataDir)

	s1 := domain.SessionID("mer-1")
	s2 := domain.SessionID("mer-2")

	// Both sessions stage `attachment-1.png` into the same shared worktree with distinct bytes.
	if err := st.PutSourceScoped(ctx, s1, workspace, "attachment-1.png", Source{Data: []byte("png-from-s1")}, true); err != nil {
		t.Fatalf("PutSourceScoped s1: %v", err)
	}
	if err := st.PutSourceScoped(ctx, s2, workspace, "attachment-1.png", Source{Data: []byte("png-from-s2")}, true); err != nil {
		t.Fatalf("PutSourceScoped s2: %v", err)
	}

	b1, err := os.ReadFile(filepath.Join(workspace, ".ao", "attachments", "mer-1", "attachment-1.png"))
	if err != nil || string(b1) != "png-from-s1" {
		t.Fatalf("s1 workspace attachment = %q (err=%v), want png-from-s1", string(b1), err)
	}
	b2, err := os.ReadFile(filepath.Join(workspace, ".ao", "attachments", "mer-2", "attachment-1.png"))
	if err != nil || string(b2) != "png-from-s2" {
		t.Fatalf("s2 workspace attachment = %q (err=%v), want png-from-s2", string(b2), err)
	}

	// Simulate an extra worktree-only file dropped in s2's folder; importing s1 must NOT grab s2's file.
	if err := os.WriteFile(filepath.Join(workspace, ".ao", "attachments", "mer-2", "attachment-2.png"), []byte("only-s2"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := st.ImportWorkspaceScoped(ctx, s1, workspace, true); err != nil {
		t.Fatalf("ImportWorkspaceScoped s1: %v", err)
	}
	if _, _, err := st.Open(ctx, s1, "attachment-2.png"); err == nil {
		t.Fatalf("s1 imported s2's attachment-2.png")
	}

	// Importing s2 grabs s2's attachment-2.png into s2's canonical store.
	if err := st.ImportWorkspaceScoped(ctx, s2, workspace, true); err != nil {
		t.Fatalf("ImportWorkspaceScoped s2: %v", err)
	}
	f, _, err := st.Open(ctx, s2, "attachment-2.png")
	if err != nil {
		t.Fatalf("open s2 imported attachment-2.png: %v", err)
	}
	defer func() { _ = f.Close() }()
	got, _ := io.ReadAll(f)
	if string(got) != "only-s2" {
		t.Fatalf("s2 imported bytes = %q, want only-s2", string(got))
	}

	// Session-scoped path parser recognizes s1's own path and rejects s2's path for s1.
	if name, ok := NameFromSessionWorkspacePath(".ao/attachments/mer-1/attachment-1.png", s1); !ok || name != "attachment-1.png" {
		t.Fatalf("NameFromSessionWorkspacePath own = (%q, %v)", name, ok)
	}
	if _, ok := NameFromSessionWorkspacePath(".ao/attachments/mer-2/attachment-1.png", s1); ok {
		t.Fatalf("NameFromSessionWorkspacePath accepted peer session's attachment")
	}
}
